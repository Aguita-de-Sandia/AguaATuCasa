"""Aceptar versión, pago simulado (demo), cancelar y vista del proveedor.

El cobro real es CoDi: ver api/codi.py y api/webhooks.py.
"""

import psycopg
from flask import Blueprint, g, jsonify, request

from core import config
from core.auth import require_provider, require_user
from core.db import get_conn
from core.errors import ApiError
from repositories.orders_repo import get_my_member, lock_order, touch
from services import payment_service
from services.order_service import maybe_mark_accepted
from services.order_view import serialize_order

bp = Blueprint("payments", __name__)


def _body() -> dict:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _version(body: dict) -> int:
    try:
        return int(body.get("version"))
    except (TypeError, ValueError):
        raise ApiError(400, "version_required", "Falta version (entero)")


def _check_version(order: dict, version: int):
    if version != order["version"]:
        raise ApiError(
            409, "version_conflict", "La orden cambió; revisa la nueva versión",
            {"current_version": order["version"]},
        )


# ------------------------------------------------------------ comprador
@bp.post("/api/orders/<int:order_id>/accept")
@require_user
def accept(order_id):
    version = _version(_body())
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        me = get_my_member(conn, order_id, g.household["id"])
        if order["status"] not in ("offered", "accepted"):
            raise ApiError(409, "order_not_offered", "La orden no está en una oferta aceptable")
        _check_version(order, version)
        conn.execute("UPDATE order_members SET accepted_version = %s WHERE id = %s", (version, me["id"]))
        touch(conn, order_id)
        maybe_mark_accepted(conn, order)
        return jsonify(serialize_order(conn, order_id, g.household["id"]))


# ------------------------------------------------------------ proveedor
@bp.get("/api/provider/orders")
@require_provider
def provider_orders():
    status = request.args.get("status")
    with get_conn() as conn:
        if status:
            rows = conn.execute(
                "SELECT id FROM orders WHERE provider_id = %s AND status = %s ORDER BY created_at DESC, id DESC",
                (g.provider["id"], status),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id FROM orders WHERE provider_id = %s ORDER BY created_at DESC, id DESC",
                (g.provider["id"],),
            ).fetchall()
        return jsonify([serialize_order(conn, r["id"], None) for r in rows])


@bp.get("/api/provider/orders/<int:order_id>")
@require_provider
def provider_order(order_id):
    with get_conn() as conn:
        o = conn.execute("SELECT provider_id FROM orders WHERE id = %s", (order_id,)).fetchone()
        if not o or o["provider_id"] != g.provider["id"]:
            raise ApiError(404, "order_not_found", "No existe la orden")
        return jsonify(serialize_order(conn, order_id, None))


def _my_provider_order(conn, order_id: int) -> dict:
    order = lock_order(conn, order_id)
    if order["provider_id"] != g.provider["id"]:
        raise ApiError(404, "order_not_found", "No existe la orden")
    return order


@bp.post("/api/provider/orders/<int:order_id>/accept")
@require_provider
def provider_accept(order_id):
    version = _version(_body())
    with get_conn() as conn:
        order = _my_provider_order(conn, order_id)
        # Idempotente: si ya firmó esta versión (p. ej. pipa simulada), no es error.
        if order["provider_accepted_version"] == version and order["version"] == version:
            return jsonify(serialize_order(conn, order_id, None))
        if order["status"] != "offered":
            raise ApiError(409, "order_not_offered", "La orden no está ofrecida")
        _check_version(order, version)
        conn.execute("UPDATE orders SET provider_accepted_version = %s WHERE id = %s", (version, order_id))
        touch(conn, order_id)
        maybe_mark_accepted(conn, order)
        return jsonify(serialize_order(conn, order_id, None))


@bp.post("/api/provider/orders/<int:order_id>/reject")
@require_provider
def provider_reject(order_id):
    reason = str(_body().get("reason") or "").strip() or "sin motivo"
    with get_conn() as conn:
        order = _my_provider_order(conn, order_id)
        if order["status"] != "offered":
            raise ApiError(409, "order_not_offered", "La orden no está ofrecida")
        nxt = conn.execute(
            "SELECT COALESCE(MAX(round), 0) + 1 AS n FROM negotiation_log WHERE order_id = %s", (order_id,)
        ).fetchone()["n"]
        conn.execute(
            """INSERT INTO negotiation_log (order_id, provider_id, round, offer, message)
               VALUES (%s, %s, %s, %s, %s)""",
            (order_id, g.provider["id"], nxt, order["total_price"] or 0, f"Proveedor rechazó: {reason}"),
        )
        conn.execute(
            """UPDATE orders SET status = 'no_offer', provider_id = NULL, total_price = NULL,
                      provider_accepted_version = NULL, updated_at = now() WHERE id = %s""",
            (order_id,),
        )
        conn.execute(
            "UPDATE order_members SET share = NULL, accepted_version = NULL WHERE order_id = %s", (order_id,)
        )
        return jsonify(serialize_order(conn, order_id, None))


# ------------------------------------------------------------ pago simulado
@bp.post("/api/orders/<int:order_id>/pay")
@require_user
def pay(order_id):
    """Pago simulado (demo). Solo existe con ALLOW_SIMULATED_PAYMENTS=1; el cobro real es CoDi."""
    if not config.allow_simulated_payments():
        raise ApiError(403, "simulated_payments_disabled",
                       "El pago simulado está desactivado; usa POST /api/orders/<id>/codi/charge")
    body = _body()
    key = str(body.get("idempotency_key") or request.headers.get("Idempotency-Key") or "").strip()
    if not key:
        raise ApiError(400, "idempotency_key_required", "Falta idempotency_key")
    try:
        out, code = payment_service.simulated_pay(order_id, g.household["id"], key)
    except psycopg.errors.UniqueViolation:
        # carrera con la misma llave: la segunda vuelta la ve como replay/conflicto
        out, code = payment_service.simulated_pay(order_id, g.household["id"], key)
    return jsonify(out), code


# ------------------------------------------------------------ cancelar
@bp.post("/api/orders/<int:order_id>/cancel")
@require_user
def cancel(order_id):
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["organizer_id"] != g.household["id"]:
            raise ApiError(403, "not_organizer", "Solo el organizador puede cancelar")
        if order["status"] not in ("draft", "offered", "no_offer", "accepted"):
            if order["status"] == "cancelled":
                return jsonify(serialize_order(conn, order_id, g.household["id"]))
            raise ApiError(409, "cannot_cancel_after_funded", "No se puede cancelar una orden ya fondeada")
        conn.execute("UPDATE orders SET status = 'cancelled', updated_at = now() WHERE id = %s", (order_id,))
        conn.execute(
            "UPDATE order_members SET payment_status = 'refunded' WHERE order_id = %s AND payment_status = 'confirmed'",
            (order_id,),
        )
        return jsonify(serialize_order(conn, order_id, g.household["id"]))
