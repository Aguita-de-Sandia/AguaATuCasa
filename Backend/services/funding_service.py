"""Plazo para juntar el pago, entrega "cuándo" y expiración (API_V8.md).

- El plazo (`funding_deadline`) corre desde que el pedido pasa a 'accepted' (ya se puede pagar).
- Si vence sin estar pagado completo, el pedido se cancela solo (`cancel_reason = 'funding_expired'`):
  sin sanción, sin strike, no cuenta para el bloqueo y con reembolso del 100 % a quien ya pagó
  (los reembolsos quedan 'pendiente' y los marca la pipa, igual que cualquier cancelación previa al pago).
- La expiración es perezosa: cada lectura de una orden la revisa (con bloqueo, idempotente) y un barrido
  global, limitado a una vez cada 5 min por proceso, atiende las demás.
- Todo el tiempo sale de `fleet_logic.now` para que las pruebas puedan mover el reloj.
"""

import time
from datetime import datetime
from decimal import Decimal

from core.errors import ApiError
from core.utils import money
from services import fleet_logic as fleet

HOURS_OPTIONS = (2, 6, 12, 24, 48)
HOURS_SOLO = 2
HOURS_SHARED = 24
EXTENSION_H = 24
EXPIRED_REASON = "funding_expired"
EXPIRED_MESSAGE = "No se juntó el pago a tiempo. Nadie fue sancionado y se devuelve lo pagado."

SCHED_MIN_S = 3600                  # scheduled_at >= ahora + 1 h
SCHED_MAX_S = 7 * 86400             # ... y <= ahora + 7 días
ASAP_SWITCH_S = 30 * 60             # al pagar completo, una cita a menos de 30 min pasa a 'asap'

SWEEP_EVERY_S = 300
_last_sweep: float | None = None


def reset_sweep_cache() -> None:
    global _last_sweep
    _last_sweep = None


# ---------------------------------------------------------------- entrada
def parse_hours(v):
    """funding_hours opcional: None si no viene; 400 invalid_funding_hours si no es 2/6/12/24/48."""
    if v is None or v == "":
        return None
    try:
        if isinstance(v, bool):
            raise ValueError
        d = Decimal(str(v).strip())
        if d != d.to_integral_value():
            raise ValueError
        h = int(d)
    except Exception:
        h = None
    if h not in HOURS_OPTIONS:
        raise ApiError(400, "invalid_funding_hours",
                       "funding_hours debe ser 2, 6, 12, 24 o 48",
                       {"details": {"allowed": list(HOURS_OPTIONS)}})
    return h


def default_hours(conn, order_id: int) -> int:
    """Compra en conjunto (más de un hogar) 24 h; solo, 2 h."""
    n = conn.execute("SELECT COUNT(*) AS n FROM order_members WHERE order_id = %s",
                     (order_id,)).fetchone()["n"]
    return HOURS_SHARED if n > 1 else HOURS_SOLO


# ---------------------------------------------------------------- plazo
def start_deadline(conn, order_id: int, now: float | None = None) -> None:
    """El pedido acaba de pasar a 'accepted': fija funding_hours (si no se eligió) y el plazo."""
    now = fleet.now() if now is None else now
    o = conn.execute("SELECT funding_hours FROM orders WHERE id = %s", (order_id,)).fetchone()
    hours = o["funding_hours"] or default_hours(conn, order_id)
    conn.execute(
        """UPDATE orders SET funding_hours = %s,
                             funding_deadline = to_timestamp(%s) + make_interval(hours => %s)
            WHERE id = %s""",
        (hours, now, hours, order_id),
    )


def is_pending(order) -> bool:
    """¿Esperando el pago completo, con plazo?"""
    return order["status"] == "accepted" and order.get("funding_deadline") is not None


def is_due(order, now: float) -> bool:
    return is_pending(order) and now > order["funding_deadline"].timestamp()


def seconds_to_deadline(order, now: float):
    if not is_pending(order):
        return None
    return max(0, int(order["funding_deadline"].timestamp() - now))


def require_not_expired(order, now: float) -> None:
    """409 funding_expired si el plazo ya venció (la orden se cancelará en la siguiente lectura)."""
    if is_due(order, now):
        raise ApiError(409, "funding_expired", EXPIRED_MESSAGE)


def fields(conn, order, now: float | None = None) -> dict:
    """Campos del plazo y de la entrega para el JSON de la orden."""
    now = fleet.now() if now is None else now
    hours = order["funding_hours"]
    if hours is None:
        hours = default_hours(conn, order["id"])      # vista previa del default (se fija al aceptarse)
    dl = order["funding_deadline"]
    return {
        "funding_hours": hours,
        "funding_deadline": dl.isoformat() if dl else None,
        "funding_extended": bool(order["funding_extended"]),
        "seconds_to_deadline": seconds_to_deadline(order, now),
        "delivery_mode": order["delivery_mode"] or "asap",
        "scheduled_at": order["scheduled_at"].isoformat() if order["scheduled_at"] else None,
        "funded_at": order["funded_at"].isoformat() if order["funded_at"] else None,
        "cancel_reason": order["cancel_reason"],
        "cancel_message": EXPIRED_MESSAGE if order["cancel_reason"] == EXPIRED_REASON else None,
    }


# ---------------------------------------------------------------- expiración
def _expire_locked(conn, order, now: float) -> None:
    from services import contract_service
    contract_service.mark_refunds(conn, order["id"])
    refund = sum((money(m["refund_due"] or 0) for m in conn.execute(
        "SELECT refund_due FROM order_members WHERE order_id = %s", (order["id"],)).fetchall()),
        Decimal("0"))
    conn.execute(
        "UPDATE orders SET status = 'cancelled', cancel_reason = %s, updated_at = now() WHERE id = %s",
        (EXPIRED_REASON, order["id"]),
    )
    contract_service.record_cancellation(
        conn, order, "system", now, phase="firmado", penalty=0, refund_total=refund,
        reason=EXPIRED_REASON, status="condonada", after_payment=False)


def expire_if_due(conn, order_id: int, now: float | None = None) -> bool:
    """Cancela la orden si su plazo venció sin estar pagada. Idempotente y segura ante carreras:
    revisa barato y, solo si toca, bloquea la fila y revisa de nuevo. True si la canceló."""
    now = fleet.now() if now is None else now
    o = conn.execute("SELECT status, funding_deadline FROM orders WHERE id = %s", (order_id,)).fetchone()
    if not o or not is_due(o, now):
        return False
    order = conn.execute("SELECT * FROM orders WHERE id = %s FOR UPDATE", (order_id,)).fetchone()
    if not is_due(order, now):
        return False
    _expire_locked(conn, order, now)
    return True


def sweep(conn, now: float | None = None, force: bool = False) -> int:
    """Expira todas las órdenes vencidas. A lo más una vez cada 5 min por proceso."""
    global _last_sweep
    now = fleet.now() if now is None else now
    mono = time.monotonic()
    if not force and _last_sweep is not None and mono - _last_sweep < SWEEP_EVERY_S:
        return 0
    _last_sweep = mono
    ids = conn.execute(
        """SELECT id FROM orders WHERE status = 'accepted' AND funding_deadline IS NOT NULL
                                   AND funding_deadline < to_timestamp(%s) ORDER BY id""",
        (now,),
    ).fetchall()
    return sum(1 for r in ids if expire_if_due(conn, r["id"], now))


# ---------------------------------------------------------------- extender
def extend(conn, order) -> None:
    """Suma 24 h al plazo, una sola vez. La orden ya está bloqueada y no vencida."""
    if order["funding_extended"]:
        raise ApiError(409, "already_extended", "El plazo ya se extendió una vez")
    conn.execute(
        """UPDATE orders SET funding_deadline = funding_deadline + make_interval(hours => %s),
                             funding_extended = true, updated_at = now() WHERE id = %s""",
        (EXTENSION_H, order["id"]),
    )


# ---------------------------------------------------------------- entrega (cuándo)
def window_text(sched_ts) -> str:
    if sched_ts is None:
        return "lo antes posible"
    return datetime.fromtimestamp(sched_ts, fleet.MX_TZ).strftime("%d/%m %H:%M")


def validate_schedule(body: dict, now: float):
    """-> ('asap', None) | ('scheduled', ts). 400 invalid_mode / invalid_scheduled_at."""
    mode = body.get("mode")
    if mode == "asap":
        return "asap", None
    if mode != "scheduled":
        raise ApiError(400, "invalid_mode", "mode debe ser 'asap' o 'scheduled'")
    ts = fleet.parse_iso(body.get("scheduled_at"))
    if ts is None or ts < now + SCHED_MIN_S or ts > now + SCHED_MAX_S:
        raise ApiError(400, "invalid_scheduled_at",
                       "scheduled_at debe ser una fecha ISO-8601 entre 1 hora y 7 días a partir de ahora")
    return "scheduled", ts


def set_schedule(conn, order, mode: str, ts, now: float) -> None:
    """Guarda la entrega elegida. La orden ya está bloqueada y validada."""
    if mode == "asap":
        conn.execute(
            """UPDATE orders SET delivery_mode = 'asap', scheduled_at = NULL,
                                 time_window = %s, updated_at = now() WHERE id = %s""",
            (window_text(None), order["id"]))
    else:
        conn.execute(
            """UPDATE orders SET delivery_mode = 'scheduled', scheduled_at = to_timestamp(%s),
                                 time_window = %s, updated_at = now() WHERE id = %s""",
            (ts, window_text(ts), order["id"]))


def mark_funded(conn, order_id: int, now: float | None = None) -> None:
    """Pedido pagado completo: status 'funded', funded_at, y una cita a menos de 30 min pasa a 'asap'."""
    now = fleet.now() if now is None else now
    conn.execute("UPDATE orders SET status = 'funded', funded_at = to_timestamp(%s) WHERE id = %s",
                 (now, order_id))
    o = conn.execute("SELECT delivery_mode, scheduled_at FROM orders WHERE id = %s", (order_id,)).fetchone()
    if o["delivery_mode"] == "scheduled" and (
            o["scheduled_at"] is None or o["scheduled_at"].timestamp() < now + ASAP_SWITCH_S):
        conn.execute("UPDATE orders SET delivery_mode = 'asap', scheduled_at = NULL, time_window = %s "
                     "WHERE id = %s", (window_text(None), order_id))
