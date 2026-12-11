"""Oferta propia del cliente, estilo DiDi (API_V2.md §4): el cliente propone un precio y las
pipas pujan; él elige. Las pipas sembradas (demo) pujan solas de forma perezosa y determinista
cuando el cliente consulta las pujas.
"""

import statistics
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from core.errors import ApiError
from core.utils import money, new_invite_code, num, split
from services import fleet_logic as fleet
from services import weather_service
from services.fleet_service import (active_trips, auto_accept, build_quotes, is_excluded,
                                    is_simulated, provider_brief, provider_view, quote_for)

MIN_RATIO = Decimal("0.5")        # oferta mínima: 50 % de la cotización más barata
SIM_MAX_BIDS = 4
SIM_RANGE_KM = 25.0
SIM_BASE_S, SIM_STEP_S = 3, 4     # la pipa i puja a los 3 + 4*i segundos
SIM_ACCEPT_RATIO = Decimal("0.92")
SIM_COUNTER_RATIO = Decimal("0.97")


def order_point(order):
    if order["lat"] is not None and order["lng"] is not None:
        return order["lat"], order["lng"]
    return fleet.zone_center(order["zone"])


def _window_text(sched_ts):
    if sched_ts is None:
        return "lo antes posible"
    return datetime.fromtimestamp(sched_ts, fleet.MX_TZ).strftime("%d/%m %H:%M")


# ---------------------------------------------------------------- crear
def create_bid_order(conn, household_id, liters, lat, lng, address, offer_total, sched_ts, t) -> int:
    quotes = build_quotes(conn, liters, lat, lng, t)
    if quotes:
        cheapest = min(Decimal(str(q["total"])) for q in quotes)
        floor = money(cheapest * MIN_RATIO)
        if offer_total < floor:
            raise ApiError(
                400, "offer_too_low",
                f"Tu oferta es muy baja: la cotización más barata es ${cheapest:,.2f}. "
                f"Ofrece al menos ${floor:,.2f}.",
                {"details": {"min_suggested": num(floor), "cheapest": num(cheapest)}},
            )
    sched_sql = "to_timestamp(%s)" if sched_ts is not None else "%s"
    order_id = None
    for _ in range(8):
        row = conn.execute(
            f"""INSERT INTO orders (organizer_id, raw_text, liters_total, time_window, max_budget,
                                    status, version, invite_code, lat, lng, address, scheduled_at,
                                    mode, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, 'draft', 0, %s, %s, %s, %s, {sched_sql}, 'bid',
                        to_timestamp(%s), to_timestamp(%s))
                ON CONFLICT (invite_code) DO NOTHING RETURNING id""",
            (household_id, f"Oferta propia: {liters:,} L por ${offer_total:,.2f}", liters,
             _window_text(sched_ts), offer_total, new_invite_code(), lat, lng, address, sched_ts,
             t, t),
        ).fetchone()
        if row:
            order_id = row["id"]
            break
    if order_id is None:
        raise ApiError(500, "invite_code_failed", "No se pudo generar el código de invitación")
    conn.execute(
        "INSERT INTO order_members (order_id, household_id, liters) VALUES (%s, %s, %s)",
        (order_id, household_id, liters),
    )
    return order_id


# ---------------------------------------------------------------- pipas simuladas
def _round10(x: Decimal) -> Decimal:
    return max(Decimal("10"), (x / 10).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * 10)


def _simulated_candidates(conn, order, t):
    """Pipas sembradas que pujan: abiertas, con capacidad y a 25 km o menos, de la más cercana
    a la más lejana (la posición es la del momento en que se creó la orden: determinista)."""
    created = order["created_at"].timestamp()
    lat, lng = order_point(order)
    rows = conn.execute(
        "SELECT * FROM providers WHERE active AND capacity_l >= %s ORDER BY id",
        (order["liters_total"],),
    ).fetchall()
    out = []
    for p in rows:
        if not is_simulated(p) or is_excluded(p, t):
            continue
        v = provider_view(p, None, created)
        if v["status"] == "fuera_de_horario":
            continue
        dist = fleet.haversine_km(v["lat"], v["lng"], lat, lng)
        if dist <= SIM_RANGE_KM:
            out.append((dist, p["id"], p, v))
    out.sort(key=lambda c: (c[0], c[1]))
    return out[:SIM_MAX_BIDS]


def ensure_simulated(conn, order, t) -> None:
    if order["status"] != "draft" or order["max_budget"] is None:
        return
    created = order["created_at"].timestamp()
    elapsed = t - created
    if elapsed < SIM_BASE_S:
        return
    lat, lng = order_point(order)
    weather = weather_service.get_weather(lat, lng)
    offer = Decimal(str(order["max_budget"]))
    for i, (_, _, p, v) in enumerate(_simulated_candidates(conn, order, t)):
        at = SIM_BASE_S + SIM_STEP_S * i
        if elapsed < at:
            break
        quote = quote_for(p, v, order["liters_total"], lat, lng, weather)["_total"]
        if offer >= quote * SIM_ACCEPT_RATIO:
            kind, total = "accept", money(offer)
        else:
            kind, total = "counter", money(_round10(quote * SIM_COUNTER_RATIO))
        conn.execute(
            """INSERT INTO bids (order_id, provider_id, total, kind, created_at)
               VALUES (%s, %s, %s, %s, to_timestamp(%s)) ON CONFLICT (order_id, provider_id) DO NOTHING""",
            (order["id"], p["id"], total, kind, created + at),
        )


# ---------------------------------------------------------------- consulta
def list_bids(conn, order, t) -> dict:
    ensure_simulated(conn, order, t)
    lat, lng = order_point(order)
    rows = conn.execute("SELECT * FROM bids WHERE order_id = %s", (order["id"],)).fetchall()
    trips = active_trips(conn)
    created = order["created_at"].timestamp()
    bids = []
    for b in rows:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (b["provider_id"],)).fetchone()
        v = provider_view(p, None, created) if is_simulated(p) else \
            provider_view(p, trips.get(p["id"]), t)
        dist = fleet.haversine_km(v["lat"], v["lng"], lat, lng)
        bids.append({
            "id": b["id"], "provider": provider_brief(p, t), "total": num(b["total"]),
            "kind": b["kind"], "distance_km": round(dist, 2), "eta_min": fleet.eta_min(dist),
            "status": b["status"], "created_at": b["created_at"].isoformat(),
        })
    bids.sort(key=lambda x: (x["total"], x["eta_min"], x["id"]))
    totals = [q["total"] for q in build_quotes(conn, order["liters_total"], lat, lng, t)]
    suggested = {"low": min(totals), "median": num(money(statistics.median(totals)))} if totals \
        else {"low": None, "median": None}
    return {"offer_total": num(order["max_budget"]), "status": order["status"],
            "suggested": suggested, "bids": bids}


def open_count(conn, order_id) -> int:
    return conn.execute(
        "SELECT COUNT(*) AS n FROM bids WHERE order_id = %s AND status = 'open'", (order_id,)
    ).fetchone()["n"]


def my_bid(conn, order_id, provider_id):
    b = conn.execute(
        "SELECT total, kind, status FROM bids WHERE order_id = %s AND provider_id = %s",
        (order_id, provider_id),
    ).fetchone()
    return {"total": num(b["total"]), "kind": b["kind"], "status": b["status"]} if b else None


# ---------------------------------------------------------------- puja de una pipa real
def place_provider_bid(conn, order, p, total, t) -> dict:
    if order["status"] != "draft":
        raise ApiError(409, "request_taken", "Esta solicitud ya la tomó otra pipa o se canceló")
    if is_excluded(p, t):
        raise ApiError(403, "provider_penalized",
                       "Tu pipa está suspendida de cotizaciones y ofertas por tus strikes")
    if order["liters_total"] > p["capacity_l"]:
        raise ApiError(409, "capacity_exceeded", "Tu pipa no tiene capacidad para esos litros")
    client_offer = money(order["max_budget"])
    total = client_offer if total is None else money(total)
    kind = "accept" if total == client_offer else "counter"
    b = conn.execute(
        """INSERT INTO bids (order_id, provider_id, total, kind) VALUES (%s, %s, %s, %s)
           ON CONFLICT (order_id, provider_id)
           DO UPDATE SET total = EXCLUDED.total, kind = EXCLUDED.kind, status = 'open'
           RETURNING id, total, kind, status, created_at""",
        (order["id"], p["id"], total, kind),
    ).fetchone()
    return {"id": b["id"], "total": num(b["total"]), "kind": b["kind"], "status": b["status"],
            "created_at": b["created_at"].isoformat()}


# ---------------------------------------------------------------- elegir
def choose(conn, order, bid_id) -> None:
    if order["mode"] != "bid":
        raise ApiError(409, "not_a_bid_order", "Esta orden no es de oferta propia")
    if order["status"] != "draft":
        raise ApiError(409, "order_not_editable",
                       f"La orden está en estado '{order['status']}' y ya no se puede modificar")
    bid = conn.execute(
        "SELECT * FROM bids WHERE id = %s AND order_id = %s", (bid_id, order["id"])
    ).fetchone()
    if not bid:
        raise ApiError(404, "bid_not_found", "No existe esa puja")
    if bid["status"] != "open":
        raise ApiError(409, "bid_not_open", "Esa puja ya no está disponible")
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (bid["provider_id"],)).fetchone()
    if order["liters_total"] > p["capacity_l"]:
        raise ApiError(409, "capacity_exceeded", "La pipa elegida no tiene capacidad para esos litros")
    total = money(bid["total"])
    conn.execute(
        """UPDATE orders SET status = 'offered', provider_id = %s, total_price = %s,
                             version = version + 1, provider_accepted_version = version + 1,
                             updated_at = now()
            WHERE id = %s""",
        (p["id"], total, order["id"]),
    )
    _reshare(conn, order["id"], total)
    conn.execute("UPDATE bids SET status = CASE WHEN id = %s THEN 'chosen' ELSE 'rejected' END "
                 "WHERE order_id = %s", (bid_id, order["id"]))
    _log(conn, order["id"], p, total, f"Elegiste la oferta de {p['name']}: total ${total:,.2f}")


def _reshare(conn, order_id, total) -> None:
    members = conn.execute(
        "SELECT id, liters FROM order_members WHERE order_id = %s ORDER BY id", (order_id,)
    ).fetchall()
    conn.execute("UPDATE order_members SET accepted_version = NULL WHERE order_id = %s", (order_id,))
    for mid, share in split(total, members).items():
        conn.execute("UPDATE order_members SET share = %s WHERE id = %s", (share, mid))


def _log(conn, order_id, p, total, message) -> None:
    nxt = conn.execute(
        "SELECT COALESCE(MAX(round), 0) + 1 AS n FROM negotiation_log WHERE order_id = %s", (order_id,)
    ).fetchone()["n"]
    conn.execute(
        """INSERT INTO negotiation_log (order_id, provider_id, round, offer, message)
           VALUES (%s, %s, %s, %s, %s)""",
        (order_id, p["id"], nxt, total, message),
    )


# ---------------------------------------------------------------- cambio de litros
def liters_changed(conn, order) -> None:
    """Un miembro (o el organizador) cambió litros en una orden de oferta propia.

    Los litros ya están actualizados en order_members. Sin pipa elegida: el presupuesto se
    escala en proporción y las pujas abiertas se borran. Con pipa elegida: el total se escala
    y la pipa debe volver a aceptar (las simuladas aceptan solas)."""
    new = conn.execute(
        "SELECT COALESCE(SUM(liters), 0) AS s FROM order_members WHERE order_id = %s", (order["id"],)
    ).fetchone()["s"]
    old = order["liters_total"]
    if not old or not new or new == old:
        return
    ratio = Decimal(new) / Decimal(old)
    if order["provider_id"] is None:
        conn.execute(
            """UPDATE orders SET max_budget = %s, liters_total = %s, updated_at = now() WHERE id = %s""",
            (money(order["max_budget"] * ratio) if order["max_budget"] is not None else None,
             new, order["id"]),
        )
        conn.execute("DELETE FROM bids WHERE order_id = %s AND status = 'open'", (order["id"],))
        return
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
    if new > p["capacity_l"]:
        raise ApiError(409, "capacity_exceeded", "La pipa elegida no tiene capacidad para esos litros")
    total = money(order["total_price"] * ratio)
    conn.execute(
        """UPDATE orders SET version = version + 1, total_price = %s, provider_accepted_version = NULL,
                             liters_total = %s, updated_at = now() WHERE id = %s""",
        (total, new, order["id"]),
    )
    conn.execute("UPDATE bids SET total = %s WHERE order_id = %s AND status = 'chosen'",
                 (total, order["id"]))
    _reshare(conn, order["id"], total)
    _log(conn, order["id"], p, total, f"Pedido actualizado a {new:,} L con {p['name']}: total ${total:,.2f}")
    auto_accept(conn, order["id"], p)
