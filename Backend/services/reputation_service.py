"""Reputación y castigo automático (API_V2.md §0 y §8).

evaluate() se llama después de cada calificación y cuando soporte verifica un reporte.
Una pipa entra en observación si cumple alguna regla; cada entrada suma un strike y fija
la duración del castigo: 7 / 15 / 30 días. Con 3 o más strikes tampoco sale en cotizaciones.
"""

import re

from services import fleet_logic as fleet
from services.fleet_service import effective_tier, is_penalized

WINDOW_S = 30 * 86400
PENALTY_DAYS = {1: 7, 2: 15}   # 3 o más: 30
MIN_RATINGS = 3
AVG_LIMIT = 3.5
BAD_STARS = 2
MIN_COMPLAINTS = 2
VERIFIED_CATEGORIES = ("calidad_agua", "no_llego")

_COMPLAINT = re.compile(
    r"\b(sucia|sucio|turbia|turbio|olor|mala calidad|no llego|nunca llego|incompleta|incompleto|"
    r"menos litros)\b"
)


def penalty_days(strikes: int) -> int:
    return PENALTY_DAYS.get(int(strikes), 30)


def is_complaint(comment) -> bool:
    """¿El comentario habla de agua sucia/turbia/con olor, de que no llegó o de litros faltantes?"""
    return bool(comment and _COMPLAINT.search(fleet.strip_accents(comment)))


def _state(p, triggered=False, reasons=None, t=None) -> dict:
    t = fleet.now() if t is None else t
    return {"triggered": triggered, "reasons": reasons or [], "penalized": is_penalized(p, t),
            "strikes": p["strikes"], "penalty_until": p["penalty_until"],
            "penalty_reason": p["penalty_reason"]}


def evaluate(conn, provider_id: int, now: float | None = None) -> dict:
    """Aplica las reglas de observación. No suma strikes si la pipa ya está castigada."""
    now = fleet.now() if now is None else now
    p = conn.execute("SELECT * FROM providers WHERE id = %s FOR UPDATE", (provider_id,)).fetchone()
    if p is None or is_penalized(p, now):
        return _state(p, t=now) if p else {"triggered": False, "reasons": [], "penalized": False}

    # Solo cuenta lo posterior al castigo anterior (si no, la misma queja castigaría una y otra vez).
    cutoff = now - WINDOW_S
    if p["penalty_until"] is not None and p["strikes"]:
        prev_start = p["penalty_until"].timestamp() - penalty_days(p["strikes"]) * 86400
        cutoff = max(cutoff, prev_start)

    ratings = conn.execute(
        """SELECT stars, comment FROM ratings
            WHERE provider_id = %s AND created_at > to_timestamp(%s)""",
        (provider_id, cutoff),
    ).fetchall()
    reasons = []
    if len(ratings) >= MIN_RATINGS:
        avg = sum(r["stars"] for r in ratings) / len(ratings)
        if avg < AVG_LIMIT:
            reasons.append(f"Promedio bajo en los últimos 30 días: {avg:.1f} con "
                           f"{len(ratings)} calificaciones")
    if sum(1 for r in ratings if r["stars"] <= BAD_STARS and is_complaint(r["comment"])) >= MIN_COMPLAINTS:
        reasons.append("Quejas de agua sucia o con olor, de que no llegó o de litros incompletos "
                       "en calificaciones bajas")
    verified = conn.execute(
        """SELECT 1 FROM reports
            WHERE provider_id = %s AND status = 'verificado' AND category = ANY(%s)
              AND resolved_at > to_timestamp(%s) LIMIT 1""",
        (provider_id, list(VERIFIED_CATEGORIES), cutoff),
    ).fetchone()
    if verified:
        reasons.append("Reporte verificado por soporte (calidad del agua o no llegó)")
    if not reasons:
        return _state(p, t=now)

    strikes = p["strikes"] + 1
    p = conn.execute(
        """UPDATE providers SET strikes = %s, penalty_until = to_timestamp(%s), penalty_reason = %s
            WHERE id = %s RETURNING *""",
        (strikes, now + penalty_days(strikes) * 86400, "; ".join(reasons), provider_id),
    ).fetchone()
    return _state(p, True, reasons, now)


def add_strike(conn, provider_id: int, reason: str, now: float | None = None) -> dict:
    """Strike explícito (p. ej. la pipa canceló con contrato firmado). Reusa los castigos de 7/15/30 días.

    A diferencia de evaluate(), siempre suma el strike; si ya estaba castigada, el castigo vigente
    se extiende si el nuevo dura más."""
    now = fleet.now() if now is None else now
    p = conn.execute("SELECT * FROM providers WHERE id = %s FOR UPDATE", (provider_id,)).fetchone()
    strikes = p["strikes"] + 1
    until = now + penalty_days(strikes) * 86400
    if p["penalty_until"] is not None:
        until = max(until, p["penalty_until"].timestamp())
    p = conn.execute(
        """UPDATE providers SET strikes = %s, penalty_until = to_timestamp(%s), penalty_reason = %s
            WHERE id = %s RETURNING *""",
        (strikes, until, reason, provider_id),
    ).fetchone()
    return _state(p, True, [reason], now)


def summary(conn, p, now: float | None = None) -> dict:
    """GET /api/provider/reputation."""
    now = fleet.now() if now is None else now
    pen = is_penalized(p, now)
    recent = conn.execute(
        """SELECT stars, comment, created_at FROM ratings WHERE provider_id = %s
            ORDER BY created_at DESC, id DESC LIMIT 10""", (p["id"],)
    ).fetchall()
    counts = {"pendiente": 0, "verificado": 0, "descartado": 0}
    for r in conn.execute(
        "SELECT status, COUNT(*) AS n FROM reports WHERE provider_id = %s GROUP BY status", (p["id"],)
    ).fetchall():
        counts[r["status"]] = r["n"]
    count = p["rating_count"] or 0
    advice = []
    if pen:
        advice.append(f"Estás en observación hasta el {p['penalty_until'].astimezone(fleet.MX_TZ):%d/%m/%Y}: "
                      "apareces al final de la lista y tu precio baja un 5 %. Cumple tus entregas y "
                      "pide a tus clientes que califiquen para salir antes de tu siguiente castigo.")
        if p["strikes"] >= 3:
            advice.append("Con 3 o más strikes no apareces en cotizaciones ni ofertas mientras dure.")
    if count == 0:
        advice.append("Aún no tienes calificaciones: tus primeros pedidos son los que más cuentan. "
                      "Un precio de entrada competitivo te ayuda a conseguirlos.")
    elif p["rating_avg"] is not None and float(p["rating_avg"]) < 4.5:
        advice.append("Para subir de nivel necesitas un promedio de 4.5 o más: llega a la hora, "
                      "entrega los litros completos y manda evidencia de la entrega.")
    if counts["pendiente"]:
        advice.append(f"Tienes {counts['pendiente']} reporte(s) en revisión. No afectan tu reputación "
                      "hasta que soporte los verifique; tienes derecho de réplica.")
    if counts["verificado"]:
        advice.append("Un reporte verificado de calidad del agua o de que no llegó te pone en observación.")
    if not advice:
        advice.append("Tu reputación va bien. Sigue entregando completo y a tiempo.")
    return {
        "tier": effective_tier(p, now), "rating_avg": float(p["rating_avg"]) if p["rating_avg"] is not None else None,
        "rating_count": count, "is_new": count == 0, "penalized": pen,
        "penalty_until": p["penalty_until"].isoformat() if pen else None,
        "penalty_reason": p["penalty_reason"] if pen else None, "strikes": p["strikes"],
        "recent": [{"stars": r["stars"], "comment": r["comment"],
                    "created_at": r["created_at"].isoformat()} for r in recent],
        "reports": counts, "advice": advice,
    }
