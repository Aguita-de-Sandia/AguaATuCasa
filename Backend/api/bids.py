"""Oferta propia del cliente (estilo DiDi): crear la orden, ver las pujas y elegir una."""

from decimal import Decimal, InvalidOperation

from flask import Blueprint, g, jsonify

from api.fleet import _body, _coord, _liters
from core.auth import require_client, require_user
from core.db import get_conn
from core.errors import ApiError
from core.utils import money
from repositories.orders_repo import get_my_member, get_order, lock_order
from services import bid_service, contract_service, funding_service, retry_service
from services.fleet_service import parse_scheduled, parse_water_filter
from services import fleet_logic as fleet
from services.order_view import serialize_order

bp = Blueprint("bids", __name__)


def _offer_total(v) -> Decimal:
    try:
        if isinstance(v, bool) or v in (None, ""):
            raise ValueError
        d = money(Decimal(str(v).replace(",", "").replace("$", "").strip()))
        if not d.is_finite() or d <= 0 or d > 10_000_000:
            raise ValueError
    except (InvalidOperation, ValueError):
        raise ApiError(400, "invalid_offer_total", "offer_total debe ser un número positivo")
    return d


@bp.post("/api/orders/bid")
@require_client
def create_bid():
    body = _body()
    liters = _liters(body.get("liters"))
    lat = _coord(body.get("lat"), "lat", -90, 90)
    lng = _coord(body.get("lng"), "lng", -180, 180)
    offer = _offer_total(body.get("offer_total"))
    water = parse_water_filter(body.get("water_type"))
    address = body.get("address")
    address = address.strip()[:200] if isinstance(address, str) and address.strip() else None
    funding_hours = funding_service.parse_hours(body.get("funding_hours"))
    provider_id = body.get("provider_id")
    if provider_id in ("", None):
        provider_id = None
    elif isinstance(provider_id, bool) or not isinstance(provider_id, int) or provider_id <= 0:
        raise ApiError(400, "invalid_provider_id", "provider_id debe ser un entero positivo")
    t = fleet.now()
    sched_ts = parse_scheduled(body.get("scheduled_at"), t)   # None = lo antes posible; 400 si pasó o < 1 h
    with get_conn() as conn:
        contract_service.require_not_blocked(conn, g.household["id"])
        order_id = bid_service.create_bid_order(conn, g.household["id"], liters, lat, lng, address,
                                                offer, sched_ts, t, water, funding_hours,
                                                provider_id)
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out), 201


@bp.get("/api/orders/<int:order_id>/bids")
@require_user
def get_bids(order_id):
    t = fleet.now()
    with get_conn() as conn:
        order = get_order(conn, order_id)
        get_my_member(conn, order_id, g.household["id"])
        if order["mode"] != "bid":
            raise ApiError(409, "not_a_bid_order", "Esta orden no es de oferta propia")
        out = bid_service.list_bids(conn, order, t)
    return jsonify(out)


@bp.post("/api/orders/<int:order_id>/offer")
@require_client
def raise_offer(order_id):
    offer = _offer_total(_body().get("offer_total"))
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["organizer_id"] != g.household["id"]:
            raise ApiError(403, "not_organizer", "Solo el organizador puede cambiar la oferta")
        bid_service.raise_offer(conn, order, offer, fleet.now())
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


@bp.post("/api/orders/<int:order_id>/bids/<int:bid_id>/choose")
@require_client
def choose_bid(order_id, bid_id):
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["organizer_id"] != g.household["id"]:
            raise ApiError(403, "not_organizer", "Solo el organizador puede hacer esto")
        bid_service.choose(conn, order, bid_id)
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


@bp.post("/api/orders/<int:order_id>/bids/<int:bid_id>/reject")
@require_client
def reject_bid(order_id, bid_id):
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["organizer_id"] != g.household["id"]:
            raise ApiError(403, "not_organizer", "Solo el organizador puede hacer esto")
        bid_service.reject_bid(conn, order, bid_id)
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


@bp.post("/api/orders/<int:order_id>/open-to-all")
@require_client
def open_to_all(order_id):
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["organizer_id"] != g.household["id"]:
            raise ApiError(403, "not_organizer", "Solo el organizador puede hacer esto")
        bid_service.open_to_all(conn, order, fleet.now())
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


@bp.post("/api/orders/<int:order_id>/search-another")
@require_client
def search_another(order_id):
    """«Buscar otra pipa»: clona la solicitud (misma ubicación, litros, agua, horario y precio) y la abre a
    las demás pipas. Solo si la pipa rechazó el pedido o aún no responde. Responde la solicitud nueva."""
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["organizer_id"] != g.household["id"]:
            raise ApiError(403, "not_organizer", "Solo el organizador puede hacer esto")
        contract_service.require_not_blocked(conn, g.household["id"])
        new_id = retry_service.search_another(conn, order, g.household["id"], fleet.now())
        out = serialize_order(conn, new_id, g.household["id"])
    return jsonify(out), 201
