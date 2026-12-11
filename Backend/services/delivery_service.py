"""Liquidación de una orden: cuánto se pagó, liberó, retuvo o reembolsó por hogar."""

from decimal import Decimal

from core.utils import money, num
from repositories.orders_repo import get_order


def build_settlement(conn, order_id):
    order = get_order(conn, order_id)
    rows = conn.execute(
        """SELECT m.*, h.name AS household_name
             FROM order_members m JOIN households h ON h.id = m.household_id
            WHERE m.order_id = %s ORDER BY m.id""",
        (order_id,),
    ).fetchall()
    zero = Decimal("0")
    tot = {k: zero for k in ("paid", "released", "retained", "refunded", "pending")}
    households = []
    for m in rows:
        paid = zero
        if m["payment_status"] in ("confirmed", "refunded"):
            paid = money(m["paid_amount"] if m["paid_amount"] is not None else (m["share"] or 0))
        released = retained = refunded = pending = zero
        if order["status"] == "cancelled" or m["payment_status"] == "refunded":
            # Con amonestación (API_V3.md §2.1) se reembolsa lo registrado en refund_due.
            refunded = money(m["refund_due"]) if m["refund_due"] is not None else paid
        elif m["delivery_status"] == "confirmed":
            released = paid
        elif m["delivery_status"] == "disputed":
            retained = paid
        else:
            pending = paid
        for k, v in (("paid", paid), ("released", released), ("retained", retained),
                     ("refunded", refunded), ("pending", pending)):
            tot[k] += v
        households.append({
            "member_id": m["id"],
            "household_id": m["household_id"],
            "name": m["household_name"],
            "liters": m["liters"],
            "delivered_liters": m["delivered_liters"],
            "confirmed_liters": m["confirmed_liters"],
            "delivery_status": m["delivery_status"],
            "payment_status": m["payment_status"],
            "tx_hash": m["tx_hash"],
            "paid": num(paid),
            "released": num(released),
            "retained": num(retained),
            "refunded": num(refunded),
            "pending": num(pending),
            "note": m["note"],
            "evidence_url": m["evidence_url"],
        })
    provider = None
    if order["provider_id"] is not None:
        p = conn.execute(
            "SELECT id, name, wallet_address FROM providers WHERE id = %s", (order["provider_id"],)
        ).fetchone()
        if p:
            provider = {
                "id": p["id"], "name": p["name"], "wallet_address": p["wallet_address"],
                "released": num(tot["released"]), "retained": num(tot["retained"]),
                "pending": num(tot["pending"]),
            }
    return {
        "order_id": order["id"],
        "status": order["status"],
        "total": num(order["total_price"]),
        "households": households,
        "provider": provider,
        "totals": {k: num(v) for k, v in tot.items()},
    }
