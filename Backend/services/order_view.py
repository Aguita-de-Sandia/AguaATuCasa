"""Vista de una orden: contrato de GET /api/orders/<id>.

Todos los endpoints que devuelven una orden usan serialize_order() para que el
front reciba siempre la misma forma.
"""

from decimal import Decimal

from core.errors import ApiError
from core.utils import num
from services import contract_service, funding_service, order_service
from services import fleet_logic as fleet
from services import tax_service, weather_service
from services.fleet_service import provider_brief


def public_name(name, is_organizer: bool) -> str:
    """Nombre visible para los vecinos; jamás un correo (ni parte de uno)."""
    n = (name or "").strip()
    if not n or "@" in n:
        return "Vecino organizador" if is_organizer else "Vecino"
    return n


def serialize_order(conn, order_id: int, household_id: int | None = None) -> dict:
    """Estado completo de la orden según el contrato de API."""
    o = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()
    if not o:
        raise ApiError(404, "order_not_found", "No existe la orden")
    now = fleet.now()
    if funding_service.expire_if_due(conn, order_id, now):   # plazo vencido: se cancela al mirarla
        o = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()

    response = order_service.provider_response(conn, o)
    offer = None
    if o["provider_id"] is not None:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (o["provider_id"],)).fetchone()
        taxes = weather_label = None
        if o["total_price"] is not None:
            water = tax_service.estimate_water(o["total_price"], o["liters_total"], p["price_per_1000"])
            taxes = tax_service.taxes_breakdown(o["total_price"], water)
            lat, lng = o["lat"], o["lng"]
            if lat is None or lng is None:
                lat, lng = fleet.zone_center(o["zone"])
            w = weather_service.for_provider(weather_service.get_weather(lat, lng), p)
            weather_label = w["label"] if w["source"] != "none" or not p["weather_auto"] else None
        offer = {
            "provider": {**provider_brief(p), "wallet_address": p["wallet_address"]},
            "total": num(o["total_price"]),
            # Cargo fijo de traslado de la pipa (incluido en total): no se oculta.
            "fixed_fee": num(p["fixed_fee"]),
            # Aceptación efectiva: mientras la pipa (o la pipa demo) no responde, va en null.
            "provider_accepted_version": None if response == "pending" else o["provider_accepted_version"],
            "taxes": taxes,
            "weather_label": weather_label,
        }

    rows = conn.execute(
        """SELECT m.*, h.name AS household_name
             FROM order_members m JOIN households h ON h.id = m.household_id
            WHERE m.order_id = %s ORDER BY m.id""",
        (order_id,),
    ).fetchall()
    members = []
    confirmed = Decimal("0")
    for m in rows:
        if m["payment_status"] == "confirmed":
            confirmed += Decimal(str(m["paid_amount"] if m["paid_amount"] is not None else m["share"] or 0))
        members.append(
            {
                "id": m["id"],
                "household_id": m["household_id"],
                "name": public_name(m["household_name"], m["household_id"] == o["organizer_id"]),
                "liters": m["liters"],
                "share": num(m["share"]),
                "accepted_version": m["accepted_version"],
                "payment_status": m["payment_status"],
                "payment_mode": m["payment_mode"],
                "tx_hash": m["tx_hash"],
                "delivery_status": m["delivery_status"],
                "delivered_liters": m["delivered_liters"],
                "confirmed_liters": m["confirmed_liters"],
                "evidence_url": m["evidence_url"],
                "note": m["note"],
                "refund_due": num(m["refund_due"]),
                "refund_status": m["refund_status"],
                "is_me": household_id is not None and m["household_id"] == household_id,
                "is_organizer": m["household_id"] == o["organizer_id"],
            }
        )

    my_rating = None
    if household_id is not None:
        r = conn.execute(
            "SELECT stars FROM ratings WHERE order_id = %s AND household_id = %s",
            (order_id, household_id),
        ).fetchone()
        my_rating = r["stars"] if r else None
    is_member = household_id is not None and any(m["is_me"] for m in members)
    can_rate = bool(
        is_member and my_rating is None and o["provider_id"] is not None
        and o["status"] in ("delivered", "settled")
    )

    my_report = None
    if household_id is not None:
        rep = conn.execute(
            "SELECT folio, category, status FROM reports WHERE order_id = %s AND household_id = %s",
            (order_id, household_id),
        ).fetchone()
        my_report = dict(rep) if rep else None
    my_member = next((m for m in members if m["is_me"]), None)
    can_report = bool(
        my_member and my_member["payment_status"] == "confirmed"
        and o["provider_id"] is not None and my_report is None
    )
    bids_open = conn.execute(
        "SELECT COUNT(*) AS n FROM bids WHERE order_id = %s AND status = 'open'", (order_id,)
    ).fetchone()["n"]

    log = conn.execute(
        """SELECT l.round, l.offer, l.message, p.name AS provider, p.id AS provider_id
             FROM negotiation_log l JOIN providers p ON p.id = l.provider_id
            WHERE l.order_id = %s ORDER BY l.provider_id, l.round""",
        (order_id,),
    ).fetchall()

    return {
        "id": o["id"],
        "status": o["status"],
        "version": o["version"],
        "invite_code": o["invite_code"],
        "raw_text": o["raw_text"],
        "liters_total": o["liters_total"],
        "zone": o["zone"],
        "time_window": o["time_window"],
        "max_budget": num(o["max_budget"]),
        "organizer_id": o["organizer_id"],
        "offer": offer,
        "members": members,
        "funding": {"confirmed": num(confirmed), "total": num(o["total_price"]) if o["total_price"] is not None else None},
        "negotiation_log": [
            {
                "round": r["round"],
                "provider": r["provider"],
                "provider_id": r["provider_id"],
                "offer": num(r["offer"]),
                "message": r["message"],
            }
            for r in log
        ],
        "created_at": o["created_at"].isoformat() if o["created_at"] else None,
        "updated_at": o["updated_at"].isoformat() if o["updated_at"] else None,
        "lat": o["lat"],
        "lng": o["lng"],
        "address": o["address"],
        **funding_service.fields(conn, o, now),
        "contract_status": contract_service.contract_status(conn, o, household_id),
        "mode": o["mode"] or "negotiated",
        "water_type": o["water_type"],
        "total_adjustment": contract_service.json_value(o.get("total_adjustment")),
        "my_rating": my_rating,
        "can_rate": can_rate,
        "bids_open": bids_open,
        "target_provider_id": o.get("target_provider_id"),
        "my_report": my_report,
        "can_report": can_report,
        # 'pending' (esperando a la pipa) | 'accepted' | 'rejected' | None (aún sin pipa).
        "provider_response": response,
        "provider_name": offer["provider"]["name"] if offer else None,
        "can_search_another": bool(response == "rejected" and o["cancel_reason"] == order_service.REJECTED_REASON),
        "contract_signed": o["contract_signed_at"] is not None,
        "contract_folio": (contract_service.json_value(o["contract"]) or {}).get("folio"),
        "cancellation": contract_service.order_cancellation(conn, order_id) if o["status"] == "cancelled" else None,
    }
