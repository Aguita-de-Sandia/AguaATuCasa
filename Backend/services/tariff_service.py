"""Tarifas del pipero (API_V2.md §6). El pipero fija sus precios; el agente solo recomienda.

Se guarda exactamente lo que manda (solo se valida que sea cuerdo). El consejo compara contra
la mediana del mercado ajustada por nivel, el clima, la reputación y los impuestos. Gemini es
opcional y solo puede redactar el resumen: nunca cambia cifras.
"""

import logging
import re
from decimal import Decimal, InvalidOperation

from clients import gemini_client
from core.errors import ApiError
from core.utils import money, num
from services import agent_service as agent
from services import fleet_logic as fleet
from services import tax_service, weather_service
from services.fleet_service import effective_tier, is_penalized

log = logging.getLogger(__name__)

# campo -> (mínimo, máximo, el mínimo es exclusivo, etiqueta)
RANGES = {
    "price_per_1000": (Decimal("0"), Decimal("5000"), True, "El precio por mil litros"),
    "price_per_km": (Decimal("0"), Decimal("200"), False, "El precio por km"),
    "fixed_fee": (Decimal("0"), Decimal("5000"), False, "El cargo fijo"),
    "min_total": (Decimal("0"), Decimal("50000"), False, "El mínimo por viaje"),
}
EXAMPLE_KM = 5
MAX_EXAMPLE_L = 10_000


# ---------------------------------------------------------------- tarifa
def tariff_view(p) -> dict:
    return {
        "price_per_1000": num(p["price_per_1000"]), "price_per_km": num(p["price_per_km"] or 0),
        "fixed_fee": num(p["fixed_fee"]), "min_total": num(p["min_total"]),
        "capacity_l": p["capacity_l"], "zone": p["zone"], "weather_auto": bool(p["weather_auto"]),
    }


def parse_tariff(body: dict, p) -> dict:
    """Borrador de tarifa: lo que no llega se toma de la tarifa vigente. 400 si algo no es cuerdo."""
    cur = tariff_view(p)
    out = {}
    for k, (lo, hi, lo_excl, label) in RANGES.items():
        v = body.get(k, cur[k])
        try:
            if isinstance(v, bool) or v in (None, ""):
                raise ValueError
            d = Decimal(str(v).replace(",", "").replace("$", "").strip())
            if not d.is_finite():
                raise ValueError
        except (InvalidOperation, ValueError):
            raise ApiError(400, "invalid_" + k, f"{label} debe ser un número")
        if d < lo or (lo_excl and d == lo) or d > hi:
            rango = f"mayor a {lo:,.0f}" if lo_excl else f"de {lo:,.0f}"
            raise ApiError(400, "invalid_" + k, f"{label} debe estar {rango} hasta {hi:,.0f}")
        out[k] = money(d)
    wa = body.get("weather_auto", cur["weather_auto"])
    if not isinstance(wa, bool):
        raise ApiError(400, "invalid_weather_auto", "weather_auto debe ser verdadero o falso")
    out["weather_auto"] = wa
    return out


def save_tariff(conn, p, draft: dict):
    return conn.execute(
        """UPDATE providers SET price_per_1000 = %s, price_per_km = %s, fixed_fee = %s,
                                min_total = %s, weather_auto = %s WHERE id = %s RETURNING *""",
        (draft["price_per_1000"], draft["price_per_km"], draft["fixed_fee"], draft["min_total"],
         draft["weather_auto"], p["id"]),
    ).fetchone()


# ---------------------------------------------------------------- veredicto
def verdict_for(diff_pct) -> str:
    d = Decimal(str(diff_pct))
    if d < -25:
        return "muy_bajo"
    if d < -10:
        return "bajo"
    if d <= 10:
        return "competitivo"
    if d <= 25:
        return "alto"
    return "muy_alto"


def verdict_phrase(diff_pct, verdict: str) -> str:
    """Califica la tarifa por el SIGNO de la diferencia contra la mediana: arriba = más cara, nunca «competitiva»."""
    d = Decimal(str(diff_pct))
    if d == 0:
        return "igual a la mediana"
    if d > 0:
        if verdict == "muy_alto":
            return "mucho más cara que la mediana"
        if verdict == "alto":
            return "más cara que la mediana (precio alto)"
        return "algo más cara que la mediana, aunque dentro del rango del mercado"
    if verdict == "muy_bajo":
        return "mucho más barata que la mediana"
    if verdict == "bajo":
        return "más barata que la mediana (precio bajo)"
    return "algo más barata que la mediana, dentro del rango del mercado"


def market_for(conn, p, zone, tier) -> dict:
    """Medianas de las demás pipas activas: de la zona si hay al menos 2, si no global."""
    rows = conn.execute(
        "SELECT zone, price_per_1000, price_per_km FROM providers WHERE active AND id <> %s", (p["id"],)
    ).fetchall()
    m = agent.market_from_rows(rows, zone, tier)
    zname = (zone or "").strip().lower()
    n_zone = sum(1 for r in rows if zname and (r["zone"] or "").strip().lower() == zname)
    n = n_zone if m["scope"] == "zona" else (len(rows) if m["scope"] else 0)
    return {"median_1000": m["median_1000"], "median_km": m["median_km"],
            "scope": m["scope"], "providers": n, "factor": m["tier_factor"]}


def _fmt(x) -> str:
    return f"${float(x):,.0f}" if float(x) == round(float(x)) else f"${float(x):,.2f}"


def _date(dt) -> str:
    return dt.astimezone(fleet.MX_TZ).strftime("%d/%m/%Y")


# ---------------------------------------------------------------- consejo
def advise(conn, p, draft: dict, now: float | None = None, weather: dict | None = None) -> dict:
    """Advice (API_V2.md §6) para un borrador de tarifa. No guarda nada.

    `draft` trae price_per_1000, price_per_km, fixed_fee, min_total, weather_auto y,
    opcionalmente, capacity_l y zone (la entrevista los manda antes de guardarlos)."""
    t = fleet.now() if now is None else now
    price = Decimal(str(draft["price_per_1000"]))
    km = Decimal(str(draft["price_per_km"]))
    fee = Decimal(str(draft["fixed_fee"]))
    min_total = Decimal(str(draft["min_total"]))
    auto = bool(draft.get("weather_auto", True))
    zone = draft.get("zone") or p["zone"]
    capacity = draft.get("capacity_l") or p["capacity_l"]
    tier = effective_tier(p, t)
    pen = is_penalized(p, t)
    count = p["rating_count"] or 0

    # --- mercado y veredicto
    mk = market_for(conn, p, zone, tier)
    scope_txt = "tu zona" if mk["scope"] == "zona" else "las pipas activas"
    adj_med = None
    if mk["median_1000"]:
        adj_med = Decimal(str(mk["median_1000"])) / Decimal(str(mk["factor"]))
        diff = (price / adj_med - 1) * 100
        verdict = verdict_for(diff)
        diff_pct = float(round(diff, 1))
    else:
        verdict, diff_pct = "competitivo", 0.0

    # --- clima
    if weather is None:
        lat, lng = p["base_lat"], p["base_lng"]
        if lat is None or lng is None:
            lat, lng = fleet.zone_center(zone)
        weather = weather_service.get_weather(lat, lng, now=t)
    wf = weather["factor"] if auto else 1

    # --- pedido ejemplo
    liters = min(int(capacity), MAX_EXAMPLE_L)
    q = fleet.compute_quote(liters, EXAMPLE_KM, price, km, fee, min_total, tier, wf)
    water = Decimal(str(q["breakdown"]["water"])) + q["weather_adj"]
    rate = tax_service.isr_rate(0)
    eco = tax_service.order_economics(q["total"], water, isr=rate, commission_applies=True)
    example = {"liters": liters, "distance_km": EXAMPLE_KM, "total": num(q["total"]), **eco}

    # --- recomendaciones
    items = []
    if adj_med is None:
        items.append({"level": "info", "text": "Aún no hay otras pipas con las que comparar tu precio: "
                                               "se respeta el que pones."})
    else:
        base = (f"Tu precio por mil litros ({_fmt(price)}) está {abs(diff_pct):g} % "
                f"{'por debajo' if diff_pct < 0 else 'por encima'} de la mediana de {scope_txt} "
                f"({_fmt(adj_med)}, ajustada a tu nivel {tier}).")
        if verdict == "muy_bajo":
            items.append({"level": "warn", "text": base + " Regalas margen: puedes subirlo sin perder pedidos."})
        elif verdict == "bajo":
            items.append({"level": "info", "text": base + " Hay espacio para subirlo un poco."})
        elif verdict == "competitivo":
            items.append({"level": "ok", "text": "Tu precio por mil litros está en línea con el mercado "
                                                 f"({_fmt(price)} contra {_fmt(adj_med)} de mediana)."})
        elif verdict == "alto":
            items.append({"level": "info", "text": base + " Puedes recibir menos pedidos que tus competidoras."})
        else:
            items.append({"level": "warn", "text": base + " Es probable que los clientes elijan otras pipas."})
    med_km = mk["median_km"]
    if km == 0:
        items.append({"level": "info", "text": "No cobras por kilómetro: los viajes largos te salen de tu bolsa."})
    elif med_km and float(km) > float(med_km) * 1.5:
        items.append({"level": "warn", "text": f"Tu precio por km ({_fmt(km)}) es mucho más alto que la mediana "
                                               f"({_fmt(med_km)}): los clientes lejanos verán un total elevado."})
    elif med_km and float(km) < float(med_km) * 0.5:
        items.append({"level": "info", "text": f"Tu precio por km ({_fmt(km)}) es bajo frente a la mediana "
                                               f"({_fmt(med_km)}): cubre tu combustible."})
    base_2500 = Decimal("2.5") * price + fee
    if min_total > base_2500 * Decimal("1.5"):
        items.append({"level": "warn", "text": f"Tu mínimo por viaje ({_fmt(min_total)}) es muy alto: un pedido de "
                                               f"2,500 L costaría {_fmt(base_2500)} y casi todos pagarían el mínimo."})
    if auto and weather["pct"] > 0:
        items.append({"level": "info", "text": f"Hoy hay {weather['label'].split(' · ')[0].lower()}: tu precio del agua "
                                               f"sube {weather['pct']:g} % automáticamente."})
    elif auto and weather["pct"] < 0:
        items.append({"level": "info", "text": f"Hoy hay lluvias: tu precio del agua baja {abs(weather['pct']):g} % "
                                               "automáticamente porque baja la demanda."})
    elif not auto and weather["pct"] > 0:
        items.append({"level": "info", "text": f"Hoy el clima permitiría cobrar {weather['pct']:g} % más "
                                               "(calor o estiaje). Activa el ajuste automático por clima para aprovecharlo."})
    if pen:
        reason = f" Motivo: {p['penalty_reason']}." if p["penalty_reason"] else ""
        items.append({"level": "warn", "text": f"Estás en observación hasta el {_date(p['penalty_until'])}: tu nivel baja "
                                               f"y apareces al final de la lista.{reason}"})
    elif count == 0:
        items.append({"level": "info", "text": "Eres nueva en la plataforma (sin calificaciones): un precio de entrada "
                                               "competitivo te ayuda a conseguir tus primeros pedidos."})
    items.append({"level": "info", "text": f"En un pedido de {liters:,} L a {EXAMPLE_KM} km el cliente paga "
                                           f"{_fmt(example['total'])} con IVA incluido; el agua doméstica es IVA 0 % y solo "
                                           f"el traslado y el servicio llevan IVA ({_fmt(example['iva'])}). Reserva el ISR "
                                           f"(unos {_fmt(example['isr_estimate'])} en ese pedido, RESICO). Orientativo."})
    items.append({"level": "info", "text": f"La plataforma cobra 6 % + IVA ({_fmt(example['commission'] + example['commission_iva'])} "
                                           f"en ese pedido), gratis tus primeros {tax_service.PROMO_DAYS} días y con tope de "
                                           f"{_fmt(tax_service.MONTHLY_CAP)} al mes."})

    # --- resumen
    if adj_med is None:
        head = f"Pones {_fmt(price)} por mil litros; aún no hay pipas para compararlo."
    else:
        head = (f"Pones {_fmt(price)} por mil litros: {abs(diff_pct):g} % "
                f"{'por debajo' if diff_pct < 0 else 'por encima'} de la mediana de {scope_txt} "
                f"({_fmt(adj_med)}), así que está {verdict_phrase(diff_pct, verdict)}.")
    summary = (f"{head} Un pedido de {liters:,} L a {EXAMPLE_KM} km costaría {_fmt(example['total'])} "
               f"y te dejaría unos {_fmt(example['net'])} netos después de comisión e ISR.")
    summary = _rephrase(summary)

    return {
        "verdict": verdict, "diff_pct": diff_pct,
        "position": verdict_phrase(diff_pct, verdict) if mk["median_1000"] else None,
        "market": {"median_1000": num(money(mk["median_1000"])) if mk["median_1000"] else None,
                   "median_km": num(money(med_km)) if med_km else None,
                   "scope": mk["scope"], "providers": mk["providers"]},
        "weather": weather,
        "reputation": {"tier": tier, "rating_avg": float(p["rating_avg"]) if p["rating_avg"] is not None else None,
                       "rating_count": count, "penalized": pen,
                       "penalty_until": p["penalty_until"].isoformat() if pen else None},
        "items": items, "example": example, "summary": summary,
    }


_NUM = re.compile(r"\d[\d,.]*\d|\d")


def _rephrase(summary: str) -> str:
    """Gemini (opcional) solo redacta mejor; si cambia o pierde una cifra se usa el texto base."""
    if not gemini_client.is_configured():
        return summary
    try:
        txt = gemini_client.generate(
            "Redacta en español, en 1 a 3 frases cortas y amables, para un piparo, este resumen de "
            "su tarifa. No cambies, quites ni inventes ninguna cifra. Si el precio está por encima de la "
            "mediana di que es más caro que la mediana (nunca «competitivo» ni «muy competitivo»); "
            "solo si está por debajo puedes llamarlo competitivo.\nResumen: " + summary
        ).strip()
    except Exception as exc:
        log.warning("Gemini falló al redactar el resumen: %s", exc)
        return summary
    if txt and set(_NUM.findall(summary)) <= set(_NUM.findall(txt)) and len(txt) <= 600:
        return txt
    return summary
