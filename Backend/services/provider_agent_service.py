"""Chat del pipero con el agente (API_V3.md §3). Solo aconseja: no cambia la tarifa ni la base.

Con GEMINI_API_KEY responde Gemini con un prompt estricto (español, <= 120 palabras, solo cifras
del contexto). Sin Gemini, o si falla o inventa cifras, responden reglas por intención con las
cifras reales del pipero.
"""

import json
import logging
import re

from clients import gemini_client
from services import contract_service, onboarding_service, reputation_service, tariff_service, tax_service
from services import fleet_logic as fleet
from services.fleet_service import active_trips, provider_view

log = logging.getLogger(__name__)

MAX_MESSAGE = 600
MAX_HISTORY = 10
MAX_WORDS = 120
NEAR_KM = 25.0

# Cifras fijas de las reglas de la plataforma (IVA, comisión, plazos y política de cancelación).
KNOWN_NUMBERS = {"16", "30", "60", "25", "10", "20", "15", "7", "100", "50", "150", "250", "120"}
_NUM = re.compile(r"\d[\d,]*\.?\d*")

SUGGESTIONS = {
    "precio": ["¿Cómo está mi precio frente al mercado?", "¿Qué pasa con el clima hoy?",
               "¿Cuánto me queda neto por pedido?", "¿Hay solicitudes cerca?"],
    "clima": ["¿Debo activar el ajuste por clima?", "¿Cómo está mi precio?", "¿Hay solicitudes cerca?"],
    "impuestos": ["¿Cuánto cobra la plataforma de comisión?", "¿Cuánto llevo ganado esta semana?",
                  "¿Cómo está mi precio?"],
    "ganancias": ["¿Cuánto me queda de ISR?", "¿Tengo amonestaciones?", "¿Cómo está mi precio?"],
    "reputacion": ["¿Cómo subo de nivel?", "¿Hay solicitudes cerca?", "¿Tengo amonestaciones?"],
    "solicitudes": ["¿Cómo está mi precio?", "¿Cuánto llevo ganado esta semana?",
                    "¿Qué pasa si cancelo un pedido?"],
    "cancelacion": ["¿Tengo amonestaciones pendientes?", "¿Cómo afecta a mi reputación?",
                    "¿Cuánto llevo ganado esta semana?"],
    "ayuda": ["¿Cómo está mi precio?", "¿Cuánto llevo ganado esta semana?", "¿Hay solicitudes cerca?",
              "¿Qué pasa si cancelo un pedido?"],
}
DEFAULT_SUGGESTIONS = SUGGESTIONS["ayuda"]


# ---------------------------------------------------------------- contexto
def _fmt(x) -> str:
    if x is None:
        return "—"
    x = float(x)
    return f"${x:,.0f}" if x == round(x) else f"${x:,.2f}"


def build_context(conn, p, household: dict, now: float | None = None) -> dict:
    """Todo lo que el agente puede citar, armado en el servidor."""
    t = fleet.now() if now is None else now
    tariff = tariff_service.tariff_view(p)
    advice = tariff_service.advise(conn, p, {k: tariff[k] for k in (
        "price_per_1000", "price_per_km", "fixed_fee", "min_total", "weather_auto")}, now=t)
    earn = tax_service.earnings(conn, p, "week", t)
    rep = reputation_service.summary(conn, p, t)
    pen = contract_service.penalties_summary(conn, household, p, t, "proveedor")

    # solicitudes abiertas cerca (mismo criterio que GET /api/provider/requests)
    view = provider_view(p, active_trips(conn).get(p["id"]), t)
    rows = conn.execute(
        """SELECT liters_total, max_budget, lat, lng, zone FROM orders
            WHERE status = 'no_offer'
               OR (status = 'draft' AND liters_total > 0 AND max_budget IS NOT NULL)
            ORDER BY updated_at DESC LIMIT 50"""
    ).fetchall()
    near = []
    for o in rows:
        lat, lng = (o["lat"], o["lng"]) if o["lat"] is not None and o["lng"] is not None \
            else fleet.zone_center(o["zone"])
        km = fleet.haversine_km(view["lat"], view["lng"], lat, lng)
        if km <= NEAR_KM:
            near.append((km, o))
    near.sort(key=lambda x: x[0])
    active = conn.execute(
        """SELECT COUNT(*) AS n, COUNT(contract_signed_at) AS signed FROM orders
            WHERE provider_id = %s AND status IN ('accepted','funded')""", (p["id"],)
    ).fetchone()

    return {
        "tarifa": {**{k: tariff[k] for k in ("price_per_1000", "price_per_km", "fixed_fee", "min_total")},
                   "ajuste_por_clima_auto": tariff["weather_auto"], "veredicto": advice["verdict"],
                   "diferencia_vs_mediana_pct": advice["diff_pct"],
                   "posicion_vs_mediana": advice.get("position"),
                   "mediana_mercado_por_mil": advice["market"]["median_1000"],
                   "resumen": advice["summary"], "ejemplo": advice["example"]},
        "clima": {"etiqueta": advice["weather"]["label"], "ajuste_pct": advice["weather"]["pct"],
                  "temp_max": advice["weather"]["temp_max"], "prob_lluvia": advice["weather"]["rain_prob"]},
        "reputacion": {"nivel": rep["tier"], "promedio": rep["rating_avg"], "calificaciones": rep["rating_count"],
                       "en_observacion": rep["penalized"], "strikes": rep["strikes"],
                       "observacion_hasta": rep["penalty_until"], "reportes": rep["reports"]},
        "ganancias_semana": {k: earn[k] for k in (
            "orders", "gross", "iva", "subtotal", "commission", "commission_iva", "isr_rate",
            "isr_estimate", "penalties", "net_estimate", "promo_active", "promo_until")},
        "solicitudes_cercanas": {
            "cantidad": len(near), "mas_cercana_km": round(near[0][0], 1) if near else None,
            "litros_totales": sum(o["liters_total"] for _, o in near)},
        "perfil": onboarding_service.profile_context(p),
        "pedidos_activos": {"activos": active["n"], "con_contrato_firmado": active["signed"]},
        "amonestaciones": {"pendientes": pen["pending_count"], "total_pendiente": pen["pending_total"],
                           "total_vencido": pen["overdue_total"], "suspendida": pen["suspended"],
                           "proximo_vencimiento": pen["next_due_at"]},
    }


# ---------------------------------------------------------------- intención
_INTENTS = (
    ("cancelacion", ("cancel", "contrato", "amonest", "penaliz", "multa", "reembols", "retraso")),
    ("impuestos", ("iva", "isr", "impuesto", "fiscal", "sat", "resico", "factura")),
    ("ganancias", ("comision", "ganancia", "gano", "ganado", "ingreso", "neto", "me queda", "corte")),
    ("clima", ("clima", "lluvi", "llov", "llueve", "calor", "temperatura", "estiaje")),
    ("reputacion", ("reputacion", "calificacion", "calificar", "estrella", "nivel", "strike", "observacion")),
    ("solicitudes", ("solicitud", "pedido", "cerca", "demanda", "orden", "cliente")),
    ("precio", ("precio", "tarifa", "cobro", "cobrar", "cobro", "mil litros", "competitiv", "mercado")),
    ("ayuda", ("hola", "buenas", "buenos", "ayuda", "ayudar", "que puedes", "que haces", "hey")),
)


def detect_intent(message: str) -> str:
    text = fleet.strip_accents(message.lower())
    for intent, words in _INTENTS:
        if any(w in text for w in words):
            return intent
    return "ayuda"


# ---------------------------------------------------------------- respuestas por reglas
def rule_reply(intent: str, ctx: dict) -> str:
    tf, wx, rp = ctx["tarifa"], ctx["clima"], ctx["reputacion"]
    ea, sol, act, pen = (ctx["ganancias_semana"], ctx["solicitudes_cercanas"], ctx["pedidos_activos"],
                         ctx["amonestaciones"])
    if intent == "precio":
        med = (f" La mediana del mercado ajustada a tu nivel es {_fmt(tf['mediana_mercado_por_mil'])}."
               if tf["mediana_mercado_por_mil"] else "")
        diff = tf["diferencia_vs_mediana_pct"]
        return (f"Cobras {_fmt(tf['price_per_1000'])} por mil litros, {_fmt(tf['price_per_km'])} por km, "
                f"cargo fijo {_fmt(tf['fixed_fee'])} y mínimo {_fmt(tf['min_total'])}.{med} Tu precio está "
                f"{abs(diff):g} % {'por debajo' if diff < 0 else 'por encima'} de la mediana: está "
                f"{tariff_service.verdict_phrase(diff, tf['veredicto'])}. Un pedido de {tf['ejemplo']['liters']:,} L a "
                f"{tf['ejemplo']['distance_km']} km costaría {_fmt(tf['ejemplo']['total'])}. "
                "La tarifa la cambias tú en Tarifa; yo solo te aconsejo.")
    if intent == "clima":
        auto = ("Tu ajuste automático por clima está activo, así que el agua se mueve sola."
                if tf["ajuste_por_clima_auto"] else
                "Tienes el ajuste automático apagado: cobras precio fijo aunque el clima lo permita.")
        extra = f" Máxima de {wx['temp_max']:g} °C." if wx["temp_max"] is not None else ""
        rain = f" Probabilidad de lluvia: {wx['prob_lluvia']:g} %." if wx["prob_lluvia"] is not None else ""
        return f"Hoy en tu zona: {wx['etiqueta']}.{extra}{rain} {auto}"
    if intent == "impuestos":
        return (f"El agua doméstica lleva IVA 0 %; el traslado y el servicio, IVA 16 % incluido. Esta semana "
                f"llevas {_fmt(ea['gross'])} brutos con {_fmt(ea['iva'])} de IVA, y tu ISR estimado "
                f"(RESICO, tasa {ea['isr_rate'] * 100:.1f} %) es {_fmt(ea['isr_estimate'])}. "
                "Es orientativo: confirma con tu contador.")
    if intent == "ganancias":
        promo = (" Estás en promo: no pagas comisión todavía." if ea["promo_active"] else "")
        pens = f", menos {_fmt(ea['penalties'])} de amonestaciones" if ea["penalties"] else ""
        return (f"Esta semana llevas {ea['orders']} pedido(s) y {_fmt(ea['gross'])} brutos. La comisión es "
                f"{_fmt(ea['commission'])} más {_fmt(ea['commission_iva'])} de IVA, y el ISR estimado "
                f"{_fmt(ea['isr_estimate'])}{pens}. Te quedan unos {_fmt(ea['net_estimate'])} netos.{promo}")
    if intent == "reputacion":
        avg = f"{rp['promedio']:g}" if rp["promedio"] is not None else "sin promedio"
        obs = (f" Estás en observación hasta {rp['observacion_hasta'][:10]}." if rp["en_observacion"] else "")
        return (f"Tu nivel es {rp['nivel']}, con promedio {avg} en {rp['calificaciones']} calificación(es) y "
                f"{rp['strikes']} strike(s).{obs} Reportes en revisión: {rp['reportes'].get('pendiente', 0)}. "
                "Llega a la hora, entrega los litros completos y manda evidencia para subir de nivel.")
    if intent == "solicitudes":
        if not sol["cantidad"]:
            s = "Ahora no hay solicitudes abiertas a menos de 25 km."
        else:
            s = (f"Hay {sol['cantidad']} solicitud(es) abierta(s) a menos de 25 km (la más cercana a "
                 f"{sol['mas_cercana_km']:g} km) por {sol['litros_totales']:,} L en total.")
        return (f"{s} Tienes {act['activos']} pedido(s) activo(s), {act['con_contrato_firmado']} con contrato "
                "firmado. Revisa Solicitudes para ofertar.")
    if intent == "cancelacion":
        pend = (f"Tienes {pen['pendientes']} pago(s) pendiente(s) con la plataforma (liquidación semanal y "
                f"amonestaciones) por {_fmt(pen['total_pendiente'])}."
                if pen["pendientes"] else "No tienes amonestaciones pendientes.")
        liq = ""
        if pen["suspendida"]:
            liq = (f" Tu pipa está suspendida por adeudo: debes {_fmt(pen['total_vencido'])} de tu liquidación semanal; "
                   "págala y repórtala en Cuenta para volver a recibir solicitudes.")
        elif pen["proximo_vencimiento"]:
            liq = f" Tu próxima liquidación vence el {pen['proximo_vencimiento'][:10]}."
        return ("Antes del pago completo el viaje no está confirmado: si cancelas (o rechazas) sin que el pedido "
                "esté pagado, es sin costo y sin strike para ti, y reembolsas lo que ya se hubiera pagado. Con el "
                "pedido pagado, cancelar te cuesta 20 % del total (mínimo $150) si aún no sales, o 30 % "
                "(mínimo $250) si vas en camino, más el reembolso del 100 % y un strike; esa amonestación se "
                "suma a tu liquidación semanal con la plataforma. Si llegas 60 minutos tarde, el cliente "
                f"cancela gratis y la amonestación es tuya. {pend}{liq}")
    return ("Hola, soy tu agente. Te ayudo con tu precio y tarifa, el clima, impuestos, comisión y ganancias, "
            f"tu reputación, las solicitudes cercanas y las cancelaciones. Hoy llevas {_fmt(ea['gross'])} "
            f"brutos esta semana y hay {sol['cantidad']} solicitud(es) cerca. ¿Qué quieres revisar?")


def suggestions_for(intent: str) -> list:
    out = SUGGESTIONS.get(intent) or DEFAULT_SUGGESTIONS
    return out[:4] if len(out) >= 2 else DEFAULT_SUGGESTIONS[:4]


# ---------------------------------------------------------------- Gemini
PROMPT = """Eres el agente de Agua en tu Casa que aconseja a un piparo (dueño de una pipa de agua) en México.
Reglas estrictas:
- Responde en español, amable y directo, en MÁXIMO 120 palabras.
- Usa SOLO cifras que aparezcan en el CONTEXTO. No inventes datos, precios, porcentajes ni fechas.
- Si no tienes el dato en el contexto, dilo con honestidad.
- Solo aconsejas: no puedes cambiar la tarifa ni nada de su cuenta. No des asesoría fiscal formal.
- Para calificar la tarifa usa el SIGNO de diferencia_vs_mediana_pct: si es mayor que 0 el precio está por encima de la mediana y debes decir «más cara que la mediana» (NUNCA «competitiva» ni «muy competitiva»); solo si es menor que 0 puedes decir que es competitiva o más barata. Apóyate en posicion_vs_mediana.
- Sin listas largas ni encabezados; texto corto.

CONTEXTO (JSON):
{ctx}

CONVERSACIÓN RECIENTE:
{history}

Pregunta del piparo: {message}
Respuesta:"""


def _numbers(text: str) -> set:
    out = set()
    for n in _NUM.findall(text):
        n = n.rstrip(".,").replace(",", "")
        if n:
            out.add(n.rstrip("0").rstrip(".") if "." in n else n)
    return out


def _gemini_reply(message: str, history: list, ctx: dict):
    ctx_json = json.dumps(ctx, ensure_ascii=False, default=str)
    hist = "\n".join(f"{'Piparo' if h['role'] == 'user' else 'Agente'}: {h['text']}" for h in history) or "(vacía)"
    try:
        txt = gemini_client.generate(PROMPT.format(ctx=ctx_json, history=hist, message=message)).strip()
    except Exception as exc:
        log.warning("Gemini falló en el chat del pipero: %s", exc)
        return None
    if not txt or len(txt.split()) > MAX_WORDS + 20:
        return None
    allowed = _numbers(ctx_json) | _numbers(message) | _numbers(hist) | KNOWN_NUMBERS
    invented = [n for n in _numbers(txt) if len(n.replace(".", "")) >= 2 and n not in allowed]
    if invented:
        log.warning("Gemini inventó cifras en el chat del pipero: %s", invented)
        return None
    return txt


# ---------------------------------------------------------------- entrada
def chat(conn, p, household: dict, message: str, history: list, now: float | None = None) -> dict:
    ctx = build_context(conn, p, household, now)
    intent = detect_intent(message)
    reply = None
    if gemini_client.is_configured():
        reply = _gemini_reply(message, history, ctx)
    if reply is None:
        reply = rule_reply(intent, ctx)
    return {"reply": reply, "suggestions": suggestions_for(intent)}
