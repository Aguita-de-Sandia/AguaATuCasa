"""Agente de Agua en tu Casa: interpreta el pedido (Gemini o regex) y negocia (determinista)."""

import json
import logging
import re
from decimal import Decimal

from clients import gemini_client
from core.utils import money

log = logging.getLogger(__name__)

FIELDS = ("liters", "zone", "time_window", "max_budget")

# ---------------------------------------------------------------- parse
_PROMPT = """Extrae de este pedido de agua (pipa) en español SOLO un JSON con las claves:
"liters" (entero, litros totales o null), "zone" (colonia/alcaldía o null),
"time_window" (texto corto como "hoy 4-7pm" o null), "max_budget" (número en pesos o null).
Si un dato no aparece explícito usa null. NO inventes ni supongas valores.
Responde únicamente el JSON, sin texto adicional.

Pedido: """


def _to_number(s: str):
    """'5,000' -> 5000 ; '1.500' (miles) -> 1500 ; '2.5' -> 2.5"""
    s = s.strip().replace(" ", "")
    if re.fullmatch(r"\d{1,3}(,\d{3})+(\.\d+)?", s):
        s = s.replace(",", "")
    elif re.fullmatch(r"\d{1,3}(\.\d{3})+", s):
        s = s.replace(".", "")
    else:
        s = s.replace(",", ".") if re.fullmatch(r"\d+,\d{1,2}", s) else s.replace(",", "")
    try:
        return float(s)
    except ValueError:
        return None


def _clean(d: dict) -> dict:
    out = {"liters": None, "zone": None, "time_window": None, "max_budget": None}
    try:
        v = d.get("liters")
        if v is not None and not isinstance(v, bool) and float(v) > 0:
            out["liters"] = int(round(float(v)))
    except (TypeError, ValueError):
        pass
    try:
        v = d.get("max_budget")
        if v is not None and not isinstance(v, bool) and float(v) > 0:
            f = float(v)
            out["max_budget"] = int(f) if f == int(f) else f
    except (TypeError, ValueError):
        pass
    for k in ("zone", "time_window"):
        v = d.get(k)
        if isinstance(v, str) and v.strip() and v.strip().lower() not in ("null", "none"):
            out[k] = v.strip()[:120]
    out["missing"] = [k for k in FIELDS if out[k] is None]
    return out


_NUM = r"\d[\d.,]*"
_STOP = {
    "entre", "desde", "de", "a", "para", "hoy", "mañana", "manana", "por", "con", "max",
    "máximo", "maximo", "hasta", "y", "antes", "después", "despues", "pasado", "el", "la",
    "los", "las", "que", "si", "pero", "tengo", "necesitamos", "necesito", "presupuesto",
    "tope", "no", "al", "se", "lunes", "martes", "miércoles", "miercoles", "jueves",
    "viernes", "sábado", "sabado", "domingo", "esta", "este", "somos", "son", "total",
}


def _fb_liters(t: str):
    m = re.search(rf"({_NUM})\s*(mil\b)?\s*(?:litros?|lts?\b|lt\b|l\b)", t, re.I)
    if not m:
        return None
    n = _to_number(m.group(1))
    if n is None:
        return None
    if m.group(2):
        n *= 1000
    n = int(round(n))
    return n if n > 0 else None


def _fb_budget(t: str):
    pats = [
        rf"\$\s*({_NUM})\s*(mil\b)?",
        rf"(?:m[aá]ximo|max\.?|presupuesto|tope|hasta|no\s+m[aá]s\s+de|menos\s+de)\D{{0,25}}?({_NUM})\s*(mil\b)?(?!\s*(?:litros?|lts?\b|l\b))",
        rf"({_NUM})\s*(mil\b)?\s*(?:pesos|mxn|mn)\b",
    ]
    for p in pats:
        for m in re.finditer(p, t, re.I):
            after = t[m.end():m.end() + 12].lower()
            if re.match(r"\s*(litros?|lts?\b|l\b)", after):
                continue
            n = _to_number(m.group(1))
            if n is None or n <= 0:
                continue
            if m.group(2):
                n *= 1000
            return int(n) if n == int(n) else n
    return None


def _fb_zone(t: str):
    for m in re.finditer(
        r"\b(?:en|zona|colonia|col\.|alcald[ií]a|delegaci[oó]n)\s+(?:(?:la|el|los|las)\s+)?([A-Za-zÁÉÍÓÚÜÑáéíóúüñ][\wÁÉÍÓÚÜÑáéíóúüñ.]*(?:\s+[\wÁÉÍÓÚÜÑáéíóúüñ.]+){0,3})",
        t,
        re.I,
    ):
        words = []
        for w in m.group(1).split():
            wl = w.lower().strip(".,;")
            if wl in _STOP and words and not (wl in ("de", "del", "la", "las", "el", "los") and False):
                break
            if wl in _STOP and not words:
                break
            if re.match(r"\d", w):
                break
            words.append(w.strip(",;"))
        if not words:
            continue
        # no tratar "en la tarde", "en total", etc. como zona
        if words[0].lower() in {"tarde", "noche", "mañana", "manana", "total", "pipa", "litros", "pesos"}:
            continue
        zone = " ".join(words).strip(".")
        return zone.title() if zone.islower() else zone
    return None


def _fb_time(t: str):
    low = t.lower()
    day = None
    for d in ("pasado mañana", "pasado manana", "hoy", "mañana", "manana", "lunes", "martes",
              "miércoles", "miercoles", "jueves", "viernes", "sábado", "sabado", "domingo"):
        if re.search(rf"\b{d}\b", low):
            day = d.replace("manana", "mañana")
            break
    rng = None
    m = re.search(
        r"(?:entre|de|desde)?\s*(?:las\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|h|hrs)?\s*(?:y|a|al?|-|–)\s*(?:las\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|h|hrs)?(?!\d)",
        low,
    )
    if m and (m.group(3) or m.group(6) or re.search(r"(entre|de|desde)\s+(las\s+)?\d", low[max(0, m.start() - 1):m.end()])):
        a = m.group(1) + (":" + m.group(2) if m.group(2) else "")
        b = m.group(4) + (":" + m.group(5) if m.group(5) else "")
        suf = m.group(6) or m.group(3) or ""
        suf2 = suf if suf in ("am", "pm") else ("h" if suf else "")
        s1 = m.group(3) if m.group(3) in ("am", "pm") else ""
        rng = f"{a}{s1 if s1 != suf2 else ''}-{b}{suf2}"
    else:
        m = re.search(r"\ba\s+las\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|h|hrs)?", low)
        if m:
            rng = f"{m.group(1)}{':' + m.group(2) if m.group(2) else ''}{m.group(3) if m.group(3) in ('am', 'pm') else ''}"
            rng = "a las " + rng
    part = None
    for p in ("por la mañana", "por la manana", "en la mañana", "por la tarde", "en la tarde",
              "por la noche", "en la noche", "temprano", "mediodía", "mediodia"):
        if p in low:
            part = p
            break
    pieces = [x for x in (day, rng, part if not rng else None) if x]
    return " ".join(pieces) if pieces else None


def _fallback_parse(text: str) -> dict:
    return _clean(
        {
            "liters": _fb_liters(text),
            "zone": _fb_zone(text),
            "time_window": _fb_time(text),
            "max_budget": _fb_budget(text),
        }
    )


def _gemini_parse(text: str) -> dict:
    raw = gemini_client.generate(_PROMPT + text, json_mode=True).strip()
    raw = re.sub(r"^```(?:json)?|```$", "", raw, flags=re.M).strip()
    data = json.loads(raw)
    if isinstance(data, list) and data:
        data = data[0]
    if not isinstance(data, dict):
        raise ValueError("Gemini no devolvió un objeto JSON")
    return _clean(data)


def parse(text) -> dict:
    text = (text or "").strip() if isinstance(text, str) else ""
    if not text:
        return _clean({})
    if gemini_client.is_configured():
        try:
            return _gemini_parse(text)
        except Exception as exc:  # red, cuota, JSON inválido...
            log.warning("Gemini falló, usando parser de respaldo: %s", exc)
    return _fallback_parse(text)


# ---------------------------------------------------------------- negociación
def negotiate(providers, liters, max_budget):
    """Negociación determinista de 3 rondas. Devuelve (best | None, log)."""
    liters = int(liters)
    budget = money(max_budget) if max_budget is not None else None
    entries = []
    finals = []
    for p in sorted(providers, key=lambda x: x["id"]):
        pid = p["id"]
        min_total = money(p["min_total"])
        base = money(Decimal(str(p["fixed_fee"])) + Decimal(str(p["price_per_1000"])) * liters / 1000)
        offer = base
        entries.append({"provider_id": pid, "round": 1, "offer": offer,
                        "message": f"Precio inicial: ${offer:,.2f} por {liters:,} L."})
        for rnd in (2, 3):
            already_floor = offer <= min_total
            ask = money(offer * Decimal("0.90"))
            new = min(offer, max(min_total, ask))
            if already_floor:
                msg = f"Ya estoy en mi precio mínimo de ${offer:,.2f}; no puedo bajar más."
                new = offer
            elif new == min_total and ask < min_total:
                msg = (f"Pediste ${ask:,.2f}; lo más bajo que puedo es ${new:,.2f} "
                       f"(precio mínimo).")
            else:
                msg = f"Pediste ${ask:,.2f}; acepto bajar a ${new:,.2f}."
            offer = new
            entries.append({"provider_id": pid, "round": rnd, "offer": offer, "message": msg})
        finals.append((offer, pid, p))
    best = None
    if budget is not None:
        ok = [f for f in finals if f[0] <= budget]
        if ok:
            offer, pid, p = min(ok, key=lambda f: (f[0], f[1]))
            best = {"provider_id": pid, "provider_name": p.get("name"), "total": offer}
    return best, entries


# =====================================================================
# Entrevista al piparo: preguntas, extracción (Gemini + reglas) y precios
# =====================================================================
import math  # noqa: E402
import statistics  # noqa: E402
from datetime import datetime  # noqa: E402

from services import fleet_logic as fleet  # noqa: E402

INTERVIEW_KEYS = ("price_per_liter", "price_per_km", "years_active", "work_days",
                  "work_hours", "capacity_l", "zone")

QUESTIONS = {
    "price_per_liter": "¿Cuánto cobras por litro (o por cada mil litros)?",
    "price_per_km": "¿Y cuánto cobras por kilómetro recorrido?",
    "years_active": "¿Cuánto tiempo llevas trabajando con pipas?",
    "work_days": "¿Qué días trabajas?",
    "work_hours": "¿En qué horario trabajas?",
    "capacity_l": "¿De cuántos litros es tu pipa y en qué zona trabajas?",
    "zone": "¿En qué zona trabajas?",
}

_ZONES = {
    "Iztapalapa": ("iztapalapa",),
    "Coyoacán": ("coyoacan",),
    "Tlalpan": ("tlalpan",),
    "Gustavo A. Madero": ("gustavo a. madero", "gustavo a madero", "gustavo madero", "gam"),
    "Iztacalco": ("iztacalco",),
    "Xochimilco": ("xochimilco",),
    "Tláhuac": ("tlahuac",),
    "Benito Juárez": ("benito juarez",),
    "Álvaro Obregón": ("alvaro obregon",),
    "Cuauhtémoc": ("cuauhtemoc",),
    "Miguel Hidalgo": ("miguel hidalgo",),
    "Azcapotzalco": ("azcapotzalco",),
    "Venustiano Carranza": ("venustiano carranza",),
    "Magdalena Contreras": ("magdalena contreras",),
    "Cuajimalpa": ("cuajimalpa",),
    "Milpa Alta": ("milpa alta",),
}

_WORD_NUM = {"un": 1, "uno": 1, "una": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6,
             "siete": 7, "ocho": 8, "nueve": 9, "diez": 10, "once": 11, "doce": 12, "trece": 13,
             "catorce": 14, "quince": 15, "veinte": 20, "treinta": 30}
_W = "|".join(_WORD_NUM)

_P_KM_A = re.compile(r"\$?\s*(\d[\d.,]*)\s*(?:pesos|mxn)?\s*(?:por|el|cada|/|x|al)\s*(?:km|kilometro)s?\b")
_P_KM_B = re.compile(r"(?:km|kilometro)s?\s*(?:a|en|son|=|:)?\s*\$?\s*(\d[\d.,]*)")
_P_1000_A = re.compile(
    r"\$?\s*(\d[\d.,]*)\s*(?:pesos|mxn)?\s*(?:la de|por cada|por|cada|el|la|los|/|x)\s*(?:de\s+)?(?:1000|mil)\b")
_P_1000_B = re.compile(
    r"(?:1000|mil)\s*(?:de\s+)?litros?\s*(?:a|en|por|cuestan|son|=|:)\s*\$?\s*(\d[\d.,]*)")
_P_LITRE = re.compile(
    r"\$?\s*(\d[\d.,]*)\s*(centavos|ctvs|pesos|mxn)?\s*(?:por|el|cada|/|x|al)\s*(?:litro|lt|l)\b")
_P_CAP = re.compile(r"(\d[\d.,]*)\s*(mil)?\s*(?:litros|lts|lt|l)\b")
_P_YEARS = re.compile(rf"\b(\d{{1,2}}|{_W})\s*anos?\b")
_P_SINCE = re.compile(r"desde\s+(?:el\s+)?((?:19|20)\d\d)")


def _blank(t, m):
    return t[:m.start()] + " " * (m.end() - m.start()) + t[m.end():]


def _first_number(t):
    m = re.search(r"\d[\d.,]*", t)
    return (_to_number(m.group(0)) if m else None)


def _rules_extract(text: str, expected: str | None) -> dict:
    """Entiende texto libre con reglas. Solo devuelve lo que encuentra."""
    t = fleet.strip_accents(text)
    out = {}
    # --- precio por km, por mil litros y por litro (se tachan para no confundir lo demás)
    m = _P_KM_A.search(t) or _P_KM_B.search(t)
    if m:
        n = _to_number(m.group(1))
        if n:
            out["price_per_km"] = n
        t = _blank(t, m)
    m = _P_1000_A.search(t) or _P_1000_B.search(t)
    if m:
        n = _to_number(m.group(1))
        if n:
            out["price_per_liter"] = n / 1000
        t = _blank(t, m)
    elif (m := _P_LITRE.search(t)):
        n = _to_number(m.group(1))
        if n:
            out["price_per_liter"] = n / 100 if m.group(2) in ("centavos", "ctvs") else n
        t = _blank(t, m)
    # --- capacidad (después de tachar los precios, "mil litros" ya no estorba)
    m = _P_CAP.search(t)
    if m:
        n = _to_number(m.group(1))
        if n:
            out["capacity_l"] = int(round(n * 1000 if m.group(2) else n))
        t = _blank(t, m)
    # --- años
    m = _P_YEARS.search(t)
    if m:
        w = m.group(1)
        out["years_active"] = _WORD_NUM[w] if w in _WORD_NUM else int(w)
        t = _blank(t, m)
    elif (m := _P_SINCE.search(t)):
        out["years_active"] = max(0, datetime.now().year - int(m.group(1)))
        t = _blank(t, m)
    # --- días y horario
    days = fleet.parse_days(t)
    if days:
        out["work_days"] = fleet.format_days(days)
    hours = fleet.parse_hours(t, expecting=(expected == "work_hours"))
    if hours:
        out["work_hours"] = fleet.format_hours(hours)
    # --- zona
    for canon, aliases in _ZONES.items():
        if any(re.search(rf"\b{re.escape(a)}\b", t) for a in aliases):
            out["zone"] = canon
            break
    if "zone" not in out and expected in ("capacity_l", "zone"):
        z = _fb_zone(text)
        if not z:
            clean = re.sub(r"[\d,.]+\s*(mil\s+)?(litros|lts|l)\b", "", text, flags=re.I).strip(" ,.;")
            clean = re.sub(r"^(trabajo|estoy|ando|opero|en|por)\s+(en\s+)?", "", clean, flags=re.I).strip()
            if clean and len(clean.split()) <= 4 and not re.search(r"\d", clean):
                z = clean.title()
        if z:
            out["zone"] = z[:60]
    # --- número suelto, según lo que se preguntó
    if expected and expected not in out:
        n = _first_number(t)
        if expected == "price_per_liter" and n is not None:
            out[expected] = n / 100 if "centavo" in t else (n / 1000 if n >= 5 else n)
        elif expected == "price_per_km" and n is not None:
            out[expected] = n
        elif expected == "years_active":
            w = next((_WORD_NUM[x] for x in re.findall(r"[a-z]+", t) if x in _WORD_NUM), None)
            if n is not None:
                out[expected] = int(n)
            elif w is not None:
                out[expected] = w
            elif re.search(r"\b(menos de un|reci[eé]n|nuevo)\b", t):
                out[expected] = 0
        elif expected == "capacity_l" and n is not None:
            out[expected] = int(n * 1000 if (re.search(r"\bmil\b", t) or n < 100) else n)
    return out


def _normalize_found(d: dict) -> dict:
    """Valida y normaliza lo extraído (venga de Gemini o de reglas)."""
    out = {}

    def f(k):
        v = d.get(k)
        if isinstance(v, bool) or v in (None, ""):
            return None
        try:
            return float(str(v).replace(",", ".")) if not isinstance(v, (int, float)) else float(v)
        except ValueError:
            return None

    v = f("price_per_liter")
    if v is not None and 0.02 <= v <= 2.5:
        out["price_per_liter"] = round(v, 4)
    v = f("price_per_km")
    if v is not None and 0 <= v <= 100:
        out["price_per_km"] = round(v, 2)
    v = f("years_active")
    if v is not None and 0 <= v <= 70:
        out["years_active"] = int(round(v))
    v = f("capacity_l")
    if v is not None and 500 <= v <= 60000:
        out["capacity_l"] = int(round(v))
    if isinstance(d.get("work_days"), str) and d["work_days"].strip():
        days = fleet.parse_days(d["work_days"])
        if days:
            out["work_days"] = fleet.format_days(days)
    if isinstance(d.get("work_hours"), str) and d["work_hours"].strip():
        h = fleet.parse_stored_hours(d["work_hours"]) or fleet.parse_hours(d["work_hours"], expecting=True)
        if h:
            out["work_hours"] = fleet.format_hours(h)
    if isinstance(d.get("zone"), str) and d["zone"].strip() and d["zone"].strip().lower() != "null":
        out["zone"] = d["zone"].strip()[:60]
    return out


_INTERVIEW_PROMPT = """Eres el asistente de Agua en tu Casa que entrevista a un piparo (dueño de una pipa de agua en la CDMX).
Extrae SOLO lo que el piparo dijo explícitamente en su mensaje y responde un JSON con estas claves
(usa null si no lo dijo; no inventes):
"price_per_liter": número, pesos por LITRO (si dice "200 pesos la de mil" o "200 por cada mil litros" => 0.20),
"price_per_km": número, pesos por kilómetro,
"years_active": entero, años trabajando con pipas,
"work_days": texto corto como "Lun–Sáb" (Lun, Mar, Mié, Jue, Vie, Sáb, Dom) o "Lun–Dom",
"work_hours": "HH:MM–HH:MM" en 24 horas ("de 7 a 7" => "07:00–19:00"; 24 horas => "00:00–24:00"),
"capacity_l": entero, litros de la pipa,
"zone": alcaldía o colonia donde trabaja.
La pregunta que se le hizo fue sobre: {expected}.
Mensaje del piparo: """


def _gemini_extract(text: str, expected: str | None) -> dict:
    resp_text = gemini_client.generate(
        _INTERVIEW_PROMPT.format(expected=expected or "cualquier dato") + text, json_mode=True
    )
    raw = re.sub(r"^```(?:json)?|```$", "", resp_text.strip(), flags=re.M).strip()
    data = json.loads(raw)
    if isinstance(data, list) and data:
        data = data[0]
    if not isinstance(data, dict):
        raise ValueError("Gemini no devolvió un objeto JSON")
    return data


def extract_answers(text: str, expected: str | None) -> dict:
    """Gemini si hay llave; las reglas completan lo que falte o respaldan si falla."""
    found = {}
    if gemini_client.is_configured():
        try:
            found = _normalize_found(_gemini_extract(text, expected))
        except Exception as exc:
            log.warning("Gemini falló en la entrevista, usando reglas: %s", exc)
    rules = _normalize_found(_rules_extract(text, expected))
    for k, v in rules.items():
        found.setdefault(k, v)
    return found


# ---------------------------------------------------------------- flujo
def next_key(answers: dict):
    for k in INTERVIEW_KEYS:
        if answers.get(k) in (None, ""):
            return k
    return None


def _ack(found: dict) -> str:
    bits = []
    if "price_per_liter" in found:
        bits.append(f"${found['price_per_liter']:.2f} por litro (${found['price_per_liter'] * 1000:,.0f} por mil)")
    if "price_per_km" in found:
        bits.append(f"${found['price_per_km']:,.2f} por km")
    if "years_active" in found:
        y = found["years_active"]
        bits.append(f"{y} año{'s' if y != 1 else ''} de experiencia")
    if "work_days" in found:
        bits.append(f"días {found['work_days']}")
    if "work_hours" in found:
        bits.append(f"horario {found['work_hours']}")
    if "capacity_l" in found:
        bits.append(f"pipa de {found['capacity_l']:,} L")
    if "zone" in found:
        bits.append(f"zona {found['zone']}")
    return "Anotado: " + ", ".join(bits) + "." if bits else ""


def decide_pricing(answers: dict, market: dict) -> dict:
    """El agente decide el precio final: ancla en lo que pide el piparo, lo ajusta a la
    mediana del mercado (±15 %) descontando el factor de su nivel y deriva cargo fijo y mínimo."""
    factor = Decimal(str(market.get("tier_factor") or 1))
    asked = Decimal(str(answers["price_per_liter"])) * 1000
    med = market.get("median_1000")
    lo, hi = Decimal(0), Decimal(10**9)
    if med:
        med = Decimal(str(med))
        lo, hi = med * Decimal("0.85") / factor, med * Decimal("1.15") / factor
    price = Decimal(round(asked / 5) * 5)
    lo_i, hi_i = (math.ceil(lo / 5) * 5, math.floor(hi / 5) * 5) if med else (5, 10**6)
    if lo_i > hi_i:
        lo_i = hi_i = int(round(med))
    price = max(Decimal(lo_i), min(Decimal(hi_i), max(price, Decimal(5))))
    asked_km = Decimal(str(answers.get("price_per_km", 12)))
    med_km = market.get("median_km")
    klo, khi = Decimal(5), Decimal(30)
    if med_km:
        m = Decimal(str(med_km))
        klo, khi = max(klo, m * Decimal("0.85")), min(khi, m * Decimal("1.15"))
    km = max(klo, min(khi, asked_km)).quantize(Decimal("1"))
    fee = Decimal(max(50, min(200, round(float(price) * 0.45 / 10) * 10)))
    min_total = Decimal(max(300, round((float(price) * 2.5 + float(fee)) / 50) * 50))
    scope = market.get("scope")
    if med:
        where = "tu zona" if scope == "zona" else "las pipas activas"
        txt = (f"Pides ${float(asked) / 1000:.2f}/L (${float(asked):,.0f} por mil); la mediana de {where} "
               f"es ${float(med):,.0f} por mil. ")
        if price != money(asked) and abs(price - asked) >= 1:
            txt += f"Te dejo en ${float(price):,.0f} por mil para mantenerte dentro del ±15 % del mercado"
            txt += f" (tu nivel {market.get('tier', 'nuevo')} ya suma su ajuste). "
        else:
            txt += f"Tu precio de ${float(price):,.0f} por mil está dentro del rango del mercado. "
    else:
        txt = (f"Pides ${float(asked) / 1000:.2f}/L (${float(asked):,.0f} por mil); aún no hay pipas para "
               f"comparar, así que respeto tu precio. ")
    txt += (f"Por kilómetro ${float(km):,.0f}, cargo fijo ${float(fee):,.0f} y mínimo por viaje "
            f"${float(min_total):,.0f}.")
    return {"price_per_1000": float(price), "price_per_km": float(km), "fixed_fee": float(fee),
            "min_total": float(min_total), "explanation": txt}


def _gemini_rephrase(pricing: dict, answers: dict) -> str | None:
    prompt = (
        "Redacta en español, en 2 o 3 frases cortas y amables, para un piparo, esta explicación de "
        "los precios que le asignó Agua en tu Casa. No cambies ninguna cifra ni inventes datos.\n"
        f"Explicación: {pricing['explanation']}"
    )
    txt = gemini_client.generate(prompt).strip()
    return txt[:600] if txt else None


def interview_turn(state: dict | None, message: str | None, market_fn) -> dict:
    """Avanza la entrevista un turno. `market_fn()` -> dict de mercado (se llama al terminar).

    state: {"status", "answers", "messages", "pricing"}. Devuelve el estado nuevo."""
    st = {"status": "in_progress", "answers": {}, "messages": [], "pricing": None}
    st.update(state or {})
    st["answers"] = dict(st.get("answers") or {})
    st["messages"] = list(st.get("messages") or [])
    if st["status"] == "done":
        return st
    message = (message or "").strip()
    if not message:
        if not st["messages"]:
            st["messages"].append({"role": "agent", "text": QUESTIONS[next_key(st["answers"])]})
        return st
    st["messages"].append({"role": "provider", "text": message[:600]})
    expected = next_key(st["answers"])
    found = extract_answers(message, expected)
    if not found:
        st["messages"].append({"role": "agent",
                               "text": "No alcancé a entender eso. " + question_text(st["answers"])})
        return st
    st["answers"].update(found)
    nk = next_key(st["answers"])
    if nk is None:
        market = market_fn()
        pricing = decide_pricing(st["answers"], market)
        if gemini_client.is_configured():
            try:
                pricing["explanation"] = _gemini_rephrase(pricing, st["answers"]) or pricing["explanation"]
            except Exception as exc:
                log.warning("Gemini falló al redactar la explicación: %s", exc)
        st["pricing"] = pricing
        st["status"] = "done"
        st["messages"].append({"role": "agent", "text": "¡Listo! " + pricing["explanation"]})
    else:
        st["messages"].append({"role": "agent",
                               "text": " ".join(x for x in (_ack(found), question_text(st["answers"])) if x)})
    return st


def question_text(answers: dict) -> str:
    k = next_key(answers)
    if k == "capacity_l" and answers.get("zone"):
        return "¿De cuántos litros es tu pipa?"
    if k == "zone" and answers.get("capacity_l"):
        return QUESTIONS["zone"]
    return QUESTIONS[k] if k else ""


def market_from_rows(rows, zone: str | None, tier: str = "nuevo") -> dict:
    """Mediana de precios de las pipas activas: de la zona si hay ≥2, si no global."""
    def med(vals):
        vals = [float(v) for v in vals if v is not None]
        return statistics.median(vals) if vals else None

    zrows = [r for r in rows if zone and (r["zone"] or "").strip().lower() == zone.strip().lower()]
    use, scope = (zrows, "zona") if len(zrows) >= 2 else (rows, "global")
    return {
        "median_1000": med(r["price_per_1000"] for r in use),
        "median_km": med(r["price_per_km"] for r in use),
        "scope": scope if use else None,
        "tier": tier,
        "tier_factor": fleet.price_factor(tier),
    }
