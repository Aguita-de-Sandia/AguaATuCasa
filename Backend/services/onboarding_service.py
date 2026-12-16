"""Alta de pipero (onboarding obligatorio). Ver API_V6.md.

Cinco pasos, guardados uno por uno para poder salir y retomar:
  persona -> pipa -> tarifa -> cobros -> reglas   (y POST /finish)
El estado se deriva de las columnas de `providers`; el servidor decide cuándo está completo.
Mientras `onboarding_completed_at` sea NULL la pipa no aparece a los clientes ni recibe pedidos.
"""

import json
import re
from decimal import Decimal

from core.errors import ApiError
from core.utils import money, num
from services import fleet_logic as fleet
from services import tariff_service, tax_service

STEPS = ("persona", "pipa", "tarifa", "cobros", "reglas")
TITLES = {
    "persona": "¿Quién eres?", "pipa": "Tu pipa", "tarifa": "Tu tarifa",
    "cobros": "Cobros", "reglas": "Reglas y listo",
}
WORK_MODES = ("independiente", "empresa", "cooperativa")
COMPANY_ROLES = ("dueno", "chofer", "encargado")
WATER_TYPES = fleet.WATER_TYPES      # ("potable", "tratada"); "no_potable" se acepta como alias
GOALS = ("competitivo", "equilibrado", "margen")

ZONES_CDMX = ("Álvaro Obregón", "Azcapotzalco", "Benito Juárez", "Coyoacán", "Cuajimalpa", "Cuauhtémoc",
              "Gustavo A. Madero", "Iztacalco", "Iztapalapa", "Magdalena Contreras", "Miguel Hidalgo",
              "Milpa Alta", "Tláhuac", "Tlalpan", "Venustiano Carranza", "Xochimilco")
ZONES_EDOMEX = ("Atizapán de Zaragoza", "Chalco", "Chimalhuacán", "Coacalco", "Cuautitlán Izcalli",
                "Ecatepec", "Huixquilucan", "Ixtapaluca", "La Paz", "Naucalpan", "Nezahualcóyotl",
                "Tecámac", "Texcoco", "Tlalnepantla")
ZONES_STATES = fleet.ZONES_STATES    # {estado: municipios}: otras ciudades del país (demo)
_ZONE_BY_KEY = {fleet.strip_accents(z): z for z in ZONES_CDMX + ZONES_EDOMEX
                + tuple(m for ms in ZONES_STATES.values() for m in ms)}
MAX_ZONES = 8


def zones_catalog() -> dict:
    """Catálogo de zonas del alta: CDMX, Edomex y, por estado, los municipios de las demás ciudades."""
    return {"cdmx": list(ZONES_CDMX), "edomex": list(ZONES_EDOMEX),
            "estados": {st: list(ms) for st, ms in ZONES_STATES.items()}}


def _bad(field: str, msg: str):
    raise ApiError(400, "validation_error", msg, {"fields": {field: msg}})


# ---------------------------------------------------------------- validaciones por paso
def _clean_text(v, field, label, lo=2, hi=120, required=True):
    if v is None or (isinstance(v, str) and not v.strip()):
        if required:
            _bad(field, f"{label} es obligatorio")
        return None
    if not isinstance(v, str):
        _bad(field, f"{label} debe ser texto")
    v = re.sub(r"\s+", " ", v).strip()
    if len(v) < lo or len(v) > hi:
        _bad(field, f"{label} debe tener entre {lo} y {hi} caracteres")
    return v


def _int(v, field, label, lo, hi):
    if isinstance(v, bool) or v in (None, ""):
        _bad(field, f"{label} es obligatorio")
    try:
        n = int(str(v).replace(",", "").strip())
    except ValueError:
        _bad(field, f"{label} debe ser un número entero")
    if n < lo or n > hi:
        _bad(field, f"{label} debe estar entre {lo:,} y {hi:,}")
    return n


def normalize_phone(v) -> str:
    digits = re.sub(r"\D", "", str(v or ""))
    if len(digits) == 12 and digits.startswith("52"):
        digits = digits[2:]
    if len(digits) == 13 and digits.startswith("521"):
        digits = digits[3:]
    if not re.fullmatch(r"[2-9]\d{9}", digits):
        _bad("phone", "El teléfono debe tener 10 dígitos (sin lada internacional)")
    return digits


def validate_persona(body: dict) -> dict:
    mode = body.get("work_mode")
    if mode not in WORK_MODES:
        _bad("work_mode", "Elige si trabajas por tu cuenta, para una empresa o en una cooperativa")
    out = {
        "owner_full_name": _clean_text(body.get("owner_full_name"), "owner_full_name", "Tu nombre completo", 5, 120),
        "phone": normalize_phone(body.get("phone")),
        "work_mode": mode,
        "years_active": _int(body.get("years_active"), "years_active", "Los años de experiencia", 0, 60),
        "company_name": None, "company_role": None, "fleet_size": None,
    }
    if len(out["owner_full_name"].split()) < 2:
        _bad("owner_full_name", "Escribe tu nombre y apellido")
    if mode != "independiente":
        out["company_name"] = _clean_text(body.get("company_name"), "company_name", "El nombre de la empresa", 2, 120)
        if body.get("company_role") not in COMPANY_ROLES:
            _bad("company_role", "Elige tu puesto: dueño, chofer o encargado")
        out["company_role"] = body["company_role"]
        out["fleet_size"] = _int(body.get("fleet_size"), "fleet_size", "El número de pipas de la empresa", 1, 1000)
    return out


def _clean_zones(raw) -> list:
    if not isinstance(raw, list) or not raw:
        _bad("zones", "Elige al menos una alcaldía, municipio o ciudad donde trabajas")
    out = []
    for z in raw:
        canon = _ZONE_BY_KEY.get(fleet.strip_accents(z if isinstance(z, str) else "").strip())
        if not canon:
            _bad("zones", f"Zona no reconocida: {str(z)[:40]}")
        if canon not in out:
            out.append(canon)
    if len(out) > MAX_ZONES:
        _bad("zones", f"Elige máximo {MAX_ZONES} zonas")
    return out


def _clean_days(raw) -> str:
    if not isinstance(raw, list) or not raw or any(isinstance(d, bool) or not isinstance(d, int)
                                                    or not 0 <= d <= 6 for d in raw):
        _bad("work_days", "Elige al menos un día de trabajo")
    return fleet.format_days(raw)


def _clean_hours(raw) -> str:
    if not isinstance(raw, dict):
        _bad("work_hours", "Indica tu horario de trabajo")
    rng = []
    for k in ("from", "to"):
        m = re.fullmatch(r"(\d{1,2}):(\d{2})", str(raw.get(k) or "").strip())
        if not m:
            _bad("work_hours", "El horario debe tener formato HH:MM")
        h, mi = int(m.group(1)), int(m.group(2))
        if mi > 59 or h > 24 or (h == 24 and mi):
            _bad("work_hours", "El horario no es válido")
        rng.append(h * 60 + mi)
    if rng[1] <= rng[0]:
        _bad("work_hours", "La hora de cierre debe ser posterior a la de inicio")
    return fleet.format_hours((rng[0], rng[1]))


def validate_pipa(body: dict) -> dict:
    plate = re.sub(r"[\s]", "", str(body.get("plate") or "")).upper()
    if not re.fullmatch(r"[A-Z0-9-]{5,9}", plate):
        _bad("plate", "Las placas deben tener de 5 a 9 letras o números")
    water = fleet.norm_water(body.get("water_type"))
    if water is None:
        _bad("water_type", "Elige si tu agua es potable (consumo humano) o tratada (lavado, riego, construcción)")
    zones = _clean_zones(body.get("zones"))
    return {
        "name": _clean_text(body.get("name"), "name", "El nombre comercial", 3, 80),
        "capacity_l": _int(body.get("capacity_l"), "capacity_l", "La capacidad", 500, 60000),
        "plate": plate, "water_type": water, "zones": zones,
        "work_days": _clean_days(body.get("work_days")),
        "work_hours": _clean_hours(body.get("work_hours")),
    }


# ---------------------------------------------------------------- estado
def _days_list(text):
    return fleet.parse_days(text) if text else None


def _hours_obj(text):
    rng = fleet.parse_stored_hours(text) if text else None
    if not rng:
        return None
    f = lambda m: f"{m // 60:02d}:{m % 60:02d}"  # noqa: E731
    return {"from": f(rng[0]), "to": f(rng[1])}


def _bank_ok(p) -> bool:
    return bool(p.get("pey_bank_account_id")) and p.get("codi_status") != "ERROR"


def _done_map(p) -> dict:
    if p.get("onboarding_completed_at") is not None:
        return {k: True for k in STEPS}
    persona = bool(p.get("owner_full_name") and p.get("phone") and p.get("work_mode")
                   and p.get("years_active") is not None
                   and (p["work_mode"] == "independiente"
                        or (p.get("company_name") and p.get("company_role") and p.get("fleet_size"))))
    pipa = bool(p.get("plate") and p.get("water_type") and p.get("zones") and p.get("work_days")
                and p.get("work_hours"))
    return {"persona": persona, "pipa": pipa, "tarifa": p.get("tariff_confirmed_at") is not None,
            "cobros": _bank_ok(p), "reglas": p.get("rules_accepted_at") is not None}


def is_complete(p) -> bool:
    return p.get("onboarding_completed_at") is not None


def _zones_of(p) -> list:
    z = p.get("zones")
    if isinstance(z, str):
        z = json.loads(z)
    return list(z) if z else ([p["zone"]] if p.get("zone") else [])


def state(p, household: dict | None = None, bank: dict | None = None) -> dict:
    from services.bank_account_service import serialize_bank

    done = _done_map(p)
    nxt = next((k for k in STEPS if not done[k]), None)
    name = p.get("owner_full_name") or p.get("driver_name") or (household or {}).get("name") or ""
    return {
        "completed": is_complete(p),
        "completed_at": p["onboarding_completed_at"].isoformat() if is_complete(p) else None,
        "current_step": nxt,
        "steps": [{"key": k, "title": TITLES[k], "done": done[k]} for k in STEPS],
        "answers": {
            "persona": {
                "owner_full_name": name, "phone": p.get("phone") or "",
                "work_mode": p.get("work_mode") or "independiente",
                "company_name": p.get("company_name") or "", "company_role": p.get("company_role") or "dueno",
                "fleet_size": p.get("fleet_size"), "years_active": p.get("years_active"),
            },
            "pipa": {
                "name": p.get("name") or "", "capacity_l": p.get("capacity_l"), "plate": p.get("plate") or "",
                "water_type": fleet.norm_water(p.get("water_type")), "zones": _zones_of(p) if p.get("zones") else [],
                "work_days": _days_list(p.get("work_days")) or [0, 1, 2, 3, 4, 5],
                "work_hours": _hours_obj(p.get("work_hours")) or {"from": "07:00", "to": "19:00"},
            },
            "tarifa": {
                "price_per_1000": num(p["price_per_1000"]), "price_per_km": num(p["price_per_km"] or 0),
                "fixed_fee": num(p["fixed_fee"]), "min_total": num(p["min_total"]),
                "weather_auto": bool(p.get("weather_auto", True)),
                "confirmed": done["tarifa"],
            },
            "cobros": {"bank_account": bank if bank is not None else serialize_bank(p)},
            "reglas": {"accepted_at": p["rules_accepted_at"].isoformat() if p.get("rules_accepted_at") else None},
        },
        "catalog": {
            "zones": zones_catalog(),
            "work_modes": list(WORK_MODES), "company_roles": list(COMPANY_ROLES),
            "water_types": list(WATER_TYPES), "water_labels": fleet.WATER_LABELS, "goals": list(GOALS),
        },
    }


def _refresh_step(conn, provider_id: int):
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (provider_id,)).fetchone()
    done = _done_map(p)
    n = 0
    for k in STEPS:
        if not done[k]:
            break
        n += 1
    return conn.execute("UPDATE providers SET onboarding_step = %s WHERE id = %s RETURNING *",
                        (n, provider_id)).fetchone()


# ---------------------------------------------------------------- guardar pasos
def _require_before(p, step: str):
    done = _done_map(p)
    for k in STEPS[:STEPS.index(step)]:
        if not done[k]:
            raise ApiError(409, "step_locked", f"Primero completa el paso «{TITLES[k]}».",
                           {"required_step": k})


def _ensure_map(conn, p, zone: str):
    """La pipa necesita base y ruta para verse en el mapa (se crean una sola vez)."""
    lat, lng = p["base_lat"], p["base_lng"]
    if lat is None or lng is None:
        lat, lng = fleet.zone_center(zone)
        lat += ((p["id"] * 37) % 20 - 10) * 0.0004
        lng += ((p["id"] * 53) % 20 - 10) * 0.0004
    route = p["route"] or fleet.generate_route(lat, lng, int(p["id"]))
    period = p["period_s"] or 300 + (p["id"] * 97) % 600
    phase = p["phase"] if p["phase"] is not None else (p["id"] * 0.137) % 1.0
    return conn.execute(
        """UPDATE providers SET base_lat = %s, base_lng = %s, route = %s::jsonb, period_s = %s, phase = %s
            WHERE id = %s RETURNING *""",
        (lat, lng, json.dumps(route), period, phase, p["id"])).fetchone()


def save_step(conn, p, household: dict, step: str, body: dict):
    if step not in STEPS:
        raise ApiError(404, "unknown_step", "Paso desconocido")
    if is_complete(p):
        raise ApiError(409, "onboarding_done", "Tu alta ya está completa. Edita tus datos desde Cuenta.")
    _require_before(p, step)
    if step == "persona":
        v = validate_persona(body)
        conn.execute(
            """UPDATE providers SET owner_full_name = %s, phone = %s, work_mode = %s, company_name = %s,
                   company_role = %s, fleet_size = %s, years_active = %s,
                   driver_name = %s WHERE id = %s""",
            (v["owner_full_name"], v["phone"], v["work_mode"], v["company_name"], v["company_role"],
             v["fleet_size"], v["years_active"], v["owner_full_name"], p["id"]))
        if not household.get("name"):
            conn.execute("UPDATE households SET name = %s WHERE id = %s", (v["owner_full_name"], household["id"]))
    elif step == "pipa":
        v = validate_pipa(body)
        cur = conn.execute(
            """UPDATE providers SET name = %s, capacity_l = %s, plate = %s, water_type = %s, zones = %s::jsonb,
                   zone = %s, work_days = %s, work_hours = %s WHERE id = %s RETURNING *""",
            (v["name"], v["capacity_l"], v["plate"], v["water_type"], json.dumps(v["zones"]),
             v["zones"][0], v["work_days"], v["work_hours"], p["id"])).fetchone()
        _ensure_map(conn, cur, v["zones"][0])
    elif step == "tarifa":
        if body.get("price_per_1000") in (None, ""):
            _bad("price_per_1000", "El precio por mil litros es obligatorio")
        draft = tariff_service.parse_tariff(body, p)
        cur = tariff_service.save_tariff(conn, p, draft)
        conn.execute("UPDATE providers SET tariff_confirmed_at = now(), interview_done = true WHERE id = %s",
                     (p["id"],))
        _ensure_map(conn, cur, cur["zone"])
    elif step == "cobros":
        if not _bank_ok(p):
            raise ApiError(409, "bank_required",
                           "Registra tu cuenta CLABE: tus clientes te pagan directo a ella por CoDi.")
    elif step == "reglas":
        if body.get("accepted") is not True:
            raise ApiError(400, "rules_not_accepted", "Debes aceptar las reglas para continuar.")
        conn.execute("UPDATE providers SET rules_accepted_at = COALESCE(rules_accepted_at, now()) WHERE id = %s",
                     (p["id"],))
    return _refresh_step(conn, p["id"])


def finish(conn, p):
    if is_complete(p):
        return p
    done = _done_map(p)
    missing = [k for k in STEPS if not done[k]]
    if missing:
        raise ApiError(409, "onboarding_incomplete",
                       "Aún faltan pasos: " + ", ".join(TITLES[k] for k in missing) + ".",
                       {"missing": missing})
    return conn.execute(
        """UPDATE providers SET onboarding_completed_at = now(), onboarding_step = %s, interview_done = true
            WHERE id = %s RETURNING *""", (len(STEPS), p["id"])).fetchone()


# ---------------------------------------------------------------- recomendación de tarifa
def _round5(x) -> Decimal:
    return Decimal(int(round(float(x) / 5.0)) * 5)


def recommend(conn, p, goal: str, current_price=None) -> dict:
    """Tarifa que RECOMIENDA el agente (no se guarda). El pipero decide si la aplica o la ajusta."""
    if goal not in GOALS:
        _bad("goal", "goal debe ser competitivo, equilibrado o margen")
    done = _done_map(p)
    if not (done["persona"] and done["pipa"]):
        raise ApiError(409, "step_locked", "Primero completa tus datos y los de tu pipa.", {"required_step": "pipa"})
    zone = p["zone"]
    t = fleet.now()
    tier = tariff_service.effective_tier(p, t)
    mk = tariff_service.market_for(conn, p, zone, tier)
    factor = Decimal(str(mk["factor"]))
    reasons = []
    if mk["median_1000"]:
        base = Decimal(str(mk["median_1000"])) / factor
        scope = "tu zona" if mk["scope"] == "zona" else "las pipas activas"
        reasons.append(f"La mediana de {scope} es ${float(base):,.0f} por mil litros (según {mk['providers']} pipa(s)).")
    else:
        base = Decimal("200")
        reasons.append("Aún no hay pipas con las que compararte; partimos de un precio típico de $200 por mil litros.")
    mult = {"competitivo": Decimal("0.95"), "equilibrado": Decimal("1.0"), "margen": Decimal("1.08")}[goal]
    price = base * mult
    if goal == "competitivo":
        reasons.append("Elegiste competir en precio: unos 5 % por debajo del mercado te ayuda a conseguir tus primeros pedidos.")
    elif goal == "margen":
        reasons.append("Elegiste más margen: unos 8 % sobre el mercado; recibirás menos pedidos pero ganas más por cada uno.")
    else:
        reasons.append("Elegiste equilibrio: precio en línea con el mercado.")
    if fleet.norm_water(p.get("water_type")) == "potable":
        price *= Decimal("1.05")
        reasons.append("Tu agua es potable (consumo humano): sumé 5 % por el valor del servicio.")
    price = _round5(price)
    km_med = mk["median_km"]
    km = Decimal(str(round(km_med))) if km_med else Decimal("12")
    km = max(Decimal("5"), min(Decimal("25"), km))
    fee = Decimal(max(50, min(200, round(float(price) * 0.45 / 10) * 10)))
    min_total = Decimal(max(300, round((float(price) * 2.5 + float(fee)) / 50) * 50))
    draft = {"price_per_1000": money(price), "price_per_km": money(km), "fixed_fee": money(fee),
             "min_total": money(min_total), "weather_auto": True,
             "zone": zone, "capacity_l": p["capacity_l"]}
    advice = tariff_service.advise(conn, p, draft, now=t)
    out = {
        "tariff": {"price_per_1000": num(draft["price_per_1000"]), "price_per_km": num(draft["price_per_km"]),
                   "fixed_fee": num(draft["fixed_fee"]), "min_total": num(draft["min_total"]),
                   "weather_auto": True},
        "goal": goal, "reasons": reasons, "advice": advice,
        "explanation": (f"Te recomiendo ${num(draft['price_per_1000'])} por mil litros, ${num(draft['fixed_fee'])} de "
                        f"cargo fijo y ${num(draft['min_total'])} de mínimo por viaje. " + advice["summary"]),
        "your_price": None,
    }
    if current_price not in (None, ""):
        try:
            cp = Decimal(str(current_price).replace(",", "").replace("$", "").strip())
            if not (0 < cp <= 5000):
                raise ValueError
        except Exception:
            _bad("current_price", "Tu precio actual debe ser un número mayor a cero")
        mine = tariff_service.advise(conn, p, {**draft, "price_per_1000": money(cp)}, now=t)
        out["your_price"] = {"price_per_1000": num(money(cp)), "verdict": mine["verdict"],
                             "diff_pct": mine["diff_pct"], "summary": mine["summary"]}
    return out


# ---------------------------------------------------------------- simulador de ganancia
def simulate(p, body: dict) -> dict:
    """Litros -> cobro, ISR y neto con la tarifa dada (o la vigente). No guarda nada."""
    liters = _int(body.get("liters", 5000), "liters", "Los litros", 100, 60000)
    km = body.get("distance_km", 5)
    try:
        km = Decimal(str(km))
        if not (0 <= km <= 100):
            raise ValueError
    except Exception:
        _bad("distance_km", "La distancia debe estar entre 0 y 100 km")
    draft = tariff_service.parse_tariff(body, p)
    q = fleet.compute_quote(liters, km, draft["price_per_1000"], draft["price_per_km"], draft["fixed_fee"],
                            draft["min_total"], "nuevo", 1)
    water = Decimal(str(q["breakdown"]["water"]))
    rate = tax_service.isr_rate(0)
    eco = tax_service.order_economics(q["total"], water, isr=rate)
    return {"liters": liters, "distance_km": float(km), "total": num(q["total"]), "breakdown": q["breakdown"],
            "min_applied": q["total"] > sum(Decimal(str(v)) for v in q["breakdown"].values()),
            **eco, "isr_rate": float(rate), "commission_rate": 0,
            "note": "Orientativo. La plataforma no cobra comisión por ahora. Agua doméstica IVA 0 %, traslado y servicio IVA 16 %; ISR RESICO estimado."}


def profile_context(p) -> dict:
    """Datos del alta que el agente del chat puede citar."""
    if not p.get("work_mode"):
        return {}
    return {
        "modalidad": p["work_mode"], "empresa": p.get("company_name"), "puesto": p.get("company_role"),
        "pipas_de_la_empresa": p.get("fleet_size"), "anios_experiencia": p.get("years_active"),
        "zonas": _zones_of(p), "tipo_de_agua": fleet.WATER_LABELS.get(fleet.norm_water(p.get("water_type"))),
        "capacidad_l": p["capacity_l"], "dias": p.get("work_days"), "horario": p.get("work_hours"),
    }
