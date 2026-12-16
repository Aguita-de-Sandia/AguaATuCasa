"""Aceptar versión, pago simulado (demo), cancelar y vista del proveedor.

El cobro real es CoDi: ver api/codi.py y api/webhooks.py.
"""

import psycopg
from flask import Blueprint, g, jsonify, request

from core import config
from core.auth import require_client, require_onboarded_provider, require_provider
from core.db import get_conn
from core.errors import ApiError
from repositories.orders_repo import get_my_member, lock_order, touch
from services import contract_service, funding_service, payment_service, settlement_service
from services import fleet_logic as fleet
from services.fleet_service import is_simulated, require_free
from services.order_service import REJECTED_REASON, maybe_mark_accepted, require_provider_accepted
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


def _require_contract_acceptance(body: dict):
    """Aceptar exige aceptar el contrato de forma explícita (API_V3.md §2)."""
    if body.get("accept_contract") is not True:
        raise ApiError(400, "contract_not_accepted",
                       "Debes aceptar el contrato para continuar (accept_contract: true)")


def _check_version(order: dict, version: int):
    if version != order["version"]:
        raise ApiError(
            409, "version_conflict", "La orden cambió; revisa la nueva versión",
            {"current_version": order["version"]},
        )


# ------------------------------------------------------------ comprador
@bp.post("/api/orders/<int:order_id>/accept")
@require_client
def accept(order_id):
    body = _body()
    version = _version(body)
    _require_contract_acceptance(body)
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        me = get_my_member(conn, order_id, g.household["id"])
        if order["status"] not in ("offered", "accepted"):
            raise ApiError(409, "order_not_offered", "La orden no está en una oferta aceptable")
        _check_version(order, version)
        if order["status"] == "offered":
            # El cliente firma y paga solo después de que la pipa acepta el pedido.
            require_provider_accepted(conn, order)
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
        funding_service.sweep(conn)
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
@require_onboarded_provider
def provider_accept(order_id):
    body = _body()
    version = _version(body)
    with get_conn() as conn:
        order = _my_provider_order(conn, order_id)
        # Idempotente: si ya firmó esta versión (p. ej. pipa simulada), no es error.
        if order["provider_accepted_version"] == version and order["version"] == version:
            return jsonify(serialize_order(conn, order_id, None))
        settlement_service.require_not_suspended(conn, g.provider["id"], fleet.now())
        if not is_simulated(g.provider):   # las pipas demo aceptan solas, sin contrato explícito
            _require_contract_acceptance(body)
        if order["status"] != "offered":
            raise ApiError(409, "order_not_offered", "La orden no está ofrecida")
        _check_version(order, version)
        # Al aceptar se compromete la agenda: no puede traslaparse con otra entrega ya comprometida.
        t_now = fleet.now()
        sched = order["scheduled_at"].timestamp() if order["scheduled_at"] else None
        require_free(conn, g.provider["id"], sched if sched is not None else t_now, t_now, order_id)
        conn.execute("UPDATE orders SET provider_accepted_version = %s WHERE id = %s", (version, order_id))
        touch(conn, order_id)
        maybe_mark_accepted(conn, order)
        return jsonify(serialize_order(conn, order_id, None))


def _reject(conn, order: dict, reason: str) -> dict:
    """La pipa rechaza el pedido (todavía sin contrato): el pedido queda cancelado por rechazo, sin costo
    para nadie. Se conserva la pipa y el precio para mostrarlos; el cliente puede "Buscar otra pipa"."""
    order_id = order["id"]
    nxt = conn.execute(
        "SELECT COALESCE(MAX(round), 0) + 1 AS n FROM negotiation_log WHERE order_id = %s", (order_id,)
    ).fetchone()["n"]
    conn.execute(
        """INSERT INTO negotiation_log (order_id, provider_id, round, offer, message)
           VALUES (%s, %s, %s, %s, %s)""",
        (order_id, g.provider["id"], nxt, order["total_price"] or 0, f"Proveedor rechazó: {reason}"),
    )
    conn.execute(
        """UPDATE orders SET status = 'cancelled', cancel_reason = %s, updated_at = now() WHERE id = %s""",
        (REJECTED_REASON, order_id),
    )
    return contract_service.record_cancellation(
        conn, order, "provider", fleet.now(), provider_id=g.provider["id"],
        phase="sin_contrato", penalty=0, refund_total=0, reason=reason, status="condonada")


@bp.post("/api/provider/orders/<int:order_id>/reject")
@require_onboarded_provider
def provider_reject(order_id):
    reason = str(_body().get("reason") or "").strip() or "sin motivo"
    with get_conn() as conn:
        order = _my_provider_order(conn, order_id)
        if order["status"] != "offered":
            raise ApiError(409, "order_not_offered", "La orden no está ofrecida")
        _reject(conn, order, reason)
        return jsonify(serialize_order(conn, order_id, None))


@bp.post("/api/provider/orders/<int:order_id>/cancel")
@require_onboarded_provider
def provider_cancel(order_id):
    """La pipa cancela. Sin contrato equivale a rechazar (gratis); con contrato hay amonestación,
    reembolso del 100 % y strike (API_V3.md §2.1)."""
    reason = _body().get("reason")
    reason = reason.strip() if isinstance(reason, str) else ""
    if len(reason) < 5:
        raise ApiError(400, "invalid_reason", "Cuéntanos el motivo (mínimo 5 caracteres)")
    reason = reason[:500]
    now = fleet.now()
    with get_conn() as conn:
        order = _my_provider_order(conn, order_id)
        if order["status"] == "cancelled":
            return jsonify({"order": serialize_order(conn, order_id, None),
                            "cancellation": contract_service.order_cancellation(conn, order_id)})
        pl = contract_service.plan(conn, order, "provider", now)
        if not pl["allowed"]:
            raise ApiError(409, "cannot_cancel", pl["explanation"])
        if pl["phase"] == "sin_contrato":
            row = _reject(conn, order, reason)
        else:
            row = contract_service.provider_cancel(conn, order, g.provider["id"], reason, now)
        return jsonify({"order": serialize_order(conn, order_id, None),
                        "cancellation": contract_service.cancellation_json(row)})


@bp.post("/api/provider/orders/<int:order_id>/refunds/<int:member_id>/done")
@require_onboarded_provider
def provider_refund_done(order_id, member_id):
    """La pipa marca como hecho el reembolso a un hogar (el reembolso lo hace ella)."""
    with get_conn() as conn:
        order = _my_provider_order(conn, order_id)
        contract_service.mark_refund_done(conn, order, member_id)
        touch(conn, order_id)
        return jsonify(serialize_order(conn, order_id, None))


# ------------------------------------------------------------ pago simulado
@bp.post("/api/orders/<int:order_id>/pay")
@require_client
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
@require_client
def cancel(order_id):
    """Cancela el organizador. Sin contrato es gratis; con contrato aplica la política (§2.1)."""
    reason = _body().get("reason")
    reason = reason.strip()[:500] if isinstance(reason, str) and reason.strip() else None
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["organizer_id"] != g.household["id"]:
            raise ApiError(403, "not_organizer", "Solo el organizador puede cancelar")
        if order["status"] == "cancelled":
            return jsonify({"order": serialize_order(conn, order_id, g.household["id"]),
                            "cancellation": contract_service.order_cancellation(conn, order_id)})
        row = contract_service.client_cancel(conn, order, g.household["id"], reason, fleet.now())
        return jsonify({"order": serialize_order(conn, order_id, g.household["id"]),
                        "cancellation": contract_service.cancellation_json(row)})
