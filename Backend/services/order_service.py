"""Reglas de negocio de órdenes: recalcular litros, invalidar ofertas, miembros."""

from services import contract_service, funding_service
from services.fleet_service import maybe_dispatch, requote_direct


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


def maybe_mark_accepted(conn, order: dict) -> None:
    o = conn.execute("SELECT * FROM orders WHERE id = %s", (order["id"],)).fetchone()
    if o["status"] != "offered" or o["provider_accepted_version"] != o["version"]:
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
