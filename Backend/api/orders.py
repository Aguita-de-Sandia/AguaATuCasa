"""Órdenes: crear, corregir, unirse, salir, negociar y consultar."""

from decimal import Decimal, InvalidOperation

from flask import Blueprint, g, jsonify, request

from api.fleet import _coord
from core.auth import require_client, require_user
from core.db import get_conn
from core.errors import ApiError
from core.utils import money, new_invite_code, num, split
from repositories import codi_repo
from repositories.orders_repo import get_my_member, lock_order, touch
from services import agent_service as agent
from services import contract_service, funding_service
from services import fleet_logic as fleet
from services.fleet_service import capacity_error, check_schedule, parse_water_filter
from services.order_service import recalc_liters, reset_to_draft, upsert_member
from services.order_view import public_name, serialize_order

bp = Blueprint("orders", __name__)

EDITABLE = ("draft", "offered", "no_offer")


# ---------------------------------------------------------------- helpers
def _body() -> dict:
    data = request.get_json(silent=True)
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise ApiError(400, "invalid_body", "El cuerpo debe ser un objeto JSON")
    return data


def _pos_int(v, field: str) -> int:
    if isinstance(v, bool) or v is None:
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un entero positivo")
    try:
        d = Decimal(str(v).replace(",", "").strip())
    except InvalidOperation:
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un entero positivo")
    if not d.is_finite() or d != d.to_integral_value() or d <= 0 or d > 10_000_000:
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un entero positivo")
    return int(d)


def _pos_money(v, field: str) -> Decimal:
    if isinstance(v, bool) or v is None:
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un número positivo")
    try:
        d = Decimal(str(v).replace(",", "").replace("$", "").strip())
    except InvalidOperation:
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un número positivo")
    if not d.is_finite() or d <= 0 or d > 100_000_000:
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un número positivo")
    return money(d)


def _text(v, field: str) -> str:
    if not isinstance(v, str) or not v.strip():
        raise ApiError(400, "invalid_" + field, f"{field} debe ser texto no vacío")
    return v.strip()[:120]


def _require_editable(order: dict):
    contract_service.require_unlocked(order)
    if order["status"] not in EDITABLE:
        raise ApiError(409, "order_not_editable",
                       f"La orden está en estado '{order['status']}' y ya no se puede modificar")


def _require_organizer(order: dict):
    if order["organizer_id"] != g.household["id"]:
        raise ApiError(403, "not_organizer", "Solo el organizador puede hacer esto")


def _legacy_schedule(body: dict):
    """`scheduled_at` en la creación sigue aceptándose (compatibilidad); la entrega ahora se elige al
    pagar con PUT /api/orders/<id>/schedule. -> (timestamp | None, delivery_mode)."""
    raw = body.get("scheduled_at")
    if raw in (None, ""):
        return None, "asap"
    ts = fleet.parse_iso(raw)
    if ts is None or ts <= fleet.now():
        raise ApiError(400, "invalid_scheduled_at", "scheduled_at debe ser una fecha futura (ISO-8601)")
    return ts, "scheduled"


# ---------------------------------------------------------------- crear
@bp.post("/api/orders")
@require_client
def create_order():
    body = _body()
    text = body.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ApiError(400, "invalid_text", "text es obligatorio")
    parsed = agent.parse(text)
    if body.get("liters") is not None:
        liters = _pos_int(body["liters"], "liters")
    else:
        liters = parsed.get("liters")
    if not liters:
        raise ApiError(400, "missing_liters", "No pude saber cuántos litros necesitas",
                       {"missing": parsed.get("missing") or ["liters"], "parsed": parsed})
    max_budget = _pos_money(parsed["max_budget"], "max_budget") if parsed.get("max_budget") else None
    # Punto de entrega confirmado en el mapa (opcional; lat y lng van juntos).
    lat = lng = None
    if body.get("lat") is not None or body.get("lng") is not None:
        lat = _coord(body.get("lat"), "lat", -90, 90)
        lng = _coord(body.get("lng"), "lng", -180, 180)
    address = body.get("address")
    address = address.strip()[:200] if isinstance(address, str) and address.strip() else None
    water = parse_water_filter(body.get("water_type"))
    funding_hours = funding_service.parse_hours(body.get("funding_hours"))
    sched_ts, delivery_mode = _legacy_schedule(body)

    with get_conn() as conn:
        contract_service.require_not_blocked(conn, g.household["id"])
        order_id = None
        code = None
        for _ in range(8):
            code = new_invite_code()
            row = conn.execute(
                """INSERT INTO orders (organizer_id, raw_text, liters_total, zone, time_window,
                                       max_budget, status, invite_code, lat, lng, address, water_type,
                                       funding_hours, scheduled_at, delivery_mode)
                   VALUES (%s, %s, %s, %s, %s, %s, 'draft', %s, %s, %s, %s, %s, %s,
                           to_timestamp(%s), %s)
                   ON CONFLICT (invite_code) DO NOTHING RETURNING id""",
                (g.household["id"], text.strip(), liters, parsed.get("zone"),
                 parsed.get("time_window"), max_budget, code, lat, lng, address, water,
                 funding_hours, sched_ts, delivery_mode),
            ).fetchone()
            if row:
                order_id = row["id"]
                break
        if order_id is None:
            raise ApiError(500, "invite_code_failed", "No se pudo generar el código de invitación")
        upsert_member(conn, order_id, g.household["id"], liters)
        recalc_liters(conn, order_id)
        order = serialize_order(conn, order_id, g.household["id"])
    return jsonify({"order_id": order_id, "invite_code": code, "parsed": parsed, "order": order}), 201


# ---------------------------------------------------------------- corregir
@bp.patch("/api/orders/<int:order_id>")
@require_client
def patch_order(order_id):
    body = _body()
    keys = [k for k in ("liters", "zone", "time_window", "max_budget") if k in body]
    if not keys:
        raise ApiError(400, "nothing_to_update", "Envía liters, zone, time_window o max_budget")
    vals = {}
    if "liters" in keys:
        vals["liters"] = _pos_int(body["liters"], "liters")
    if "zone" in keys:
        vals["zone"] = _text(body["zone"], "zone")
    if "time_window" in keys:
        vals["time_window"] = _text(body["time_window"], "time_window")
    if "max_budget" in keys:
        vals["max_budget"] = _pos_money(body["max_budget"], "max_budget")

    with get_conn() as conn:
        order = lock_order(conn, order_id)
        _require_organizer(order)
        _require_editable(order)
        for col in ("zone", "time_window", "max_budget"):
            if col in vals:
                conn.execute(f"UPDATE orders SET {col} = %s WHERE id = %s", (vals[col], order_id))
        if "liters" in vals:
            conn.execute(
                "UPDATE order_members SET liters = %s WHERE order_id = %s AND household_id = %s",
                (vals["liters"], order_id, g.household["id"]),
            )
        reset_to_draft(conn, order)
        recalc_liters(conn, order_id)
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


# ---------------------------------------------------------------- unirse
@bp.post("/api/orders/join")
@require_client
def join_order():
    body = _body()
    code = body.get("invite_code")
    if not isinstance(code, str) or not code.strip():
        raise ApiError(400, "invalid_invite_code", "invite_code es obligatorio")
    liters = _pos_int(body.get("liters"), "liters")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id FROM orders WHERE invite_code = %s", (code.strip().upper(),)
        ).fetchone()
        if not row:
            raise ApiError(404, "invite_not_found", "Código de invitación no encontrado")
        order = lock_order(conn, row["id"])
        _require_editable(order)
        upsert_member(conn, order["id"], g.household["id"], liters)
        reset_to_draft(conn, order)
        recalc_liters(conn, order["id"])
        out = serialize_order(conn, order["id"], g.household["id"])
    return jsonify(out)


# ---------------------------------------------------------------- mis litros
@bp.patch("/api/orders/<int:order_id>/members/me")
@require_client
def patch_my_liters(order_id):
    liters = _pos_int(_body().get("liters"), "liters")
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        me = get_my_member(conn, order_id, g.household["id"])
        _require_editable(order)
        if me["payment_status"] != "none":
            raise ApiError(409, "already_paid", "Ya pagaste tu parte: no puedes cambiar tus litros")
        others = conn.execute(
            "SELECT COALESCE(SUM(liters), 0) AS s FROM order_members WHERE order_id = %s AND id <> %s",
            (order_id, me["id"]),
        ).fetchone()["s"]
        if order["provider_id"] is not None:
            cap = conn.execute(
                "SELECT name, capacity_l FROM providers WHERE id = %s", (order["provider_id"],)
            ).fetchone()
            if others + liters > cap["capacity_l"]:
                raise capacity_error(cap, others + liters)
        conn.execute("UPDATE order_members SET liters = %s WHERE id = %s", (liters, me["id"]))
        reset_to_draft(conn, order)
        recalc_liters(conn, order_id)
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


# ---------------------------------------------------------------- salir
@bp.post("/api/orders/<int:order_id>/leave")
@require_client
def leave_order(order_id):
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        get_my_member(conn, order_id, g.household["id"])
        if order["organizer_id"] == g.household["id"]:
            raise ApiError(400, "organizer_cannot_leave", "El organizador no puede salirse de su orden")
        _require_editable(order)
        conn.execute(
            "DELETE FROM order_members WHERE order_id = %s AND household_id = %s",
            (order_id, g.household["id"]),
        )
        reset_to_draft(conn, order)
        recalc_liters(conn, order_id)
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


# ---------------------------------------------------------------- negociar
@bp.post("/api/orders/<int:order_id>/negotiate")
@require_client
def negotiate_order(order_id):
    body = _body()
    funding_hours = funding_service.parse_hours(body.get("funding_hours"))
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        _require_organizer(order)
        _require_editable(order)
        if funding_hours is not None:
            conn.execute("UPDATE orders SET funding_hours = %s WHERE id = %s", (funding_hours, order_id))
        missing = []
        if not order["liters_total"] or order["liters_total"] <= 0:
            missing.append("liters")
        if not order["zone"]:
            missing.append("zone")
        if order["max_budget"] is None:
            missing.append("max_budget")
        if missing:
            raise ApiError(400, "missing_fields", "Faltan datos para negociar", {"missing": missing})

        providers = conn.execute(
            """SELECT * FROM providers
                WHERE active AND onboarding_completed_at IS NOT NULL
                  AND lower(zone) = lower(%s) AND capacity_l >= %s ORDER BY id""",
            (order["zone"].strip(), order["liters_total"]),
        ).fetchall()
        providers = [p for p in providers if fleet.water_ok(order["water_type"], p)]
        best, entries = agent.negotiate(providers, order["liters_total"], order["max_budget"])

        conn.execute("DELETE FROM negotiation_log WHERE order_id = %s", (order_id,))
        for e in entries:
            conn.execute(
                """INSERT INTO negotiation_log (order_id, provider_id, round, offer, message)
                   VALUES (%s, %s, %s, %s, %s)""",
                (order_id, e["provider_id"], e["round"], e["offer"], e["message"]),
            )

        conn.execute(
            "UPDATE order_members SET share = NULL, accepted_version = NULL WHERE order_id = %s",
            (order_id,),
        )
        if best:
            conn.execute(
                """UPDATE orders SET status = 'offered', version = version + 1, provider_id = %s,
                                     total_price = %s, provider_accepted_version = NULL
                    WHERE id = %s""",
                (best["provider_id"], best["total"], order_id),
            )
            from services.fleet_service import auto_accept
            auto_accept(conn, order_id, conn.execute(
                "SELECT * FROM providers WHERE id = %s", (best["provider_id"],)).fetchone())
            members = conn.execute(
                "SELECT id, liters FROM order_members WHERE order_id = %s ORDER BY id", (order_id,)
            ).fetchall()
            for mid, share in split(best["total"], members).items():
                conn.execute("UPDATE order_members SET share = %s WHERE id = %s", (share, mid))
            result = "offered"
        else:
            conn.execute(
                """UPDATE orders SET status = 'no_offer', provider_id = NULL, total_price = NULL,
                                     provider_accepted_version = NULL
                    WHERE id = %s""",
                (order_id,),
            )
            result = "no_offer"
        touch(conn, order_id)
        out = serialize_order(conn, order_id, g.household["id"])
    out["result"] = result
    return jsonify(out)


# ---------------------------------------------------------------- consultas
@bp.get("/api/orders/mine")
@require_user
def my_orders():
    now = fleet.now()
    with get_conn() as conn:
        funding_service.sweep(conn, now)
        rows = conn.execute(
            """SELECT o.*, m.share AS my_share, m.liters AS my_liters
                 FROM order_members m JOIN orders o ON o.id = m.order_id
                WHERE m.household_id = %s
                ORDER BY o.created_at DESC, o.id DESC""",
            (g.household["id"],),
        ).fetchall()
    return jsonify([
        {
            "id": r["id"],
            "status": r["status"],
            "liters_total": r["liters_total"],
            "zone": r["zone"],
            "total_price": num(r["total_price"]),
            "my_share": num(r["my_share"]),
            "my_liters": r["my_liters"],
            "invite_code": r["invite_code"],
            "is_organizer": r["organizer_id"] == g.household["id"],
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            "funding_deadline": r["funding_deadline"].isoformat() if r["funding_deadline"] else None,
            "seconds_to_deadline": funding_service.seconds_to_deadline(r, now),
            "delivery_mode": r["delivery_mode"] or "asap",
            "scheduled_at": r["scheduled_at"].isoformat() if r["scheduled_at"] else None,
            "cancel_reason": r["cancel_reason"],
        }
        for r in rows
    ])


@bp.get("/api/orders/invite/<code>")
@require_user
def invite_preview(code):
    with get_conn() as conn:
        r = conn.execute(
            """SELECT o.id, o.zone, o.time_window, o.liters_total, o.status,
                      o.lat, o.lng, o.address,
                      h.name AS organizer_name,
                      (SELECT COUNT(*) FROM order_members WHERE order_id = o.id) AS members_count
                 FROM orders o JOIN households h ON h.id = o.organizer_id
                WHERE o.invite_code = %s""",
            (code.strip().upper(),),
        ).fetchone()
    if not r:
        raise ApiError(404, "invite_not_found", "Código de invitación no encontrado")
    return jsonify({
        "order_id": r["id"],
        "zone": r["zone"],
        "time_window": r["time_window"],
        "liters_total": r["liters_total"],
        "members_count": r["members_count"],
        "organizer_name": public_name(r["organizer_name"], True),
        "status": r["status"],
        "lat": r["lat"],
        "lng": r["lng"],
        "address": r["address"],
    })


@bp.get("/api/orders/<int:order_id>")
@require_user
def get_order(order_id):
    with get_conn() as conn:
        o = conn.execute("SELECT id, provider_id FROM orders WHERE id = %s", (order_id,)).fetchone()
        if not o:
            raise ApiError(404, "order_not_found", "No existe la orden")
        member = conn.execute(
            "SELECT 1 FROM order_members WHERE order_id = %s AND household_id = %s",
            (order_id, g.household["id"]),
        ).fetchone()
        allowed = bool(member)
        if not allowed and o["provider_id"] is not None:
            allowed = bool(conn.execute(
                "SELECT 1 FROM providers WHERE id = %s AND clerk_user_id = %s",
                (o["provider_id"], g.user_id),
            ).fetchone())
        if not allowed:
            raise ApiError(403, "forbidden", "No tienes acceso a esta orden")
        codi_repo.expire_due_for_order(conn, order_id)   # QR vencidos: no dependen de la pantalla abierta
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out)


@bp.get("/api/orders/<int:order_id>/contract")
@require_user
def get_contract(order_id):
    """Contrato del pedido, cláusulas y lo que costaría cancelar AHORA (API_V3.md §2)."""
    with get_conn() as conn:
        o = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()
        if not o:
            raise ApiError(404, "order_not_found", "No existe la orden")
        member = conn.execute(
            "SELECT 1 FROM order_members WHERE order_id = %s AND household_id = %s",
            (order_id, g.household["id"]),
        ).fetchone()
        allowed = bool(member)
        if not allowed and o["provider_id"] is not None:
            allowed = bool(conn.execute(
                "SELECT 1 FROM providers WHERE id = %s AND clerk_user_id = %s",
                (o["provider_id"], g.user_id),
            ).fetchone())
        if not allowed:
            raise ApiError(403, "forbidden", "No tienes acceso a esta orden")
        funding_service.expire_if_due(conn, order_id)
        o = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()
        out = contract_service.contract_view(conn, o, fleet.now(), g.household["id"])
    return jsonify(out)


# ---------------------------------------------------------------- plazo de pago y entrega (API_V8.md)
@bp.post("/api/orders/<int:order_id>/funding/extend")
@require_client
def extend_funding(order_id):
    """Suma 24 h al plazo para juntar el pago; solo el organizador y solo una vez."""
    expired = False
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        _require_organizer(order)
        if funding_service.expire_if_due(conn, order_id):
            expired = True
        elif not funding_service.is_pending(order):
            raise ApiError(409, "order_not_pending_funding",
                           "Este pedido no está esperando el pago completo")
        else:
            funding_service.extend(conn, order)
            return jsonify(serialize_order(conn, order_id, g.household["id"]))
    if expired:    # la cancelación ya se guardó; ahora sí se responde el error
        raise ApiError(409, "order_not_pending_funding", funding_service.EXPIRED_MESSAGE)


@bp.put("/api/orders/<int:order_id>/schedule")
@require_client
def set_schedule(order_id):
    """Elige cuándo se entrega: lo antes posible o a una hora (1 h a 7 días). Antes de que salga la pipa."""
    body = _body()
    now = fleet.now()
    mode, ts = funding_service.validate_schedule(body, now)
    expired = False
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        _require_organizer(order)
        if funding_service.expire_if_due(conn, order_id, now):
            expired = True
        elif order["status"] not in ("accepted", "funded"):
            raise ApiError(409, "order_not_schedulable",
                           "Solo se puede elegir la entrega cuando el pedido está aceptado o pagado")
        elif order["dispatched_at"] is not None:
            raise ApiError(409, "already_dispatched", "La pipa ya salió: la entrega ya no se puede cambiar")
        else:
            if mode == "scheduled" and order["provider_id"] is not None:
                prov = conn.execute("SELECT name, work_days, work_hours FROM providers WHERE id = %s",
                                    (order["provider_id"],)).fetchone()
                if prov:
                    check_schedule(prov, ts, now)      # dentro del horario de la pipa elegida
            funding_service.set_schedule(conn, order, mode, ts, now)
            if order["status"] == "funded":
                from services.fleet_service import maybe_dispatch
                maybe_dispatch(conn, order_id, now)
            return jsonify(serialize_order(conn, order_id, g.household["id"]))
    if expired:
        raise ApiError(409, "order_not_schedulable", funding_service.EXPIRED_MESSAGE)
