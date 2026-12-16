"""Servicio de flota: posición de las pipas, cotizaciones, despacho y recotización.

La lógica pura (distancias, tarifas, horarios) está en services/fleet_logic.py; aquí
solo se une con la base de datos. Lo usan api/fleet.py, api/requests.py y los pagos.
"""

import json
from datetime import datetime, timezone
from decimal import Decimal

from core.errors import ApiError
from core.utils import money, num, split
from services import fleet_logic as fleet
from services import settlement_service, tax_service, weather_service


# Evidencia que dejan las pipas simuladas al llegar (dibujo de una pipa).
SIM_EVIDENCE = (
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 70'>"
    "<rect width='120' height='70' fill='%23E6F4F3'/><rect x='10' y='22' width='62' height='28' rx='6' "
    "fill='%230A7C7A'/><rect x='74' y='30' width='30' height='20' rx='4' fill='%230B2545'/>"
    "<circle cx='30' cy='54' r='7' fill='%230B2545'/><circle cx='88' cy='54' r='7' fill='%230B2545'/></svg>"
)


def capacity_error(p, liters) -> ApiError:
    """409 capacity_exceeded con los números (capacidad de la pipa y litros pedidos)."""
    cap = int(p["capacity_l"])
    return ApiError(
        409, "capacity_exceeded",
        f"{p['name']} carga máximo {cap:,} L y pediste {int(liters):,} L.",
        {"details": {"capacity_l": cap, "liters": int(liters)}},
    )


def is_simulated(prov) -> bool:
    """Pipa de demo (sembrada, sin cuenta real de Clerk): acepta y entrega sola."""
    return bool(prov) and not str(prov.get("clerk_user_id") or "").startswith("user_")


def auto_accept(conn, order_id: int, prov) -> None:
    """Las pipas simuladas firman en automático la versión vigente del pedido."""
    if is_simulated(prov):
        conn.execute(
            "UPDATE orders SET provider_accepted_version = version WHERE id = %s", (order_id,)
        )


def json_field(v):
    if isinstance(v, str):
        try:
            return json.loads(v)
        except ValueError:
            return None
    return v


def motion(p) -> tuple:
    """(route, period_s, phase) de la pipa; si faltan, se generan de forma determinista."""
    route = json_field(p.get("route"))
    if not route or len(route) < 2:
        if p.get("base_lat") is not None and p.get("base_lng") is not None:
            lat, lng = p["base_lat"], p["base_lng"]
        else:
            lat, lng = fleet.zone_center(p.get("zone"))
        route = fleet.generate_route(lat, lng, int(p["id"]))
    period = p.get("period_s") or fleet.DEFAULT_PERIOD_S
    phase = p.get("phase")
    if phase is None:
        phase = (int(p["id"]) * 0.137) % 1.0
    return route, period, phase


def active_trips(conn) -> dict:
    """provider_id -> pedido fondeado y despachado más reciente."""
    rows = conn.execute(
        """SELECT DISTINCT ON (provider_id) * FROM orders
            WHERE status = 'funded' AND dispatched_at IS NOT NULL AND provider_id IS NOT NULL
            ORDER BY provider_id, dispatched_at DESC"""
    ).fetchall()
    return {r["provider_id"]: r for r in rows}


def trip_position(order, t):
    a = json_field(order["dispatched_from"]) or {}
    a = (a.get("lat"), a.get("lng"))
    if a[0] is None:
        return None
    b = (order["lat"], order["lng"]) if order["lat"] is not None and order["lng"] is not None else a
    k = fleet.trip_progress(order["dispatched_at"].timestamp(), t)
    return fleet.lerp_point(a, b, k)


def is_penalized(p, t) -> bool:
    """¿Tiene un castigo vigente (penalty_until > t)?"""
    until = p.get("penalty_until")
    return bool(until and until.timestamp() > t)


def is_excluded(p, t) -> bool:
    """Con 3 o más strikes y castigo vigente la pipa no sale en cotizaciones ni ofertas."""
    return (p.get("strikes") or 0) >= 3 and is_penalized(p, t)


def effective_tier(p, t) -> str:
    """Nivel efectivo: 'observacion' mientras dure el castigo."""
    if is_penalized(p, t):
        return "observacion"
    return fleet.tier_for(p["rating_avg"], p["rating_count"])


def parse_water_filter(v):
    """Valor opcional de ?water_type= / body. None si no viene; 400 si es inválido."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    w = fleet.norm_water(v)
    if w is None:
        raise ApiError(400, "invalid_water_type", "water_type debe ser 'potable' o 'tratada'")
    return w


def require_water_match(order_water, p) -> None:
    """409 water_type_mismatch si la pipa vende otro tipo de agua que el pedido."""
    if not fleet.water_ok(order_water, p):
        raise ApiError(409, "water_type_mismatch",
                       f"{p['name']} vende {fleet.WATER_LABELS[fleet.effective_water(p)].lower()} y tu pedido "
                       f"es de {fleet.WATER_LABELS[order_water].lower()}.",
                       {"details": {"order_water_type": order_water,
                                    "provider_water_type": fleet.effective_water(p)}})


def provider_brief(p, t=None) -> dict:
    """ProviderBrief (API_V2.md §2)."""
    t = fleet.now() if t is None else t
    count = p["rating_count"] or 0
    return {
        "id": p["id"], "name": p["name"], "driver": p["driver_name"], "plate": p["plate"],
        "rating": num(p["rating_avg"]) or 0, "rating_count": count,
        "tier": effective_tier(p, t), "is_new": count == 0, "penalized": is_penalized(p, t),
        "water_type": fleet.effective_water(p),
    }


def provider_view(p, trip, t) -> dict:
    """Estado de una pipa en el instante t (posición, estado, nivel)."""
    route, period, phase = motion(p)
    tier = effective_tier(p, t)
    pos = None
    if trip is not None:
        status = "en_servicio"
        pos = trip_position(trip, t)
    elif not fleet.is_open(p["work_days"], p["work_hours"], t):
        status = "fuera_de_horario"
    else:
        status = "disponible"
    if pos is None and status == "fuera_de_horario":
        # Pipa cerrada: estacionada en un punto fijo de su ruta (no depende del reloj).
        pos = fleet.position_at_fraction(route, phase)
    if pos is None:
        pos = fleet.truck_position(route, period, phase, t)
    return {"route": route, "period_s": period, "phase": phase, "tier": tier,
            "penalized": is_penalized(p, t), "status": status, "lat": pos[0], "lng": pos[1]}


def quote_for(p, view, liters, lat, lng, weather=None) -> dict:
    """Cotización de una pipa. `weather` es el clima del punto; solo se aplica al agua si la
    pipa tiene weather_auto (si no, se le muestra al cliente como "Precio fijo")."""
    if weather is None:
        weather = weather_service.get_weather(lat, lng)
    pw = weather_service.for_provider(weather, p)
    dist = fleet.haversine_km(view["lat"], view["lng"], lat, lng)
    q = fleet.compute_quote(liters, dist, p["price_per_1000"], p["price_per_km"],
                            p["fixed_fee"], p["min_total"], view["tier"], pw["factor"])
    water = Decimal(str(q["breakdown"]["water"])) + q["weather_adj"]
    count = p["rating_count"] or 0
    return {
        "provider_id": p["id"], "name": p["name"], "driver": p["driver_name"], "plate": p["plate"],
        "rating": num(p["rating_avg"]) or 0, "rating_count": count,
        "capacity_l": p["capacity_l"], "water_type": fleet.effective_water(p),
        "tier": view["tier"], "is_new": count == 0, "penalized": view.get("penalized", False),
        "lat": round(view["lat"], 6), "lng": round(view["lng"], 6),
        "distance_km": round(dist, 2), "eta_min": fleet.eta_min(dist),
        "breakdown": {**q["breakdown"], "weather_adj": num(q["weather_adj"])},
        "weather": pw, "taxes": tax_service.taxes_breakdown(q["total"], water),
        "total": num(q["total"]), "_total": q["total"],
    }


def dispatch_order(conn, order, t) -> None:
    """Fija dispatched_at / dispatched_from si el pedido ya puede salir."""
    sched = order["scheduled_at"].timestamp() if order["scheduled_at"] else None
    disp = order["dispatched_at"].timestamp() if order["dispatched_at"] else None
    if order["provider_id"] is None or not fleet.should_dispatch(order["status"], disp, sched, t):
        return
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
    route, period, phase = motion(p)
    lat, lng = fleet.truck_position(route, period, phase, t)
    conn.execute(
        """UPDATE orders SET dispatched_at = to_timestamp(%s), dispatched_from = %s::jsonb
            WHERE id = %s""",
        (t, json.dumps({"lat": lat, "lng": lng}), order["id"]),
    )


def maybe_dispatch(conn, order_id: int, t: float | None = None) -> None:
    t = fleet.now() if t is None else t
    order = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()
    if order:
        dispatch_order(conn, order, t)


def dispatch_due(conn, t) -> None:
    rows = conn.execute(
        """SELECT * FROM orders WHERE status = 'funded' AND dispatched_at IS NULL
                                  AND provider_id IS NOT NULL"""
    ).fetchall()
    for o in rows:
        dispatch_order(conn, o, t)


def availability(p, view, t) -> dict:
    """Cuándo puede entregar la pipa: abierta ahora, más tarde hoy o en otro día (hora de CDMX).
    `next_open_at` es None si ya está abierta."""
    if view["status"] != "fuera_de_horario":
        return {"open_now": True, "available_today": True, "next_open_at": None}
    nxt = fleet.next_open(p["work_days"], p["work_hours"], t)
    if nxt is None:
        return {"open_now": False, "available_today": False, "next_open_at": None}
    today = datetime.fromtimestamp(t, fleet.MX_TZ).date()
    return {"open_now": False,
            "available_today": datetime.fromtimestamp(nxt, fleet.MX_TZ).date() == today,
            "next_open_at": datetime.fromtimestamp(nxt, fleet.MX_TZ).isoformat()}


SCHED_MAX_S = 7 * 86400   # una entrega agendada se pide con máximo 7 días de anticipación


SCHED_MIN_S = 3600        # y con al menos 1 hora de anticipación
BOOKING_S = 2 * 3600      # ventana de una entrega: 2 h desde la hora agendada (o desde que sale, si es
                          # "lo antes posible"): trayecto + descarga + regreso. Dos entregas de la misma
                          # pipa no pueden traslaparse (ventanas [inicio, inicio + BOOKING_S)).
BOOKING_STATUSES = ("accepted", "funded")   # compromisos firmes; "offered" cuenta solo si la pipa ya aceptó (ver load_bookings)


def parse_scheduled(raw, t):
    """`scheduled_at` / `at` del cliente -> timestamp, o None si viene vacío (= lo antes posible).
    400 invalid_scheduled_at si no es ISO, ya pasó o falta menos de 1 hora."""
    if raw in (None, ""):
        return None
    ts = fleet.parse_iso(raw)
    if ts is None or ts < t + SCHED_MIN_S:
        raise ApiError(400, "invalid_scheduled_at",
                       "La hora de entrega debe ser dentro de al menos 1 hora a partir de ahora: elige una hora que aún no pase")
    return ts


def load_bookings(conn, t, provider_ids=None) -> dict:
    """provider_id -> [(inicio, fin, order_id)] de las entregas COMPROMETIDAS que aún no terminan a la hora t.
    Solo bloquean a la pipa los pedidos que ella ya aceptó (offered con provider_accepted_version = version)
    o que ya firmó el cliente / están fondeados o en camino (accepted/funded). Las solicitudes pendientes
    (offered sin aceptar, borradores dirigidos) NO bloquean: el pipero decide, y al aceptar se valida el
    traslape (409 provider_busy). Inicio = hora agendada; si es "lo antes posible", cuándo salió la pipa o,
    si aún no sale, cuándo la aceptó (updated_at; en pipas de demo, que aceptan al crearse, created_at)."""
    rows = conn.execute(
        """SELECT o.id, o.provider_id AS pid,
                  EXTRACT(EPOCH FROM COALESCE(o.scheduled_at, o.dispatched_at,
                      CASE WHEN COALESCE(p.clerk_user_id, '') LIKE 'user\\_%%'
                           THEN GREATEST(o.created_at, o.updated_at) ELSE o.created_at END)) AS start_ts
             FROM orders o JOIN providers p ON p.id = o.provider_id
            WHERE o.provider_id IS NOT NULL
              AND (o.status = ANY(%s)
                   OR (o.status = 'offered' AND o.provider_accepted_version = o.version))""",
        (list(BOOKING_STATUSES),),
    ).fetchall()
    out = {}
    for r in rows:
        if provider_ids is not None and r["pid"] not in provider_ids:
            continue
        s0 = float(r["start_ts"])
        if s0 + BOOKING_S <= t:
            continue
        out.setdefault(r["pid"], []).append((s0, s0 + BOOKING_S, r["id"]))
    return out


def busy_now(bookings_of_provider, t) -> bool:
    """¿La pipa tiene una entrega comprometida en curso en el instante t?"""
    return any(a <= t < b for a, b, _ in (bookings_of_provider or []))


def overlaps(bookings_of_provider, start, exclude_order_id=None) -> bool:
    """¿La ventana [start, start + BOOKING_S) se traslapa con alguna entrega de la pipa?"""
    end = start + BOOKING_S
    return any(a < end and start < b for a, b, oid in (bookings_of_provider or [])
               if oid != exclude_order_id)


def require_free(conn, provider_id, start, t, exclude_order_id=None) -> None:
    """409 provider_busy si la pipa ya tiene una entrega que se traslapa con la hora `start`."""
    if overlaps(load_bookings(conn, t, {provider_id}).get(provider_id), start, exclude_order_id):
        raise ApiError(409, "provider_busy",
                       "La pipa ya tiene una entrega a esa hora; elige otro horario.")


def check_schedule(prov, sched_ts, t, conn=None, exclude_order_id=None) -> None:
    """Valida la hora que el cliente propone para una entrega agendada con `prov` (fila de providers):
    futura, dentro de los próximos 7 días, dentro de los días y horas en que trabaja la pipa y, si se
    pasa `conn`, sin traslapar otra entrega de la pipa (409 provider_busy).
    409 con un mensaje claro si no; devuelve None si todo está bien."""
    if sched_ts <= t:
        raise ApiError(409, "scheduled_in_past", "Esa hora ya pasó. Elige una hora futura para la entrega.")
    if sched_ts > t + SCHED_MAX_S:
        raise ApiError(409, "scheduled_too_far", "Solo se puede agendar dentro de los próximos 7 días.")
    if not fleet.is_open(prov["work_days"], prov["work_hours"], sched_ts):
        nxt = fleet.next_open(prov["work_days"], prov["work_hours"], sched_ts)
        nxt_iso = datetime.fromtimestamp(nxt, fleet.MX_TZ).isoformat() if nxt else None
        raise ApiError(409, "provider_unavailable",
                       f"{prov['name']} no atiende a esa hora. Elige un día y hora dentro de su horario.",
                       {"details": {"next_open_at": nxt_iso}})
    if conn is not None and prov.get("id") is not None:
        require_free(conn, prov["id"], sched_ts, t, exclude_order_id)


QUOTE_RANGE_KM = 60.0   # solo se cotizan pipas a esta distancia o menos del punto de entrega (el país es grande)


def in_range(view, lat, lng) -> bool:
    """¿La pipa (en su posición actual) está a QUOTE_RANGE_KM o menos del punto de entrega?"""
    return fleet.haversine_km(view["lat"], view["lng"], lat, lng) <= QUOTE_RANGE_KM


def build_quotes(conn, liters, lat, lng, t, only_provider=None, weather=None, water_type=None,
                 include_later=False, at=None, check_busy=False) -> list:
    """Cotizaciones por tarifa. Con include_later=True también salen las pipas fuera de horario,
    con `open_now`, `available_today` y `next_open_at` (por defecto se omiten, como siempre).

    Con `at` (timestamp de la entrega) solo salen las pipas en horario a esa hora y, con
    check_busy=True, sin otra entrega que se traslape. `at=t` es "lo antes posible"."""
    if weather is None:
        weather = weather_service.get_weather(lat, lng)
    providers = conn.execute(
        "SELECT * FROM providers WHERE active AND onboarding_completed_at IS NOT NULL AND capacity_l >= %s ORDER BY id", (liters,)
    ).fetchall()
    trips = active_trips(conn)
    suspended = settlement_service.suspended_ids(conn, t)   # adeudo vencido con la plataforma
    booked = load_bookings(conn, t) if (at is not None and check_busy) else {}
    out = []
    for p in providers:
        if only_provider is not None and p["id"] != only_provider:
            continue
        if not fleet.water_ok(water_type, p):
            continue
        if is_excluded(p, t) or p["id"] in suspended:
            continue
        v = provider_view(p, trips.get(p["id"]), t)
        if not in_range(v, lat, lng):
            continue
        if at is not None:
            if not fleet.is_open(p["work_days"], p["work_hours"], at):
                continue
            if check_busy and overlaps(booked.get(p["id"]), at):
                continue
        av = availability(p, v, t)
        if at is None and v["status"] == "fuera_de_horario" and not (include_later and av["next_open_at"]):
            continue
        item = {**quote_for(p, v, liters, lat, lng, weather), **av}
        if include_later:
            # Tramos de los próximos 7 días en que la pipa trabaja: el cliente propone la hora ahí dentro.
            item["open_windows"] = [
                {"start": datetime.fromtimestamp(a, fleet.MX_TZ).isoformat(),
                 "end": datetime.fromtimestamp(b, fleet.MX_TZ).isoformat()}
                for a, b in fleet.open_windows(p["work_days"], p["work_hours"], t)]
        out.append(item)
    out.sort(key=lambda q: (fleet.tier_rank(q["tier"]), q["_total"], q["eta_min"]))
    for q in out:
        q.pop("_total")
    return out


ALT_MAX = 4   # cuántos horarios alternativos se sugieren


def quote_slots(conn, liters, lat, lng, t, at, water_type=None) -> dict:
    """Para el filtro de horario de /api/quotes: cuántas pipas cercanas (agua, capacidad, rango, sin
    castigo) NO pueden a la hora `at` (None = lo antes posible) y los horarios cercanos con más
    opciones: [{"at": ISO | None, "count": n}] (None = lo antes posible). Primero "lo antes posible"
    (si alguien puede ahora), luego, por cada uno de los próximos días, la primera hora (de 30 min,
    desde dentro de 1 h) con al menos una pipa libre."""
    providers = conn.execute(
        "SELECT * FROM providers WHERE active AND onboarding_completed_at IS NOT NULL AND capacity_l >= %s ORDER BY id",
        (liters,)).fetchall()
    trips = active_trips(conn)
    suspended = settlement_service.suspended_ids(conn, t)
    booked = load_bookings(conn, t)
    near = []
    for p in providers:
        if not fleet.water_ok(water_type, p) or is_excluded(p, t) or p["id"] in suspended:
            continue
        if in_range(provider_view(p, trips.get(p["id"]), t), lat, lng):
            near.append(p)

    def free(p, ts):
        return fleet.is_open(p["work_days"], p["work_hours"], ts) and not overlaps(booked.get(p["id"]), ts)

    here = t if at is None else at
    unavailable = sum(1 for p in near if not free(p, here))
    alts = []
    if at is not None:
        n = sum(1 for p in near if free(p, t))
        if n:
            alts.append({"at": None, "count": n})
    step = 1800
    cur = -(-int(t + SCHED_MIN_S) // step) * step    # primer múltiplo de 30 min >= ahora + 1 h
    end = t + SCHED_MAX_S
    seen_days = set()
    while cur <= end and len(alts) < ALT_MAX:
        day = datetime.fromtimestamp(cur, fleet.MX_TZ).date()
        if day not in seen_days and (at is None or abs(cur - at) >= step):
            n = sum(1 for p in near if free(p, cur))
            if n:
                seen_days.add(day)
                alts.append({"at": datetime.fromtimestamp(cur, fleet.MX_TZ).isoformat(), "count": n})
        cur += step
    if at is None:
        alts = [a for a in alts if a["at"] is not None]
    return {"unavailable_count": unavailable, "alternatives": alts}


def build_too_small(conn, liters, lat, lng, t, weather=None, water_type=None) -> list:
    """Pipas activas, no excluidas y en horario a las que no les caben `liters`, con lo que
    cobrarían por llenar exactamente su capacidad. No afecta a build_quotes."""
    if weather is None:
        weather = weather_service.get_weather(lat, lng)
    providers = conn.execute(
        "SELECT * FROM providers WHERE active AND onboarding_completed_at IS NOT NULL AND capacity_l < %s ORDER BY capacity_l DESC, id",
        (liters,),
    ).fetchall()
    trips = active_trips(conn)
    suspended = settlement_service.suspended_ids(conn, t)
    out = []
    for p in providers:
        if is_excluded(p, t) or p["id"] in suspended or not fleet.water_ok(water_type, p):
            continue
        v = provider_view(p, trips.get(p["id"]), t)
        if v["status"] == "fuera_de_horario" or not in_range(v, lat, lng):
            continue
        q = quote_for(p, v, p["capacity_l"], lat, lng, weather)
        out.append({
            "provider_id": p["id"], "name": p["name"], "capacity_l": p["capacity_l"],
            "water_type": q["water_type"],
            "tier": q["tier"], "rating": q["rating"], "rating_count": q["rating_count"],
            "eta_min": q["eta_min"], "quote_for_capacity": q["total"],
        })
    return out


def record_adjustment(conn, order_id: int, from_liters, to_liters, from_total, to_total) -> None:
    """Guarda por qué cambió el total (litros y total anteriores vs. nuevos) para mostrarlo al usuario."""
    if from_total is None or to_total is None or from_liters is None or to_liters is None:
        return
    if int(from_liters) == int(to_liters) and Decimal(str(from_total)) == Decimal(str(to_total)):
        return
    conn.execute(
        "UPDATE orders SET total_adjustment = %s WHERE id = %s",
        (json.dumps({"from_liters": int(from_liters), "to_liters": int(to_liters),
                     "from_total": float(from_total), "to_total": float(to_total),
                     "at": datetime.now(timezone.utc).isoformat()}), order_id),
    )


def requote_direct(conn, order) -> None:
    """Un pedido directo ofrecido cambió de litros: se vuelve a cotizar con la misma pipa."""
    t = fleet.now()
    old_liters, old_total = order["liters_total"], order["total_price"]
    liters = conn.execute(
        "SELECT COALESCE(SUM(liters), 0) AS s FROM order_members WHERE order_id = %s", (order["id"],)
    ).fetchone()["s"]
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
    if liters > p["capacity_l"]:
        raise capacity_error(p, liters)
    v = provider_view(p, active_trips(conn).get(p["id"]), t)
    q = quote_for(p, v, liters, order["lat"] or v["lat"], order["lng"] or v["lng"])
    total = money(q["total"])
    conn.execute(
        # Si el máximo era el total por defecto (nadie lo fijó), sigue al nuevo total.
        """UPDATE orders SET version = version + 1, total_price = %s, provider_accepted_version = NULL,
                             max_budget = CASE WHEN max_budget = total_price THEN %s ELSE max_budget END,
                             liters_total = %s, updated_at = now() WHERE id = %s""",
        (total, total, liters, order["id"]),
    )
    members = conn.execute(
        "SELECT id, liters FROM order_members WHERE order_id = %s ORDER BY id", (order["id"],)
    ).fetchall()
    conn.execute("UPDATE order_members SET accepted_version = NULL WHERE order_id = %s", (order["id"],))
    for mid, share in split(total, members).items():
        conn.execute("UPDATE order_members SET share = %s WHERE id = %s", (share, mid))
    nxt = conn.execute(
        "SELECT COALESCE(MAX(round), 0) + 1 AS n FROM negotiation_log WHERE order_id = %s", (order["id"],)
    ).fetchone()["n"]
    conn.execute(
        """INSERT INTO negotiation_log (order_id, provider_id, round, offer, message)
           VALUES (%s, %s, %s, %s, %s)""",
        (order["id"], p["id"], nxt, total,
         f"Pedido actualizado a {liters:,} L con {p['name']}: total ${total:,.2f}"),
    )
    record_adjustment(conn, order["id"], old_liters, liters, old_total, total)
    auto_accept(conn, order["id"], p)

