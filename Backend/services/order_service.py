"""Reglas de negocio de órdenes: recalcular litros, invalidar ofertas, miembros."""

from core.errors import ApiError
from services import contract_service, funding_service
from services.fleet_service import is_simulated, maybe_dispatch, requote_direct

# Pipa de demo (sembrada): "contesta" el pedido unos segundos después de recibirlo, igual que las
# pipas con cuenta real en demo (bid_service.DEMO_AUTO_ANSWER_S). Las pruebas lo ponen en 0.
SIM_ANSWER_DELAY_S = 20
REJECTED_REASON = "provider_rejected"
REJECTED_RETRIED = "provider_rejected_retried"     # ya se usó "Buscar otra pipa" con este pedido


def recalc_liters(conn, order_id: int) -> int:
    row = conn.execute(
        """UPDATE orders SET liters_total = (SELECT COALESCE(SUM(liters), 0)
                                               FROM order_members WHERE order_id = %s),
                             updated_at = now()
            WHERE id = %s RETURNING liters_total""",
        (order_id, order_id),
    ).fetchone()
    return row["liters_total"]


def reset_to_draft(conn, order: dict) -> None:
    """Cualquier cambio sobre una oferta vigente la invalida y exige reaceptar."""
    if order.get("mode") == "bid" and order["status"] in ("draft", "offered", "no_offer"):
        # Oferta propia: se escala el presupuesto / el total en proporción a los litros.
        from services.bid_service import liters_changed
        liters_changed(conn, order)
        return
    if order["status"] not in ("offered", "no_offer"):
        return
    if order["status"] == "offered" and order.get("mode") == "direct":
        # Pedido directo: se conserva la pipa elegida y se recotiza con los nuevos litros.
        requote_direct(conn, order)
        return
    bump = 1 if order["status"] == "offered" else 0
    conn.execute(
        """UPDATE orders SET status = 'draft', provider_id = NULL, total_price = NULL,
                             provider_accepted_version = NULL, version = version + %s,
                             updated_at = now()
            WHERE id = %s""",
        (bump, order["id"]),
    )
    conn.execute(
        "UPDATE order_members SET share = NULL, accepted_version = NULL WHERE order_id = %s",
        (order["id"],),
    )


def upsert_member(conn, order_id: int, household_id: int, liters: int):
    conn.execute(
        """INSERT INTO order_members (order_id, household_id, liters) VALUES (%s, %s, %s)
           ON CONFLICT (order_id, household_id) DO UPDATE SET liters = EXCLUDED.liters""",
        (order_id, household_id, liters),
    )


def fund_if_complete(conn, order_id: int) -> bool:
    """Si todos los miembros ya pagaron la orden pasa a 'funded' y se despacha la pipa."""
    pending = conn.execute(
        "SELECT 1 FROM order_members WHERE order_id = %s AND payment_status <> 'confirmed'", (order_id,)
    ).fetchone()
    if pending:
        return False
    funding_service.mark_funded(conn, order_id)
    maybe_dispatch(conn, order_id)
    return True


def is_rejected(order) -> bool:
    return order["status"] == "cancelled" and str(order.get("cancel_reason") or "").startswith(REJECTED_REASON)


def awaiting_provider(conn, order) -> bool:
    """¿El pedido ya se envió pero la pipa todavía no lo acepta? Mientras sea True el cliente no puede
    firmar ni pagar. Pipa real: espera su aceptación. Pipa de demo: contesta tras SIM_ANSWER_DELAY_S
    (se cuenta desde la última ronda registrada del pedido: creación, recotización o elección)."""
    if order["status"] != "offered" or order["provider_id"] is None:
        return False
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
    if p is None:
        return False
    if not is_simulated(p):
        return order["provider_accepted_version"] != order["version"]
    if SIM_ANSWER_DELAY_S <= 0:
        return False
    row = conn.execute(
        """SELECT (now() - MAX(created_at)) < make_interval(secs => %s) AS waiting
             FROM negotiation_log WHERE order_id = %s""",
        (SIM_ANSWER_DELAY_S, order["id"]),
    ).fetchone()
    return bool(row and row["waiting"])


def provider_response(conn, order) -> str | None:
    """'pending' | 'accepted' | 'rejected' | None (todavía no hay pipa a quien preguntarle)."""
    if is_rejected(order):
        return "rejected"
    if order["provider_id"] is None or order["status"] in ("draft", "no_offer"):
        return None
    if order["status"] == "cancelled":
        return None
    return "pending" if awaiting_provider(conn, order) else "accepted"


def require_provider_accepted(conn, order) -> None:
    """409 si la pipa aún no acepta: el cliente solo firma y paga cuando la pipa ya dijo que sí."""
    if awaiting_provider(conn, order):
        raise ApiError(409, "provider_not_accepted",
                       "La pipa todavía no acepta tu pedido. Te avisamos en cuanto responda.")


def maybe_mark_accepted(conn, order: dict) -> None:
    o = conn.execute("SELECT * FROM orders WHERE id = %s", (order["id"],)).fetchone()
    if o["status"] != "offered" or o["provider_accepted_version"] != o["version"]:
        return
    if awaiting_provider(conn, o):
        return
    members = conn.execute(
        "SELECT accepted_version FROM order_members WHERE order_id = %s", (o["id"],)
    ).fetchall()
    if members and all(m["accepted_version"] == o["version"] for m in members):
        conn.execute("UPDATE orders SET status = 'accepted', updated_at = now() WHERE id = %s", (o["id"],))
        # Nace el contrato: foto inmutable del pedido (API_V3.md §2).
        contract_service.sign(conn, o["id"])
        # Ya se puede pagar: empieza a correr el plazo para juntar el pago.
        funding_service.start_deadline(conn, o["id"])
