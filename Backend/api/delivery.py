"""Entregas, confirmación/reclamo por hogar, liquidación y evidencia."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_client, require_onboarded_provider, require_provider, require_user
from core.db import get_conn
from core.errors import ApiError
from repositories.orders_repo import get_my_member, get_order, lock_order, touch
from services.delivery_service import build_settlement
from services.order_view import serialize_order

bp = Blueprint("delivery", __name__)

MAX_EVIDENCE_CHARS = 1_500_000  # ~1.5 MB


def _int_ge0(value, field):
    if isinstance(value, bool) or value is None:
        raise ApiError(400, "invalid_liters", f"{field} debe ser un entero >= 0")
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, str) and value.strip().isdigit():
        value = int(value.strip())
    if not isinstance(value, int) or value < 0:
        raise ApiError(400, "invalid_liters", f"{field} debe ser un entero >= 0")
    return value


def _check_evidence(url, required=True):
    if url is None or url == "":
        if required:
            raise ApiError(400, "evidence_required", "Falta evidence_url")
        return None
    if not isinstance(url, str):
        raise ApiError(400, "invalid_evidence", "evidence_url debe ser texto")
    if len(url) > MAX_EVIDENCE_CHARS:
        raise ApiError(413, "evidence_too_large", "La evidencia excede 1.5 MB")
    low = url[:12].lower()
    if not (low.startswith("http://") or low.startswith("https://") or low.startswith("data:image/")):
        raise ApiError(400, "invalid_evidence", "evidence_url debe ser URL http(s) o data:image/...")
    return url


def _is_assigned_provider(conn, order) -> bool:
    if order["provider_id"] is None:
        return False
    row = conn.execute(
        "SELECT 1 FROM providers WHERE id = %s AND clerk_user_id = %s",
        (order["provider_id"], g.user_id),
    ).fetchone()
    return row is not None


def _is_member(conn, order_id) -> bool:
    return conn.execute(
        "SELECT 1 FROM order_members WHERE order_id = %s AND household_id = %s",
        (order_id, g.household["id"]),
    ).fetchone() is not None


def _require_access(conn, order):
    if _is_member(conn, order["id"]) or _is_assigned_provider(conn, order):
        return
    raise ApiError(403, "forbidden", "No tienes acceso a esta orden")


# --------------------------------------------------------------- proveedor
@bp.post("/api/provider/orders/<int:order_id>/deliveries")
@require_onboarded_provider
def register_delivery(order_id):
    body = request.get_json(silent=True) or {}
    member_id = body.get("member_id")
    if isinstance(member_id, bool) or not isinstance(member_id, int):
        raise ApiError(400, "invalid_member", "member_id debe ser entero")
    liters = _int_ge0(body.get("liters"), "liters")
    evidence = _check_evidence(body.get("evidence_url"))
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if order["provider_id"] != g.provider["id"]:
            raise ApiError(404, "order_not_found", "No existe la orden")
        if order["status"] != "funded":
            raise ApiError(409, "order_not_funded", "La orden no está fondeada: no se puede despachar")
        m = conn.execute(
            "SELECT * FROM order_members WHERE id = %s AND order_id = %s FOR UPDATE",
            (member_id, order_id),
        ).fetchone()
        if not m:
            raise ApiError(404, "member_not_found", "El miembro no pertenece a la orden")
        if m["delivery_status"] not in ("pending", "delivered"):
            raise ApiError(409, "already_confirmed", "Este hogar ya confirmó o reclamó su entrega")
        conn.execute(
            """UPDATE order_members
                  SET delivered_liters = %s, evidence_url = %s, delivery_status = 'delivered'
                WHERE id = %s""",
            (liters, evidence, member_id),
        )
        touch(conn, order_id)
        return jsonify(serialize_order(conn, order_id, None))


# --------------------------------------------------------------- hogar
@bp.post("/api/orders/<int:order_id>/confirm")
@require_client
def confirm(order_id):
    body = request.get_json(silent=True) or {}
    ok = body.get("ok")
    if not isinstance(ok, bool):
        raise ApiError(400, "invalid_ok", "ok debe ser booleano")
    liters = body.get("liters")
    if liters is not None:
        liters = _int_ge0(liters, "liters")
    evidence = _check_evidence(body.get("evidence_url"), required=False)
    note = body.get("note")
    note = note.strip() if isinstance(note, str) and note.strip() else None
    hid = g.household["id"]
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        m = get_my_member(conn, order_id, hid)
        if order["status"] != "funded":
            raise ApiError(409, "order_not_funded", "La orden no está en estado funded")
        if m["delivery_status"] in ("confirmed", "disputed"):
            raise ApiError(409, "already_confirmed", "Ya confirmaste o reclamaste tu entrega")
        if ok:
            conf = liters if liters is not None else (
                m["delivered_liters"] if m["delivered_liters"] is not None else m["liters"]
            )
            conn.execute(
                """UPDATE order_members
                      SET delivery_status = 'confirmed', confirmed_liters = %s,
                          note = COALESCE(%s, note), evidence_url = COALESCE(%s, evidence_url)
                    WHERE id = %s""",
                (conf, note, evidence, m["id"]),
            )
        else:
            conn.execute(
                """UPDATE order_members
                      SET delivery_status = 'disputed', confirmed_liters = %s,
                          note = %s, evidence_url = COALESCE(%s, evidence_url)
                    WHERE id = %s""",
                (liters, note or "Sin nota", evidence, m["id"]),
            )
        open_left = conn.execute(
            """SELECT count(*) AS n FROM order_members
                WHERE order_id = %s AND delivery_status NOT IN ('confirmed','disputed')""",
            (order_id,),
        ).fetchone()["n"]
        if open_left == 0:
            conn.execute("UPDATE orders SET status = 'delivered' WHERE id = %s", (order_id,))
        touch(conn, order_id)
        return jsonify(serialize_order(conn, order_id, hid))


# --------------------------------------------------------------- liquidación
@bp.get("/api/orders/<int:order_id>/settlement")
@require_user
def settlement(order_id):
    with get_conn() as conn:
        order = get_order(conn, order_id)
        _require_access(conn, order)
        return jsonify(build_settlement(conn, order_id))


@bp.post("/api/orders/<int:order_id>/settle")
@require_user
def settle(order_id):
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        if g.household["id"] != order["organizer_id"] and not _is_assigned_provider(conn, order):
            raise ApiError(403, "forbidden", "Solo el organizador o la pipa asignada pueden liquidar")
        if order["status"] != "delivered":
            raise ApiError(409, "invalid_status", "La orden debe estar en 'delivered' para liquidar")
        conn.execute("UPDATE orders SET status = 'settled' WHERE id = %s", (order_id,))
        touch(conn, order_id)
        return jsonify(build_settlement(conn, order_id))


# --------------------------------------------------------------- evidencia
@bp.get("/api/orders/<int:order_id>/evidence")
@require_user
def evidence(order_id):
    with get_conn() as conn:
        order = get_order(conn, order_id)
        _require_access(conn, order)
        rows = conn.execute(
            """SELECT m.*, h.name AS household_name
                 FROM order_members m JOIN households h ON h.id = m.household_id
                WHERE m.order_id = %s ORDER BY m.id""",
            (order_id,),
        ).fetchall()
    return jsonify([
        {
            "member_id": m["id"],
            "name": m["household_name"],
            "evidence_url": m["evidence_url"],
            "delivered_liters": m["delivered_liters"],
            "delivery_status": m["delivery_status"],
            "note": m["note"],
        }
        for m in rows
    ])
