"""Pipas en el mapa: flota, cotizaciones, pedido directo, rastreo y calificación.

Capa HTTP: valida la petición y delega en services/fleet_service.py. Contrato en
API_PIPAS.md; la lógica pura está en services/fleet_logic.py.
"""

import math
from datetime import datetime
from decimal import Decimal

from flask import Blueprint, g, jsonify, request

from core.auth import require_client, require_user
from core.db import get_conn
from core.errors import ApiError
from core.utils import money, new_invite_code, num
from repositories.orders_repo import lock_order, touch
from services import fleet_logic as fleet
from services import contract_service, funding_service, reputation_service, settlement_service, weather_service
from services.fleet_service import (SIM_EVIDENCE, busy_now, load_bookings, check_schedule, parse_scheduled, quote_slots, require_free, active_trips, auto_accept, build_quotes,
                                    build_too_small, capacity_error, parse_water_filter,
                                    require_water_match,
                                    dispatch_due, dispatch_order, effective_tier, is_simulated,
                                    json_field, motion, provider_view)
from services import tracking_service
from services.order_view import serialize_order

bp = Blueprint("fleet", __name__)


# ---------------------------------------------------------------- helpers


def _body() -> dict:
    data = request.get_json(silent=True)
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise ApiError(400, "invalid_body", "El cuerpo debe ser un objeto JSON")
    return data


def _coord(v, field, lo, hi) -> float:
    if isinstance(v, bool) or v is None or v == "":
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un número")
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise ApiError(400, "invalid_" + field, f"{field} debe ser un número")
    if not math.isfinite(x) or not lo <= x <= hi:
        raise ApiError(400, "invalid_" + field, f"{field} fuera de rango")
    return x


def _liters(v) -> int:
    try:
        d = Decimal(str(v).replace(",", "").strip())
        if not d.is_finite() or d != d.to_integral_value() or d <= 0 or d > 1_000_000:
            raise ValueError
    except Exception:
        raise ApiError(400, "invalid_liters", "liters debe ser un entero positivo")
    return int(d)


# ---------------------------------------------------------------- flota


@bp.get("/api/fleet")
@require_user
def get_fleet():
    water = parse_water_filter(request.args.get("water_type"))
    t = fleet.now()
    with get_conn() as conn:
        dispatch_due(conn, t)
        providers = conn.execute("SELECT * FROM providers WHERE active AND onboarding_completed_at IS NOT NULL ORDER BY id").fetchall()
        trips = active_trips(conn)
        booked = load_bookings(conn, t)
    weather = weather_service.get_weather()
    trucks = []
    for p in providers:
        if not fleet.water_ok(water, p):
            continue
        v = provider_view(p, trips.get(p["id"]), t)
        if v["status"] == "disponible" and busy_now(booked.get(p["id"]), t):
            v["status"] = "ocupada"   # abierta, pero con una entrega comprometida en curso
        trucks.append({
            "id": p["id"], "name": p["name"], "water_type": fleet.effective_water(p), "driver": p["driver_name"], "plate": p["plate"],
            "capacity_l": p["capacity_l"], "rating": num(p["rating_avg"]) or 0,
            "rating_count": p["rating_count"] or 0, "tier": v["tier"],
            "price_per_1000": num(p["price_per_1000"]), "price_per_km": num(p["price_per_km"]),
            "fixed_fee": num(p["fixed_fee"]), "years_active": p["years_active"],
            "work_days": p["work_days"], "work_hours": p["work_hours"],
            "status": v["status"], "route": v["route"], "period_s": v["period_s"],
            "phase": v["phase"], "lat": round(v["lat"], 6), "lng": round(v["lng"], 6),
            "zone": p["zone"], "is_new": not (p["rating_count"] or 0),
            "penalized": v["penalized"], "weather_auto": p["weather_auto"],
            "weather": weather_service.for_provider(weather, p),
        })
    return jsonify({"server_time": t, "trucks": trucks, "weather": weather})


# ---------------------------------------------------------------- cotizaciones


def _own_provider_id(conn):
    """Pipa de la misma cuenta (perfil doble): el cliente no puede contratarla."""
    row = conn.execute("SELECT id FROM providers WHERE clerk_user_id = %s", (g.user_id,)).fetchone()
    return row["id"] if row else None


@bp.get("/api/quotes")
@bp.get("/api/fleet/quotes")
@require_client
def get_quotes():
    lat = _coord(request.args.get("lat"), "lat", -90, 90)
    lng = _coord(request.args.get("lng"), "lng", -180, 180)
    liters = _liters(request.args.get("liters"))
    water = parse_water_filter(request.args.get("water_type"))
    t = fleet.now()
    weather = weather_service.get_weather(lat, lng)
    with get_conn() as conn:
        # `at` (ISO) = entrega agendada; sin `at` = lo antes posible (ahora). Solo salen las pipas que
        # pueden a esa hora (en horario y sin otra entrega traslapada). `include_later=1` es el modo
        # viejo (todas las pipas, también fuera de horario, con next_open_at / open_windows).
        at_ts = parse_scheduled(request.args.get("at"), t)
        later = request.args.get("include_later", "").lower() in ("1", "true", "yes")
        if later:
            quotes = build_quotes(conn, liters, lat, lng, t, weather=weather, water_type=water,
                                  include_later=True)
            slots = {}
        else:
            quotes = build_quotes(conn, liters, lat, lng, t, weather=weather, water_type=water,
                                  at=at_ts if at_ts is not None else t, check_busy=True)
            slots = quote_slots(conn, liters, lat, lng, t, at_ts, water)
        small = (build_too_small(conn, liters, lat, lng, t, weather=weather, water_type=water)
                 if request.args.get("include_too_small", "").lower() in ("1", "true", "yes") else None)
        own = _own_provider_id(conn)
    quotes = [q for q in quotes if q["provider_id"] != own]
    out = {"server_time": t, "liters": liters, "water_type": water, "origin": {"lat": lat, "lng": lng},
           "weather": weather, "quotes": quotes}
    if not later:
        out["at"] = datetime.fromtimestamp(at_ts, fleet.MX_TZ).isoformat() if at_ts is not None else None
        out["unavailable_count"] = slots["unavailable_count"]
        out["alternatives"] = slots["alternatives"]
    if small is not None:
        out["too_small"] = [s for s in small if s["provider_id"] != own]
    return jsonify(out)


# ---------------------------------------------------------------- pedido directo


@bp.post("/api/orders/direct")
@require_client
def create_direct():
    body = _body()
    try:
        provider_id = int(body.get("provider_id"))
    except (TypeError, ValueError):
        raise ApiError(400, "invalid_provider_id", "provider_id es obligatorio")
    liters = _liters(body.get("liters"))
    water = parse_water_filter(body.get("water_type"))
    lat = _coord(body.get("lat"), "lat", -90, 90)
    lng = _coord(body.get("lng"), "lng", -180, 180)
    address = body.get("address")
    address = address.strip()[:200] if isinstance(address, str) and address.strip() else None
    funding_hours = funding_service.parse_hours(body.get("funding_hours"))
    t = fleet.now()
    sched_ts = parse_scheduled(body.get("scheduled_at"), t)   # None = lo antes posible
    budget = body.get("max_budget")
    if budget not in (None, ""):
        try:
            budget = money(Decimal(str(budget).replace(",", "").replace("$", "")))
            if budget <= 0:
                raise ValueError
        except Exception:
            raise ApiError(400, "invalid_max_budget", "max_budget debe ser un número positivo")
    else:
        budget = None

    with get_conn() as conn:
        contract_service.require_not_blocked(conn, g.household["id"])
        if _own_provider_id(conn) == provider_id:
            raise ApiError(403, "own_provider", "No puedes pedirle agua a tu propia pipa")
        quotes = build_quotes(conn, liters, lat, lng, t, only_provider=provider_id, include_later=True)
        if quotes:
            prov_row = conn.execute("SELECT * FROM providers WHERE id = %s", (provider_id,)).fetchone()
            require_water_match(water, prov_row)
            if sched_ts is not None:
                # futura (>= 1 h), <= 7 días, dentro de su horario y sin traslapar otra entrega
                check_schedule(prov_row, sched_ts, t, conn)
            elif not quotes[0]["open_now"]:
                raise ApiError(409, "provider_unavailable",
                               f"{prov_row['name']} está fuera de horario. Elige para cuándo la quieres.",
                               {"details": {"next_open_at": quotes[0]["next_open_at"]}})
            else:
                require_free(conn, provider_id, t, t)       # lo antes posible: que no esté ocupada
        if not quotes:
            exists = conn.execute(
                "SELECT name, capacity_l, active FROM providers WHERE id = %s", (provider_id,)
            ).fetchone()
            if not exists or not exists["active"]:
                raise ApiError(404, "provider_not_found", "No existe esa pipa")
            if exists["capacity_l"] < liters:
                raise capacity_error(exists, liters)
            if provider_id in settlement_service.suspended_ids(conn, t):
                raise ApiError(409, "provider_unavailable", "Esta pipa no está disponible por ahora")
            raise ApiError(409, "provider_unavailable", "La pipa está fuera de horario")
        q = quotes[0]
        total = money(q["total"])
        prov = conn.execute("SELECT * FROM providers WHERE id = %s", (provider_id,)).fetchone()
        require_water_match(water, prov)
        sched_sql = "to_timestamp(%s)" if sched_ts is not None else "%s"
        order_id = None
        for _ in range(8):
            row = conn.execute(
                f"""INSERT INTO orders (organizer_id, raw_text, liters_total, zone, time_window,
                                       max_budget, status, provider_id, version, total_price,
                                       invite_code, lat, lng, address, scheduled_at, mode, water_type,
                                       funding_hours, delivery_mode, created_at)
                   VALUES (%s, %s, %s, %s, %s, %s, 'offered', %s, 1, %s, %s, %s, %s, %s,
                           {sched_sql}, 'direct', %s, %s, %s, to_timestamp(%s))
                   ON CONFLICT (invite_code) DO NOTHING RETURNING id""",
                (g.household["id"], f"Pedido directo a {prov['name']}", liters, prov["zone"],
                 _window_text(sched_ts), budget if budget is not None else total, provider_id,
                 total, new_invite_code(), lat, lng, address, sched_ts, water,
                 funding_hours, "scheduled" if sched_ts is not None else "asap", t),
            ).fetchone()
            if row:
                order_id = row["id"]
                break
        if order_id is None:
            raise ApiError(500, "invite_code_failed", "No se pudo generar el código de invitación")
        conn.execute(
            "INSERT INTO order_members (order_id, household_id, liters, share) VALUES (%s, %s, %s, %s)",
            (order_id, g.household["id"], liters, total),
        )
        conn.execute(
            """INSERT INTO negotiation_log (order_id, provider_id, round, offer, message)
               VALUES (%s, %s, 1, %s, %s)""",
            (order_id, provider_id, total, f"Elegiste a {prov['name']}: total ${total:,.2f}"),
        )
        auto_accept(conn, order_id, prov)
        out = serialize_order(conn, order_id, g.household["id"])
    return jsonify(out), 201


def _window_text(sched_ts):
    if sched_ts is None:
        return "lo antes posible"
    return datetime.fromtimestamp(sched_ts, fleet.MX_TZ).strftime("%d/%m %H:%M")


# ---------------------------------------------------------------- rastreo


@bp.get("/api/orders/<int:order_id>/tracking")
@require_user
def tracking(order_id):
    t = fleet.now()
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        member = conn.execute(
            "SELECT 1 FROM order_members WHERE order_id = %s AND household_id = %s",
            (order_id, g.household["id"]),
        ).fetchone()
        is_prov = order["provider_id"] is not None and conn.execute(
            "SELECT 1 FROM providers WHERE id = %s AND clerk_user_id = %s",
            (order["provider_id"], g.user_id),
        ).fetchone()
        if not member and not is_prov:
            raise ApiError(403, "forbidden", "No tienes acceso a esta orden")
        dispatch_order(conn, order, t)
        order = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()
        prov = None
        if order["provider_id"] is not None:
            prov = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
        # Pipa simulada que ya llegó: registra la entrega de cada casa con evidencia.
        disp0 = order["dispatched_at"].timestamp() if order["dispatched_at"] else None
        if (order["status"] == "funded" and is_simulated(prov)
                and fleet.tracking_phase(order["status"], disp0, t) == "llego"):
            done = conn.execute(
                """UPDATE order_members SET delivered_liters = liters, evidence_url = %s,
                                            delivery_status = 'delivered'
                    WHERE order_id = %s AND delivery_status = 'pending' RETURNING id""",
                (SIM_EVIDENCE, order_id),
            ).fetchall()
            if done:
                touch(conn, order_id)

    disp = order["dispatched_at"].timestamp() if order["dispatched_at"] else None
    phase = fleet.tracking_phase(order["status"], disp, t)
    dest = {"lat": order["lat"], "lng": order["lng"], "address": order["address"]}
    truck, route, progress, eta = None, [], 0.0, None
    a = json_field(order["dispatched_from"])
    if disp is not None and a:
        start = (a["lat"], a["lng"])
        end = (order["lat"], order["lng"]) if order["lat"] is not None else start
        progress = fleet.trip_progress(disp, t)
        pos = fleet.lerp_point(start, end, progress)
        truck = {"lat": pos[0], "lng": pos[1]}
        route = [[start[0], start[1]], [end[0], end[1]]]
        eta = math.ceil((1 - progress) * fleet.TRIP_S / 60)
    elif prov is not None:
        r, period, ph = motion(prov)
        pos = fleet.truck_position(r, period, ph, t)
        truck = {"lat": pos[0], "lng": pos[1]}
    if phase == "entregada":
        progress, eta = 1.0, 0
    origin = {"lat": a["lat"], "lng": a["lng"]} if a else None
    dest_pt = (order["lat"], order["lng"]) if order["lat"] is not None else None
    metrics = tracking_service.trip_metrics((a["lat"], a["lng"]) if a else None, dest_pt, progress)
    provider = None
    if prov is not None:
        provider = {
            "id": prov["id"], "name": prov["name"], "driver": prov["driver_name"],
            "plate": prov["plate"], "rating": num(prov["rating_avg"]) or 0,
            "tier": effective_tier(prov, t),
        }
    return jsonify({
        "order_id": order_id, "status": order["status"], "phase": phase, "provider": provider,
        "destination": dest, "origin": origin, "truck": truck, "route": route,
        "steps": tracking_service.steps(order["status"], phase), **metrics,
        "contract_signed": order["contract_signed_at"] is not None,
        "dispatched_at": order["dispatched_at"].isoformat() if order["dispatched_at"] else None,
        "trip_s": fleet.TRIP_S, "progress": round(progress, 4), "eta_min": eta,
        "scheduled_at": order["scheduled_at"].isoformat() if order["scheduled_at"] else None,
        "delivery_mode": order["delivery_mode"] or "asap",
        "server_time": t,
    })


# ---------------------------------------------------------------- calificar


@bp.post("/api/orders/<int:order_id>/rate")
@require_client
def rate(order_id):
    body = _body()
    stars = body.get("stars")
    if isinstance(stars, bool) or not isinstance(stars, (int, float)) or stars != int(stars) \
            or not 1 <= int(stars) <= 5:
        raise ApiError(400, "invalid_stars", "stars debe ser un entero de 1 a 5")
    stars = int(stars)
    comment = body.get("comment")
    comment = comment.strip()[:500] if isinstance(comment, str) and comment.strip() else None
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        member = conn.execute(
            "SELECT 1 FROM order_members WHERE order_id = %s AND household_id = %s",
            (order_id, g.household["id"]),
        ).fetchone()
        if not member:
            raise ApiError(403, "not_a_member", "No eres parte de esta orden")
        if order["status"] not in ("delivered", "settled") or order["provider_id"] is None:
            raise ApiError(409, "order_not_delivered", "Solo se puede calificar un pedido entregado")
        if conn.execute(
            "SELECT 1 FROM ratings WHERE order_id = %s AND household_id = %s",
            (order_id, g.household["id"]),
        ).fetchone():
            raise ApiError(409, "already_rated", "Ya calificaste este pedido")
        prov = conn.execute(
            "SELECT * FROM providers WHERE id = %s FOR UPDATE", (order["provider_id"],)
        ).fetchone()
        conn.execute(
            """INSERT INTO ratings (order_id, household_id, provider_id, stars, comment)
               VALUES (%s, %s, %s, %s, %s)""",
            (order_id, g.household["id"], prov["id"], stars, comment),
        )
        avg, count = fleet.new_rating(prov["rating_avg"], prov["rating_count"], stars)
        conn.execute(
            "UPDATE providers SET rating_avg = %s, rating_count = %s WHERE id = %s",
            (avg, count, prov["id"]),
        )
        rep = reputation_service.evaluate(conn, prov["id"])
        touch(conn, order_id)
        out = serialize_order(conn, order_id, g.household["id"])
    tier = "observacion" if rep["penalized"] else fleet.tier_for(avg, count)
    out["provider_rating"] = {"rating": avg, "rating_count": count, "tier": tier}
    return jsonify(out)

