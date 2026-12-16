"""Contrato del pedido, cancelaciones y amonestaciones (API_V3.md §2).

Nace cuando todos aceptan la misma versión (status 'accepted'): se guarda una foto en
orders.contract. Desde entonces el precio, los litros, la pipa y el reparto no cambian.

No hay cuenta concentradora: el dinero solo se "cobra" si ya se movió. El viaje solo se confirma
(la pipa solo sale) con el pedido pagado completo (status 'funded'). Por eso:
- contrato firmado pero sin pago completo (status 'accepted'), cancele quien cancele: nadie se movió.
  $0, SIN strike para la pipa y NO cuenta para el bloqueo del cliente. Quien ya pagó recibe el 100 %
  (lo reembolsa la pipa);
- pagado completo, cancela el cliente: la amonestación se descuenta del reembolso (proporcional a lo
  que pagó cada hogar) y la pipa se la queda; queda 'aplicada' al instante, nunca como deuda. Cuenta
  para el bloqueo (2 en 30 días -> 7 días);
- pagado completo, cancela la pipa: reembolsa el 100 % y su amonestación se suma a su liquidación
  semanal con la plataforma (settlement_service, línea "Amonestaciones"), más un strike.
Solo las cancelaciones con after_payment = true cuentan para el bloqueo y llevan amonestación/strike.
"""

import json
from datetime import datetime, timedelta
from decimal import Decimal

from core import config
from core.errors import ApiError
from core.utils import money, num
from services import fleet_logic as fleet
from services.report_service import SUPPORT_EMAIL

LATE_S = 60 * 60                   # la pipa se considera tarde 60 min después de lo pactado
BLOCK_WINDOW_DAYS = 30
BLOCK_CANCELS = 2
BLOCK_DAYS = 7

CLIENT_SIGNED = (Decimal("0.10"), Decimal("50"))      # (porcentaje del total, mínimo)
CLIENT_TRANSIT_MIN_PCT = Decimal("0.25")              # mínimo del 25 % del total
PROVIDER_SIGNED = (Decimal("0.20"), Decimal("150"))
PROVIDER_TRANSIT = (Decimal("0.30"), Decimal("250"))

LOCKED_MESSAGE = "Ya hay un contrato firmado: el precio y los litros no se pueden cambiar."
PHASES = ("sin_contrato", "firmado", "en_camino", "entregado", "cancelado")


# ---------------------------------------------------------------- utilidades
def json_value(v):
    if isinstance(v, str):
        try:
            return json.loads(v)
        except ValueError:
            return None
    return v


def _cap(total, pct, minimum) -> Decimal:
    """max(pct * total, mínimo) sin pasar del total."""
    return min(money(total), max(money(total * pct), money(minimum)))


def is_signed(order) -> bool:
    return order.get("contract_signed_at") is not None


def require_unlocked(order) -> None:
    """409 contract_locked si el pedido ya tiene contrato firmado y sigue vigente."""
    if is_signed(order) and order["status"] != "cancelled":
        raise ApiError(409, "contract_locked", LOCKED_MESSAGE)


def _fmt(x) -> str:
    x = Decimal(str(x))
    return f"${x:,.0f}" if x == x.to_integral_value() else f"${x:,.2f}"


# ---------------------------------------------------------------- foto del contrato
def default_policy(provider, total) -> dict:
    total = money(total or 0)
    return {
        "late_minutes": LATE_S // 60,
        "client": {
            "firmado": {"pct": int(CLIENT_SIGNED[0] * 100), "min": num(CLIENT_SIGNED[1]),
                        "penalty": num(_cap(total, *CLIENT_SIGNED))},
            "en_camino": {"transfer_fee": num(money(provider["fixed_fee"] if provider else 0)),
                          "per_km": num(money((provider or {}).get("price_per_km") or 0)),
                          "min_pct": int(CLIENT_TRANSIT_MIN_PCT * 100),
                          "min_penalty": num(min(total, money(total * CLIENT_TRANSIT_MIN_PCT)))},
            "retraso": {"penalty": 0},
        },
        "before_payment": {"penalty": 0, "strike": False, "counts_toward_block": False, "refund_pct": 100},
        "provider": {
            "firmado": {"pct": int(PROVIDER_SIGNED[0] * 100), "min": num(PROVIDER_SIGNED[1]),
                        "penalty": num(_cap(total, *PROVIDER_SIGNED)), "refund_pct": 100, "strike": True},
            "en_camino": {"pct": int(PROVIDER_TRANSIT[0] * 100), "min": num(PROVIDER_TRANSIT[1]),
                          "penalty": num(_cap(total, *PROVIDER_TRANSIT)), "refund_pct": 100, "strike": True},
        },
    }


def build_contract(conn, order) -> dict:
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
    rows = conn.execute(
        """SELECT m.household_id, m.liters, m.share, h.name
             FROM order_members m JOIN households h ON h.id = m.household_id
            WHERE m.order_id = %s ORDER BY m.id""",
        (order["id"],),
    ).fetchall()
    signed_at = fleet.now()
    return {
        "folio": f"CT-{order['id']}",
        "version": order["version"],
        "total": num(order["total_price"]),
        "liters_total": order["liters_total"],
        "scheduled_at": order["scheduled_at"].isoformat() if order["scheduled_at"] else None,
        "time_window": order["time_window"],
        "address": order["address"],
        "provider": {"id": p["id"], "name": p["name"], "driver": p["driver_name"], "plate": p["plate"]},
        "members": [{"household_id": r["household_id"], "name": r["name"], "liters": r["liters"],
                     "share": num(r["share"])} for r in rows],
        "cancel_policy": default_policy(p, order["total_price"]),
        "signed_at": fleet_iso(signed_at),
    }


def fleet_iso(ts: float) -> str:
    from datetime import datetime
    return datetime.fromtimestamp(ts, fleet.MX_TZ).isoformat()


def sign(conn, order_id: int) -> None:
    """Congela el contrato (la orden acaba de pasar a 'accepted')."""
    order = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()
    if order["provider_id"] is None or order["total_price"] is None:
        return
    contract = build_contract(conn, order)
    conn.execute(
        "UPDATE orders SET contract = %s::jsonb, contract_signed_at = to_timestamp(%s) WHERE id = %s",
        (json.dumps(contract), fleet.now(), order_id),
    )


# ---------------------------------------------------------------- fase
def _delivery_started(conn, order_id) -> bool:
    return conn.execute(
        """SELECT 1 FROM order_members WHERE order_id = %s
              AND delivery_status IN ('delivered','confirmed','disputed') LIMIT 1""",
        (order_id,),
    ).fetchone() is not None


def phase_of(conn, order) -> str:
    if order["status"] == "cancelled":
        return "cancelado"
    if order["status"] in ("delivered", "settled"):
        return "entregado"
    if is_signed(order) and order["status"] in ("accepted", "funded"):
        if _delivery_started(conn, order["id"]):
            return "entregado"
        return "en_camino" if order["dispatched_at"] is not None else "firmado"
    return "sin_contrato"


def contract_status(conn, order, household_id=None) -> str:
    """Estado del contrato para quien mira (API_V8.md §5): pendiente_firma | firmado_pendiente_pago |
    vigente | cancelado. Solo es vigente (obliga) con el pedido pagado completo."""
    if order["status"] == "cancelled":
        return "cancelado"
    if order["status"] in ("funded", "delivered", "settled"):
        return "vigente"
    if order["status"] == "accepted":
        return "firmado_pendiente_pago"
    if household_id is not None:
        m = conn.execute("SELECT accepted_version FROM order_members WHERE order_id = %s AND household_id = %s",
                         (order["id"], household_id)).fetchone()
        if m and m["accepted_version"] is not None and m["accepted_version"] == order["version"]:
            return "firmado_pendiente_pago"
    return "pendiente_firma"


def _when_text(iso) -> str:
    """'entrega agendada para el 16/12/2026 a las 09:00 (hora de CDMX)' a partir de un ISO o fecha."""
    ts = iso.timestamp() if hasattr(iso, "timestamp") else fleet.parse_iso(iso)
    if ts is None:
        return str(iso)
    d = datetime.fromtimestamp(ts, fleet.MX_TZ)
    return f"entrega agendada para el {d:%d/%m/%Y} a las {d:%H:%M}, hora de CDMX"


def is_late(conn, order, now: float) -> bool:
    """La pipa no llegó 60 min después de la hora pactada o de su ETA de viaje."""
    if order["status"] != "funded" or _delivery_started(conn, order["id"]):
        return False
    # Referencia de la hora pactada: la cita si la entrega es programada; si es 'asap', el momento en que
    # se pagó completo (mientras la pipa no haya salido). Con la pipa en camino manda su ETA (abajo).
    if order.get("delivery_mode") == "scheduled" or order.get("funded_at") is None:
        ref = order["scheduled_at"].timestamp() if order["scheduled_at"] is not None else None
    else:
        ref = order["funded_at"].timestamp() if order["dispatched_at"] is None else None
    if ref is not None and now > ref + LATE_S:
        return True
    if order["dispatched_at"] is not None and now > order["dispatched_at"].timestamp() + fleet.TRIP_S + LATE_S:
        return True
    return False


# ---------------------------------------------------------------- montos
def _members_paid(conn, order_id) -> list:
    return conn.execute(
        """SELECT id, household_id, payment_status,
                  COALESCE(paid_amount, share, 0) AS paid
             FROM order_members WHERE order_id = %s AND payment_status = 'confirmed' ORDER BY id""",
        (order_id,),
    ).fetchall()


def _transfer_fee(order, policy, provider) -> Decimal:
    """Cargo de traslado: cargo fijo + la parte de distancia recorrida (km * precio por km)."""
    cp = (policy or {}).get("client", {}).get("en_camino", {})
    fee = money(cp.get("transfer_fee", provider["fixed_fee"] if provider else 0))
    per_km = Decimal(str(cp.get("per_km", (provider or {}).get("price_per_km") or 0)))
    a = json_value(order["dispatched_from"]) or {}
    km = 0.0
    if a.get("lat") is not None and order["lat"] is not None and order["lng"] is not None:
        km = fleet.haversine_km(a["lat"], a["lng"], order["lat"], order["lng"])
    return fee + money(Decimal(str(km)) * per_km)


def plan(conn, order, party: str, now: float) -> dict:
    """Qué pasaría si `party` ('client' | 'provider') cancela AHORA.

    Devuelve allowed, phase, penalty, refund (reembolso total a los hogares), explanation y,
    solo para el cliente con retraso de la pipa, provider_penalty."""
    phase = phase_of(conn, order)
    total = money(order["total_price"] or 0)
    paid = _members_paid(conn, order["id"])
    paid_total = sum((money(m["paid"]) for m in paid), Decimal("0"))
    zero = Decimal("0")
    out = {"allowed": True, "phase": phase, "penalty": zero, "refund": zero, "explanation": "",
           "provider_penalty": zero, "late": False, "funded": False, "paid_total": zero,
           "counts": False, "cancel_count": 0, "strike": False, "collected_via": "none"}

    if phase == "cancelado":
        return {**out, "allowed": False, "explanation": "Este pedido ya está cancelado."}
    if phase == "entregado":
        return {**out, "allowed": False,
                "explanation": "El pedido ya se entregó: no se puede cancelar. Si hay un problema, "
                               f"envía un reporte a soporte ({SUPPORT_EMAIL})."}
    if phase == "sin_contrato":
        if party == "provider" and order["provider_id"] is None:
            return {**out, "allowed": False, "explanation": "Este pedido no tiene pipa asignada."}
        who = "Puedes cancelar" if party == "client" else "Puedes rechazar el pedido"
        return {**out, "explanation": f"{who} sin costo: todavía no hay contrato firmado."}

    policy = (json_value(order["contract"]) or {}).get("cancel_policy")
    provider = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()

    funded = order["status"] == "funded"
    out["funded"] = funded
    out["paid_total"] = paid_total

    if party == "client":
        used = counted_cancellations(conn, order["organizer_id"], now)
        if is_late(conn, order, now):
            pp = _cap(total, *PROVIDER_TRANSIT)
            return {**out, "late": True, "refund": paid_total, "provider_penalty": pp,
                    "collected_via": "none",
                    "explanation": "La pipa lleva más de 60 minutos de retraso: cancelas gratis, "
                                   f"se te reembolsa lo pagado ({_fmt(paid_total)}) y la amonestación "
                                   f"de {_fmt(pp)} se carga a la pipa."}
        if not funded:
            why = ("Sin costo y sin sanción: el viaje se confirma hasta que el pedido está pagado completo, "
                   "así que la pipa no se ha movido. No cuenta para el bloqueo.")
            if paid_total:
                why += f" Quien ya pagó recibe el 100 % ({_fmt(paid_total)}); lo reembolsa la pipa."
            return {**out, "refund": paid_total, "counts": False, "cancel_count": 0,
                    "collected_via": "none", "explanation": why}
        if phase == "firmado":
            pen = _cap(total, *CLIENT_SIGNED)
            why = (f"Pedido pagado y la pipa aún sin salir: la amonestación es {_fmt(pen)} "
                   "(10 % del total, mínimo $50).")
        else:
            pen = min(total, max(_transfer_fee(order, policy, provider),
                                 money(total * CLIENT_TRANSIT_MIN_PCT)))
            why = (f"La pipa ya va en camino: la amonestación es el cargo de traslado, {_fmt(pen)} "
                   "(mínimo 25 % del total).")
        pen = min(pen, paid_total)
        refund = paid_total - pen
        n = used + 1
        why += (f" Te devolvemos {_fmt(refund)} en total entre los hogares; la pipa se queda con {_fmt(pen)} "
                "por su tiempo y traslado (se descuenta del reembolso, no se cobra aparte). "
                f"Cuenta como cancelación {min(n, BLOCK_CANCELS)} de {BLOCK_CANCELS} en 30 días.")
        return {**out, "penalty": pen, "refund": refund, "counts": True, "cancel_count": n,
                "collected_via": "refund_deduction", "explanation": why}

    # party == "provider"
    if not funded:
        why = ("Sin costo y sin sanción: el viaje se confirma hasta que el pedido está pagado completo, "
               "así que nadie se ha movido. No sumas strike ni amonestación.")
        if paid_total:
            why += f" Debes reembolsar el 100 % de lo ya pagado ({_fmt(paid_total)})."
        return {**out, "refund": paid_total, "strike": False, "collected_via": "none", "explanation": why}
    pct, minimum = PROVIDER_SIGNED if phase == "firmado" else PROVIDER_TRANSIT
    pen = _cap(total, pct, minimum)
    pct_txt = f"{int(pct * 100)} %"
    return {**out, "penalty": pen, "refund": paid_total, "strike": True,
            "collected_via": "weekly_settlement",
            "explanation": (f"Si cancelas con el pedido pagado ({'pipa en camino' if phase == 'en_camino' else 'aún sin salir'}) "
                            f"debes reembolsar el 100 % ({_fmt(paid_total)}), sumas un strike y recibes una "
                            f"amonestación de {_fmt(pen)} ({pct_txt} del total, mínimo {_fmt(minimum)}). "
                            "La amonestación se suma a tu liquidación semanal con la plataforma, en la línea "
                            "\"Amonestaciones\".")}


def _public(p: dict) -> dict:
    """CancelQuote. `penalty` es la amonestación; `kept_by` dice quién se queda con ella y
    `collected_via` cómo se cobra ('refund_deduction' | 'weekly_settlement' | 'none')."""
    kept_by = None
    if p["penalty"] > 0:
        kept_by = "provider" if p["collected_via"] == "refund_deduction" else "platform"
    return {"allowed": p["allowed"], "penalty": num(p["penalty"]), "refund": num(p["refund"]),
            "explanation": p["explanation"], "phase": p["phase"], "funded": p["funded"],
            "paid_total": num(p["paid_total"]), "kept_by": kept_by, "collected_via": p["collected_via"],
            "counts_toward_block": p["counts"], "cancel_count": p["cancel_count"],
            "block_limit": BLOCK_CANCELS, "strike": p["strike"], "late": p["late"]}


def cancel_quotes(conn, order, now: float) -> dict:
    return {"client": _public(plan(conn, order, "client", now)),
            "provider": _public(plan(conn, order, "provider", now))}


# ---------------------------------------------------------------- cláusulas
def _demo_clause() -> str:
    cap = config.demo_charge_cap()
    if cap is None:
        return ""
    return " " + config.demo_message(cap)


def terms(conn, order) -> list:
    c = json_value(order["contract"]) or {}
    prov = c.get("provider")
    if prov is None and order["provider_id"] is not None:
        p = conn.execute("SELECT id, name FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
        prov = {"name": p["name"]} if p else None
    total = c.get("total", num(order["total_price"]))
    liters = c.get("liters_total", order["liters_total"])
    price = _fmt(total) if total is not None else "el precio acordado"
    pol = c.get("cancel_policy") or default_policy(None, order["total_price"])
    cp, pp = pol["client"], pol["provider"]
    pipa = prov["name"] if prov else "la pipa"
    when = c.get("scheduled_at") or order["scheduled_at"]
    items = [
        f"Precio fijo: el total del pedido es {price} MXN por {liters:,} litros. Una vez firmado "
        "el contrato, el precio, los litros, la pipa y el reparto entre hogares ya no cambian.",
        "Cada hogar paga únicamente su parte del total, según los litros que pidió.",
        f"Forma de pago: por CoDi, directo a la cuenta de pey de {pipa}. El dinero nunca pasa por la "
        "plataforma: no lo recibe ni lo guarda." + _demo_clause(),
        "Antes de que el pedido esté pagado completo el viaje no está confirmado: si cancela cualquiera de "
        "las partes con el contrato firmado, es sin costo y sin sanción para nadie (la pipa no recibe "
        "strike y al cliente no le cuenta para el bloqueo). Quien ya pagó recibe el 100 %. Con el pedido "
        f"pagado y la pipa sin salir, la amonestación del cliente es de {cp['firmado']['pct']} % del total "
        f"(mínimo {_fmt(cp['firmado']['min'])}); con la pipa en camino, el cargo de traslado (cargo fijo más la "
        f"distancia), con un mínimo de {cp['en_camino']['min_pct']} % del total. Se descuenta del reembolso y "
        "la pipa se queda con ella por su tiempo y traslado; nunca se cobra aparte ni excede lo pagado. "
        f"Estas cancelaciones cuentan para el bloqueo: con {BLOCK_CANCELS} en 30 días no podrá crear pedidos por "
        f"{BLOCK_DAYS} días.",
        "Si cancela la pipa con el pedido ya pagado: reembolsa el 100 %, suma un strike y recibe una "
        f"amonestación de {pp['firmado']['pct']} % del total (mínimo {_fmt(pp['firmado']['min'])}) si aún no "
        f"sale, o de {pp['en_camino']['pct']} % (mínimo {_fmt(pp['en_camino']['min'])}) si va en camino. Esa "
        "amonestación se suma a su liquidación semanal con la plataforma, que se queda con ella para "
        "financiar el soporte y la verificación de reportes. Antes del pago completo, cancelar no tiene "
        "costo ni strike.",
        "Retraso: si la pipa no llega 60 minutos después de la hora pactada" +
        (f" ({_when_text(when)})" if when else "") + " o de su tiempo estimado de llegada, puedes cancelar "
        "gratis, recibes el 100 % y la amonestación se carga a la pipa.",
        "Reembolsos: como el dinero nunca pasa por la plataforma, los reembolsos los hace "
        "la pipa directamente a cada hogar; quedan registrados como pendientes hasta que la pipa los "
        "marque como hechos.",
        "Las amonestaciones no se cobran por CoDi desde la plataforma: la del cliente se descuenta de "
        "su reembolso (proporcional a lo que pagó cada hogar) y la de la pipa se suma a su liquidación semanal.",
        f"Quejas y reportes: una vez entregado el pedido ya no se cancela; reporta cualquier problema "
        f"desde el pedido o escribe a soporte: {SUPPORT_EMAIL}.",
    ]
    return items


def contract_view(conn, order, now: float, household_id=None) -> dict:
    c = json_value(order["contract"]) or {}
    policy = c.get("cancel_policy")
    if policy is None:       # aún sin contrato: la política que se firmaría con el total y la pipa actuales
        prov = None
        if order["provider_id"] is not None:
            prov = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
        policy = default_policy(prov, order["total_price"])
    return {
        "policy": policy,
        "contract": json_value(order["contract"]),
        "signed": is_signed(order),
        "contract_status": contract_status(conn, order, household_id),
        "phase": phase_of(conn, order),
        "terms": terms(conn, order),
        "cancel_quote": cancel_quotes(conn, order, now),
    }


# ---------------------------------------------------------------- cancelaciones
def _collected_via(row) -> str:
    if not row["penalty"] or row["penalty_status"] == "condonada":
        return "none"
    return "refund_deduction" if row["by_party"] == "client" else "weekly_settlement"


def cancellation_json(row) -> dict | None:
    if not row:
        return None
    return {
        "id": row["id"], "by": row["by_party"] if row["by_party"] in ("client", "system") else "provider",
        "phase": row["phase"], "penalty": num(row["penalty"]), "refund_total": num(row["refund_total"]),
        "reason": row["reason"], "penalty_status": row["penalty_status"],
        "collected_via": _collected_via(row),
        "counts_toward_block": bool(row["by_party"] == "client" and row["after_payment"]
                                    and row["phase"] in ("firmado", "en_camino")),
        "created_at": row["created_at"].isoformat() if row["created_at"] else None,
    }


def order_cancellation(conn, order_id: int):
    """La cancelación de la orden (la primera que se registró), o None."""
    row = conn.execute(
        "SELECT * FROM cancellations WHERE order_id = %s ORDER BY id LIMIT 1", (order_id,)
    ).fetchone()
    return cancellation_json(row)


def record_cancellation(conn, order, by, now, *, household_id=None, provider_id=None, phase, penalty, refund_total,
            reason, status, after_payment=False):
    return conn.execute(
        """INSERT INTO cancellations (order_id, by_party, household_id, provider_id, phase, penalty,
                                      refund_total, reason, penalty_status, after_payment, created_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, to_timestamp(%s)) RETURNING *""",
        (order["id"], by, household_id, provider_id, phase, penalty, refund_total, reason, status,
         after_payment, now),
    ).fetchone()


def mark_refunds(conn, order_id, deduct: Decimal = Decimal("0")) -> Decimal:
    return _mark_refunds(conn, order_id, deduct)


def _mark_refunds(conn, order_id, deduct: Decimal = Decimal("0")) -> Decimal:
    """Marca a los hogares con pago confirmado como reembolsados y registra lo que se les debe.

    `deduct` (amonestación del cliente) se reparte entre los hogares en proporción a lo que pagó
    cada uno (el último absorbe el redondeo). Devuelve lo realmente descontado."""
    paid = _members_paid(conn, order_id)
    paid_total = sum((money(m["paid"]) for m in paid), Decimal("0"))
    deduct = min(money(deduct), paid_total)
    deducted = Decimal("0")
    for i, m in enumerate(paid):
        due = money(m["paid"])
        if deduct > 0 and paid_total > 0:
            cut = deduct - deducted if i == len(paid) - 1 else min(due, money(deduct * due / paid_total))
            due -= cut
            deducted += cut
        conn.execute(
            """UPDATE order_members SET payment_status = 'refunded', refund_due = %s,
                      refund_status = CASE WHEN %s > 0 THEN 'pendiente' ELSE NULL END
                WHERE id = %s""",
            (due, due, m["id"]),
        )
    return deducted


def client_cancel(conn, order, household_id: int, reason, now: float) -> dict:
    """El organizador cancela. La orden ya está bloqueada (FOR UPDATE). Devuelve la fila de cancelación."""
    pl = plan(conn, order, "client", now)
    if not pl["allowed"]:
        raise ApiError(409, "cannot_cancel", pl["explanation"])
    penalty = pl["penalty"]
    refund_total = Decimal("0")
    status = "condonada"
    if pl["phase"] != "sin_contrato":
        deducted = _mark_refunds(conn, order["id"], penalty)
        refund_total = sum((money(m["refund_due"] or 0) for m in conn.execute(
            "SELECT refund_due FROM order_members WHERE order_id = %s", (order["id"],)).fetchall()),
            Decimal("0"))
        if deducted > 0:
            status = "aplicada"      # descontada del reembolso: cobrada, nunca una deuda pendiente
            penalty = deducted
    conn.execute("UPDATE orders SET status = 'cancelled', updated_at = now() WHERE id = %s", (order["id"],))
    phase = "retraso" if pl["late"] else pl["phase"]
    row = record_cancellation(conn, order, "client", now, household_id=household_id, phase=phase, penalty=penalty,
                  refund_total=refund_total, reason=reason, status=status, after_payment=bool(pl["funded"]))
    if pl["late"] and pl["provider_penalty"] > 0:
        record_cancellation(conn, order, "provider", now, provider_id=order["provider_id"], phase="retraso",
                penalty=pl["provider_penalty"], refund_total=Decimal("0"),
                reason="Retraso de la pipa", status="pendiente", after_payment=True)
    return row


def provider_cancel(conn, order, provider_id: int, reason, now: float) -> dict:
    """La pipa cancela con contrato firmado: reembolso total. Solo con el pedido pagado completo hay
    strike y una amonestación que va a su liquidación semanal."""
    from services import reputation_service
    pl = plan(conn, order, "provider", now)
    if not pl["allowed"]:
        raise ApiError(409, "cannot_cancel", pl["explanation"])
    _mark_refunds(conn, order["id"])
    conn.execute("UPDATE orders SET status = 'cancelled', updated_at = now() WHERE id = %s", (order["id"],))
    status = "pendiente" if pl["penalty"] > 0 else "condonada"
    row = record_cancellation(conn, order, "provider", now, provider_id=provider_id, phase=pl["phase"],
                  penalty=pl["penalty"], refund_total=pl["refund"], reason=reason, status=status,
                  after_payment=bool(pl["funded"]))
    if pl["strike"]:       # solo con el pedido pagado completo: antes del pago nadie se movió
        reputation_service.add_strike(
            conn, provider_id, f"Cancelaste el pedido #{order['id']} con el pedido ya pagado", now)
    return row


def mark_refund_done(conn, order, member_id: int) -> None:
    m = conn.execute(
        "SELECT * FROM order_members WHERE id = %s AND order_id = %s FOR UPDATE", (member_id, order["id"])
    ).fetchone()
    if not m:
        raise ApiError(404, "member_not_found", "El miembro no pertenece a la orden")
    if m["refund_status"] is None:
        raise ApiError(409, "no_refund_due", "Este hogar no tiene un reembolso pendiente")
    if m["refund_status"] != "hecho":
        conn.execute("UPDATE order_members SET refund_status = 'hecho' WHERE id = %s", (member_id,))


# ---------------------------------------------------------------- bloqueo y resumen
def _counted_rows(conn, household_id: int, now: float) -> list:
    """Cancelaciones del cliente que cuentan para el bloqueo: solo con el pedido ya pagado completo
    (fase 'firmado' o 'en_camino' y after_payment). Antes del pago y las gratis por retraso no cuentan."""
    return conn.execute(
        """SELECT created_at FROM cancellations
            WHERE by_party = 'client' AND household_id = %s AND phase IN ('firmado', 'en_camino')
              AND after_payment
              AND created_at > to_timestamp(%s) ORDER BY created_at DESC""",
        (household_id, now - BLOCK_WINDOW_DAYS * 86400),
    ).fetchall()


def counted_cancellations(conn, household_id: int, now: float) -> int:
    return len(_counted_rows(conn, household_id, now))


def client_block(conn, household_id: int, now: float):
    """Fecha hasta la que el cliente no puede crear pedidos (o None).

    2 cancelaciones con contrato firmado en 30 días -> bloqueo de 7 días desde la última."""
    rows = _counted_rows(conn, household_id, now)
    if len(rows) < BLOCK_CANCELS:
        return None
    until = rows[0]["created_at"] + timedelta(days=BLOCK_DAYS)
    return until if until.timestamp() > now else None


def require_not_blocked(conn, household_id: int) -> None:
    until = client_block(conn, household_id, fleet.now())
    if until is not None:
        raise ApiError(403, "client_blocked",
                       "Cancelaste dos pedidos ya pagados en 30 días: no puedes crear pedidos "
                       f"hasta el {until.astimezone(fleet.MX_TZ):%d/%m/%Y %H:%M}.",
                       {"details": {"blocked_until": until.isoformat()}})


def penalties_summary(conn, household: dict, provider, now: float, side=None) -> dict:
    """Bloque `penalties` de GET /api/me (del lado activo)."""
    if side is None:
        side = "proveedor" if household["role"] == "proveedor" else "cliente"
    if side == "proveedor" and provider is not None:
        from services import settlement_service   # import perezoso: evita un ciclo con fleet_service
        return {**settlement_service.summary(conn, provider["id"], now), "blocked_until": None}
    row = conn.execute(
        """SELECT COUNT(*) AS n, COALESCE(SUM(penalty), 0) AS s FROM cancellations
            WHERE by_party = 'client' AND household_id = %s AND penalty > 0
              AND penalty_status = 'pendiente'""",
        (household["id"],),
    ).fetchone()
    blocked = client_block(conn, household["id"], now)
    return {"pending_count": row["n"], "pending_total": num(money(row["s"])),
            "blocked_until": blocked.isoformat() if blocked else None,
            "overdue_count": 0, "overdue_total": 0, "suspended": False, "next_due_at": None}


def provider_penalties(conn, provider_id: int, start, end) -> Decimal:
    """Amonestaciones pendientes de la pipa dentro del periodo [start, end] (las del periodo en curso;
    las de semanas cerradas ya viven en su liquidación)."""
    row = conn.execute(
        """SELECT COALESCE(SUM(penalty), 0) AS s FROM cancellations
            WHERE by_party = 'provider' AND provider_id = %s AND penalty_status = 'pendiente'
              AND created_at >= %s AND created_at <= %s""",
        (provider_id, start, end),
    ).fetchone()
    return money(row["s"])
