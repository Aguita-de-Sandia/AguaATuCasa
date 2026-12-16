"""Solicitudes abiertas cerca de la pipa (lado del pipero).

Un pedido queda "abierto" cuando ninguna pipa lo ha tomado: el agente no encontró
oferta dentro del presupuesto (no_offer) o quedó en borrador con todos sus datos.
Las pipas con cuenta real los ven en su mapa y pueden mandar una oferta.

GET  /api/provider/requests                 -> solicitudes abiertas, más cercanas primero
POST /api/provider/requests/<id>/offer      -> {"total"?: number} ofrece el servicio

Los clientes demo (clerk_user_id "demo_*") aceptan y pagan solos si la oferta cabe en
su presupuesto, para que el flujo de la pipa se pueda probar completo.
"""

import secrets
from decimal import Decimal, InvalidOperation

from flask import Blueprint, g, jsonify, request

from core.auth import require_onboarded_provider, require_provider
from core.db import get_conn
from core.errors import ApiError
from core.utils import money, num, split
from repositories.orders_repo import lock_order, touch
from services import bid_service, contract_service, funding_service, settlement_service
from services import fleet_logic as fleet
from services.fleet_service import (require_free, active_trips, capacity_error, maybe_dispatch, provider_view,
                                    quote_for, require_water_match)
from services.order_view import public_name, serialize_order

bp = Blueprint("requests", __name__)

MAX_KM = 25.0
OPEN_SQL = """
    SELECT o.*, h.name AS organizer_name, h.clerk_user_id AS organizer_cid,
           (SELECT COUNT(*) FROM order_members m WHERE m.order_id = o.id) AS households
      FROM orders o JOIN households h ON h.id = o.organizer_id
     WHERE (o.status = 'no_offer'
            OR (o.status = 'draft' AND o.liters_total > 0 AND o.max_budget IS NOT NULL))
"""


def _where(o):
    if o["lat"] is not None and o["lng"] is not None:
        return o["lat"], o["lng"]
    return fleet.zone_center(o["zone"])


def _item(conn, o, p, view):
    lat, lng = _where(o)
    q = quote_for(p, view, o["liters_total"], lat, lng)
    budget = num(o["max_budget"])
    waiting_s = max(0, int(fleet.now() - o["updated_at"].timestamp()))
    return {
        "id": o["id"], "zone": o["zone"], "address": o["address"], "lat": lat, "lng": lng,
        "liters": o["liters_total"], "households": o["households"],
        "organizer_name": public_name(o["organizer_name"], True), "time_window": o["time_window"],
        "max_budget": budget, "status": o["status"], "waiting_s": waiting_s,
        "distance_km": q["distance_km"], "eta_min": q["eta_min"],
        "my_quote": q["total"], "breakdown": q["breakdown"],
        "fits_budget": budget is None or q["total"] <= budget,
        "fits_capacity": o["liters_total"] <= p["capacity_l"],
        "mode": o["mode"] or "negotiated",
        "water_type": o["water_type"],
        "delivery_mode": o["delivery_mode"] or "asap",
        "scheduled_at": o["scheduled_at"].isoformat() if o["scheduled_at"] else None,
        "funding_hours": o["funding_hours"] or funding_service.default_hours(conn, o["id"]),
        "funding_deadline": o["funding_deadline"].isoformat() if o["funding_deadline"] else None,
        "targeted": o.get("target_provider_id") is not None,
        "client_offer": budget if o["mode"] == "bid" else None,
        "my_bid": bid_service.my_bid(conn, o["id"], p["id"]) if o["mode"] == "bid" else None,
    }


@bp.get("/api/provider/requests")
@require_onboarded_provider
def open_requests():
    t = fleet.now()
    with get_conn() as conn:
        funding_service.sweep(conn, t)
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        view = provider_view(p, active_trips(conn).get(p["id"]), t)
        susp = settlement_service.suspension(conn, p["id"], t)
        if susp:   # suspendida por adeudo: no ve solicitudes nuevas hasta ponerse al corriente
            return jsonify({"server_time": t, "me": {"lat": view["lat"], "lng": view["lng"]},
                            "requests": [], "suspended": True, "suspension": susp})
        # Perfil doble: la pipa no ve los pedidos de su propio hogar (no se atiende a sí misma).
        rows = conn.execute(
            OPEN_SQL + """ AND NOT EXISTS (SELECT 1 FROM order_members m
                                            WHERE m.order_id = o.id AND m.household_id = %s)
                           AND (o.target_provider_id IS NULL OR o.target_provider_id = %s)
                           ORDER BY o.updated_at DESC LIMIT 50""",
            (g.household["id"], g.provider["id"]),
        ).fetchall()
        items = [_item(conn, o, p, view) for o in rows if fleet.water_ok(o["water_type"], p)]
    items = [i for i in items if i["distance_km"] <= MAX_KM]
    items.sort(key=lambda i: i["distance_km"])
    return jsonify({"server_time": t, "me": {"lat": view["lat"], "lng": view["lng"]},
                    "requests": items, "suspended": False, "suspension": None})


@bp.post("/api/provider/requests/<int:order_id>/offer")
@require_onboarded_provider
def offer(order_id):
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    t = fleet.now()
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if not (order["status"] == "no_offer"
                or (order["status"] == "draft" and order["liters_total"] > 0
                    and order["max_budget"] is not None)):
            raise ApiError(409, "request_taken", "Esta solicitud ya la tomó otra pipa o se canceló")
        if conn.execute("SELECT 1 FROM order_members WHERE order_id = %s AND household_id = %s",
                        (order_id, g.household["id"])).fetchone():
            raise ApiError(403, "own_order", "No puedes ofertar en un pedido de tu propio hogar")
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        settlement_service.require_not_suspended(conn, p["id"], t)
        if order["mode"] == "bid":
            # Oferta propia: la pipa puja (accept / counter) y el cliente elige; no toma la orden.
            total = None
            if body.get("total") not in (None, ""):
                try:
                    total = money(Decimal(str(body["total"]).replace(",", "").replace("$", "")))
                except (InvalidOperation, ValueError):
                    raise ApiError(400, "invalid_total", "total debe ser un número")
                if total <= 0:
                    raise ApiError(400, "invalid_total", "total debe ser positivo")
            if order["liters_total"] <= 0 or order["max_budget"] is None:
                raise ApiError(409, "request_taken", "Esta solicitud ya la tomó otra pipa o se canceló")
            bid = bid_service.place_provider_bid(conn, order, p, total, t)
            return jsonify({"ok": True, "bid": bid})
        require_water_match(order["water_type"], p)
        if order["liters_total"] > p["capacity_l"]:
            raise capacity_error(p, order["liters_total"])
        view = provider_view(p, active_trips(conn).get(p["id"]), t)
        lat, lng = _where(order)
        q = quote_for(p, view, order["liters_total"], lat, lng)
        total = q["_total"]
        if body.get("total") not in (None, ""):
            try:
                total = money(Decimal(str(body["total"]).replace(",", "").replace("$", "")))
            except (InvalidOperation, ValueError):
                raise ApiError(400, "invalid_total", "total debe ser un número")
            if total <= 0:
                raise ApiError(400, "invalid_total", "total debe ser positivo")
        total = money(total)

        org = conn.execute(
            "SELECT name, clerk_user_id FROM households WHERE id = %s", (order["organizer_id"],)
        ).fetchone()
        demo_client = str(org["clerk_user_id"] or "").startswith("demo_")
        if demo_client and order["max_budget"] is not None and total > order["max_budget"]:
            raise ApiError(
                409, "over_budget",
                f"{org['name']} solo puede pagar hasta ${order['max_budget']:,.2f}. Baja tu oferta.",
                {"max_budget": num(order["max_budget"])},
            )

        # La oferta del pipero lo compromete: no puede traslaparse con otra entrega comprometida.
        require_free(conn, p["id"], order["scheduled_at"].timestamp() if order["scheduled_at"] else t, t, order_id)
        ver = order["version"] + 1
        conn.execute(
            """UPDATE orders SET status = 'offered', provider_id = %s, total_price = %s,
                                 version = %s, provider_accepted_version = %s,
                                 lat = COALESCE(lat, %s), lng = COALESCE(lng, %s), updated_at = now()
                WHERE id = %s""",
            (p["id"], total, ver, ver, lat, lng, order_id),
        )
        members = conn.execute(
            "SELECT id, liters FROM order_members WHERE order_id = %s ORDER BY id", (order_id,)
        ).fetchall()
        conn.execute("UPDATE order_members SET accepted_version = NULL WHERE order_id = %s", (order_id,))
        for mid, share in split(total, members).items():
            conn.execute("UPDATE order_members SET share = %s WHERE id = %s", (share, mid))
        nxt = conn.execute(
            "SELECT COALESCE(MAX(round), 0) + 1 AS n FROM negotiation_log WHERE order_id = %s", (order_id,)
        ).fetchone()["n"]
        conn.execute(
            """INSERT INTO negotiation_log (order_id, provider_id, round, offer, message)
               VALUES (%s, %s, %s, %s, %s)""",
            (order_id, p["id"], nxt, total, f"{p['name']} vio tu solicitud y ofreció ${total:,.2f}"),
        )

        if demo_client:
            # Cliente demo: acepta y paga (simulado) en cuanto la oferta cabe en su presupuesto.
            conn.execute(
                """UPDATE order_members SET accepted_version = %s, payment_status = 'confirmed',
                          payment_mode = 'simulated', paid_amount = share, paid_at = now(),
                          tx_hash = 'SIM-' || %s, idem_key = 'demo-' || id || '-' || %s
                    WHERE order_id = %s""",
                (ver, secrets.token_hex(6), secrets.token_hex(4), order_id),
            )
            funding_service.mark_funded(conn, order_id, t)
            contract_service.sign(conn, order_id)   # el cliente demo firma al aceptar y pagar
            maybe_dispatch(conn, order_id, t)
        touch(conn, order_id)
        out = serialize_order(conn, order_id, None)
    return jsonify(out)
