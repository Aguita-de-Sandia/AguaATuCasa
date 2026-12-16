"""Oferta propia del cliente, estilo DiDi (API_V2.md §4): el cliente propone un precio y las
pipas pujan; él elige. Las pipas sembradas (demo) pujan solas de forma perezosa y determinista
cuando el cliente consulta las pujas.
"""

import statistics
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from core import config
from core.errors import ApiError
from core.utils import money, new_invite_code, num, split
from services import contract_service
from services import fleet_logic as fleet
from services import settlement_service, weather_service
from services.fleet_service import (active_trips, check_schedule, load_bookings, overlaps, require_free, auto_accept, record_adjustment, build_quotes, capacity_error,
                                    is_excluded,
                                    is_simulated, provider_brief, provider_view, quote_for,
                                    require_water_match)

MIN_RATIO = Decimal("0.5")        # oferta mínima: 50 % de la cotización más barata
SIM_MAX_BIDS = 4
SIM_RANGE_KM = 25.0
SIM_FALLBACK_KM = 60.0            # en el demo, si hay pocas pipas cerca, responden las más cercanas hasta aquí
SIM_MIN_STRICT = 3                # con menos de 3 candidatas "estrictas" se completa con las cercanas
SIM_BASE_S, SIM_STEP_S = 3, 4     # la pipa i puja a los 3 + 4*i segundos
SIM_ACCEPT_RATIO = Decimal("0.92")   # oferta >= 92 % de su tarifa: acepta
SIM_REJECT_BELOW = Decimal("0.70")   # oferta < 70 % de su tarifa: rechaza; entre 70 y 92 %: contraoferta
DEMO_AUTO_ANSWER_S = 20           # pipa con cuenta real, en demo: responde sola a los 20 s
ADVICE_AFTER_S = 180              # si en 3 min nadie acepta tu precio, el agente te aconseja


def order_point(order):
    if order["lat"] is not None and order["lng"] is not None:
        return order["lat"], order["lng"]
    return fleet.zone_center(order["zone"])


def _window_text(sched_ts):
    if sched_ts is None:
        return "lo antes posible"
    return datetime.fromtimestamp(sched_ts, fleet.MX_TZ).strftime("%d/%m %H:%M")


# ---------------------------------------------------------------- crear
def create_bid_order(conn, household_id, liters, lat, lng, address, offer_total, sched_ts, t,
                     water_type=None, funding_hours=None, provider_id=None) -> int:
    if provider_id is not None:
        _check_target(conn, household_id, provider_id, liters, water_type, t, sched_ts)
    quotes = build_quotes(conn, liters, lat, lng, t, water_type=water_type)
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
                                    mode, created_at, updated_at, offer_at, water_type,
                                    funding_hours, delivery_mode, target_provider_id)
                VALUES (%s, %s, %s, %s, %s, 'draft', 0, %s, %s, %s, %s, {sched_sql}, 'bid',
                        to_timestamp(%s), to_timestamp(%s), to_timestamp(%s), %s, %s, %s, %s)
                ON CONFLICT (invite_code) DO NOTHING RETURNING id""",
            (household_id, f"Oferta propia: {liters:,} L por ${offer_total:,.2f}", liters,
             _window_text(sched_ts), offer_total, new_invite_code(), lat, lng, address, sched_ts,
             t, t, t, water_type, funding_hours,
             "scheduled" if sched_ts is not None else "asap", provider_id),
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


def _check_target(conn, household_id, provider_id, liters, water_type, t, sched_ts=None) -> None:
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (provider_id,)).fetchone()
    if not p or not p["active"] or p["onboarding_completed_at"] is None:
        raise ApiError(404, "provider_not_found", "Esa pipa no está disponible")
    me = conn.execute("SELECT clerk_user_id FROM households WHERE id = %s", (household_id,)).fetchone()
    if me and p["clerk_user_id"] and p["clerk_user_id"] == me["clerk_user_id"]:
        raise ApiError(403, "own_provider", "No puedes ofertarle a tu propia pipa")
    if is_excluded(p, t) or p["id"] in settlement_service.suspended_ids(conn, t):
        raise ApiError(403, "provider_penalized", "Esa pipa no está recibiendo ofertas por ahora")
    require_water_match(water_type, p)
    if liters > p["capacity_l"]:
        raise capacity_error(p, liters)
    if sched_ts is not None:
        check_schedule(p, sched_ts, t, conn)      # horario de la pipa y sin traslapar otra entrega
    else:
        if not fleet.is_open(p["work_days"], p["work_hours"], t):
            raise ApiError(409, "provider_unavailable",
                           f"{p['name']} está fuera de horario. Elige para cuándo la quieres.")
        require_free(conn, p["id"], t, t)


# ---------------------------------------------------------------- pipas simuladas
def _round10(x: Decimal) -> Decimal:
    return max(Decimal("10"), (x / 10).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * 10)


def decide(offer: Decimal, quote: Decimal) -> tuple:
    """Respuesta de una pipa simulada a una oferta, según su tarifa (quote).

    >= 92 % de la tarifa -> ("accept", oferta); entre 70 % y 92 % -> ("counter", punto medio entre la
    oferta y la tarifa, a $10, nunca menos que la oferta); < 70 % -> ("reject", tarifa, motivo)."""
    offer, quote = Decimal(str(offer)), Decimal(str(quote))
    if offer >= quote * SIM_ACCEPT_RATIO:
        return "accept", money(offer), None
    if offer >= quote * SIM_REJECT_BELOW:
        mid = _round10((offer + quote) / 2)
        if mid < offer:
            mid = _round10_up(offer)
        return "counter", money(min(mid, _round10_up(quote))), None
    return "reject", money(quote), "Muy por debajo de su tarifa"


def _simulated_candidates(conn, order, t):
    """Pipas sembradas que responden, de la más cercana a la más lejana (la posición es la del
    momento en que se creó la orden: determinista).

    Estricto: abiertas, con capacidad, dentro de horario y a 25 km o menos. Si pasan menos de 3,
    se completa (hasta SIM_MAX_BIDS) con las más cercanas, hasta 60 km (siempre en horario a la hora de la entrega y sin otra entrega traslapada):
    en el demo siempre debe haber respuestas. La capacidad nunca se relaja (no hay multiviaje).
    Orden dirigida a una pipa: solo esa pipa, si es simulada."""
    created = order["created_at"].timestamp()
    lat, lng = order_point(order)
    target = order.get("target_provider_id")
    sched = order["scheduled_at"].timestamp() if order.get("scheduled_at") else None
    suspended = settlement_service.suspended_ids(conn, t)
    if target:
        rows = conn.execute("SELECT * FROM providers WHERE id = %s", (target,)).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM providers WHERE active AND onboarding_completed_at IS NOT NULL "
            "AND capacity_l >= %s ORDER BY id", (order["liters_total"],)).fetchall()
    booked = {} if target else load_bookings(conn, created)
    when = sched if sched is not None else created        # hora de la entrega (ahora si es ASAP)
    strict, loose = [], []
    for p in rows:
        if (not is_simulated(p) or is_excluded(p, t) or p["id"] in suspended
                or not fleet.water_ok(order.get("water_type"), p)):
            continue
        v = provider_view(p, None, created)
        dist = fleet.haversine_km(v["lat"], v["lng"], lat, lng)
        item = (dist, p["id"], p, v)
        if target:
            strict.append(item)
            continue
        # En horario a la hora de la entrega y sin otra entrega traslapada: siempre, también en el
        # relleno por distancia (una pipa cerrada o ocupada a esa hora no puja).
        if not fleet.is_open(p["work_days"], p["work_hours"], when) or overlaps(booked.get(p["id"]), when):
            continue
        if dist <= SIM_RANGE_KM:
            strict.append(item)
        elif dist <= SIM_FALLBACK_KM:
            loose.append(item)
    strict.sort(key=lambda c: (c[0], c[1]))
    loose.sort(key=lambda c: (c[0], c[1]))
    out = strict[:SIM_MAX_BIDS]
    if not target and len(out) < SIM_MIN_STRICT:
        out += loose[:SIM_MAX_BIDS - len(out)]
    out.sort(key=lambda c: (c[0], c[1]))
    return out


def offer_base(order) -> float:
    """Desde cuándo corre la oferta vigente (al subirla, las pipas demo vuelven a pujar)."""
    ts = order.get("offer_at") or order["created_at"]
    return ts.timestamp()


def ensure_simulated(conn, order, t) -> int:
    """Inserta (de forma perezosa y determinista) las respuestas de las pipas simuladas.
    Devuelve cuántas candidatas aún no responden."""
    if order["status"] != "draft" or order["max_budget"] is None:
        return 0
    created = offer_base(order)
    elapsed = t - created
    cands = _simulated_candidates(conn, order, t)
    have = {r["provider_id"] for r in conn.execute(
        "SELECT provider_id FROM bids WHERE order_id = %s", (order["id"],)).fetchall()}
    pending = sum(1 for c in cands if c[1] not in have)
    if elapsed < SIM_BASE_S:
        return pending
    lat, lng = order_point(order)
    weather = weather_service.get_weather(lat, lng)
    offer = Decimal(str(order["max_budget"]))
    for i, (_, _, p, v) in enumerate(cands):
        at = SIM_BASE_S + SIM_STEP_S * i
        if elapsed < at:
            break
        if p["id"] in have:
            continue
        quote = quote_for(p, v, order["liters_total"], lat, lng, weather)["_total"]
        kind, total, reason = decide(offer, quote)
        _insert_answer(conn, order, p["id"], total, kind, reason, created + at, quote)
        pending -= 1
    return pending


def _insert_answer(conn, order, provider_id, total, kind, reason, ts, quote) -> None:
    conn.execute(
        """INSERT INTO bids (order_id, provider_id, total, kind, status, reason, quote, created_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, to_timestamp(%s)) ON CONFLICT (order_id, provider_id) DO NOTHING""",
        (order["id"], provider_id, total, kind, "rejected" if kind == "reject" else "open", reason,
         money(quote), ts),
    )


def demo_auto_answer(conn, order, t) -> int:
    """Solo en demo (tope de cobro activo): la pipa con cuenta real a la que se dirigió la oferta
    responde sola a los 20 s con la misma lógica que las simuladas, para que nadie espere de más.
    Devuelve 1 si aún está pendiente de responder, 0 si ya respondió o no aplica."""
    target = order.get("target_provider_id")
    if not target or order["status"] != "draft" or order["max_budget"] is None:
        return 0
    if conn.execute("SELECT 1 FROM bids WHERE order_id = %s AND provider_id = %s",
                    (order["id"], target)).fetchone():
        return 0
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (target,)).fetchone()
    if not p or is_simulated(p):
        return 0
    if config.demo_charge_cap() is None:
        return 1          # producción: la pipa real responde cuando quiera
    base = offer_base(order)
    if t - base < DEMO_AUTO_ANSWER_S:
        return 1
    lat, lng = order_point(order)
    view = provider_view(p, active_trips(conn).get(p["id"]), t)
    quote = quote_for(p, view, order["liters_total"], lat, lng, weather_service.get_weather(lat, lng))["_total"]
    kind, total, reason = decide(Decimal(str(order["max_budget"])), quote)
    _insert_answer(conn, order, p["id"], total, kind, reason, base + DEMO_AUTO_ANSWER_S, quote)
    return 0


# ---------------------------------------------------------------- consulta
def list_bids(conn, order, t) -> dict:
    pending = ensure_simulated(conn, order, t) + demo_auto_answer(conn, order, t)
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
            "_quote": b.get("quote"),
            "id": b["id"], "provider": provider_brief(p, t), "total": num(b["total"]),
            "kind": b["kind"], "reason": b.get("reason"), "distance_km": round(dist, 2), "eta_min": fleet.eta_min(dist),
            "status": b["status"], "created_at": b["created_at"].isoformat(),
        })
    bids.sort(key=lambda x: (x["kind"] == "reject", x["total"], x["eta_min"], x["id"]))
    totals = [q["total"] for q in build_quotes(conn, order["liters_total"], lat, lng, t)]
    suggested = {"low": min(totals), "median": num(money(statistics.median(totals)))} if totals \
        else {"low": None, "median": None}
    out = {"offer_total": num(order["max_budget"]), "status": order["status"],
           "suggested": suggested, "bids": bids,
           "target_provider_id": order.get("target_provider_id"), "pending": pending,
           "target_provider": _target_brief(conn, order, t)}
    out.update(_guidance(conn, order, bids, totals, pending, t))
    out.update(_advice(conn, order, bids, t))
    for b in bids:
        b.pop("_quote", None)
    return out


def _target_brief(conn, order, t):
    if not order.get("target_provider_id"):
        return None
    p = conn.execute("SELECT * FROM providers WHERE id = %s", (order["target_provider_id"],)).fetchone()
    return {"id": p["id"], "name": p["name"]} if p else None


def _guidance(conn, order, bids, totals, pending, t) -> dict:
    """Qué hacer cuando nadie quiere el precio: todas rechazaron (o el cliente rechazó las
    contraofertas), el precio que el agente recomienda y, si ninguna pipa carga los litros, el máximo."""
    if order["status"] != "draft":
        return {"all_rejected": False, "recommended_offer": None, "no_capacity": None}
    offer = Decimal(str(order["max_budget"]))
    refs = [Decimal(str(b["_quote"])) for b in bids if b.get("_quote") is not None]
    base = min(refs) if refs else (min(Decimal(str(x)) for x in totals) if totals else None)
    rec = _round10_up(base * SIM_ACCEPT_RATIO) if base is not None else _round10_up(offer * Decimal("1.15"))
    rec = max(rec, _round10_up(offer + 10))
    all_rejected = bool(bids) and pending == 0 and not any(b["status"] == "open" for b in bids)
    no_capacity = None
    if not bids and pending == 0 and not order.get("target_provider_id"):
        row = conn.execute(
            "SELECT MAX(capacity_l) AS m FROM providers WHERE active AND onboarding_completed_at IS NOT NULL").fetchone()
        mx = row["m"] if row else None
        if mx and order["liters_total"] > mx:
            no_capacity = {"max_liters": int(mx), "liters": int(order["liters_total"])}
    return {"all_rejected": all_rejected, "recommended_offer": num(rec), "no_capacity": no_capacity}


# ---------------------------------------------------------------- consejo del agente
def _round10_up(x: Decimal) -> Decimal:
    return max(Decimal("10"), (x / 10).to_integral_value(rounding="ROUND_CEILING") * 10)


def _advice(conn, order, bids, t) -> dict:
    """Si en 3 minutos ninguna pipa aceptó el precio del cliente, el agente le dice cuánto
    ofrecer para que lo acepten y cómo pagar menos sin subir la oferta."""
    base = offer_base(order)
    elapsed = max(0, int(t - base))
    meta = {"offer_at": datetime.fromtimestamp(base, fleet.MX_TZ).isoformat(),
            "elapsed_s": elapsed, "advice_after_s": ADVICE_AFTER_S}
    open_bids = [b for b in bids if b["status"] == "open"]
    accepted = any(b["kind"] == "accept" for b in open_bids)
    if order["status"] != "draft" or accepted:
        return {**meta, "advice": None}
    if elapsed < ADVICE_AFTER_S:
        return {**meta, "advice": {"ready": False, "wait_s": ADVICE_AFTER_S - elapsed}}

    offer = Decimal(str(order["max_budget"]))
    liters = order["liters_total"]
    lat, lng = order_point(order)
    weather = weather_service.get_weather(lat, lng)
    quotes = build_quotes(conn, liters, lat, lng, t, weather=weather)
    counters = sorted(Decimal(str(b["total"])) for b in open_bids if b["kind"] == "counter")
    lowest = counters[0] if counters else None
    refs = [Decimal(str(b["_quote"])) for b in bids if b.get("_quote") is not None]
    if refs:       # el precio que aceptaría la pipa que respondió con la tarifa más baja
        target = _round10_up(min(refs) * SIM_ACCEPT_RATIO)
    elif quotes:
        target = _round10_up(min(Decimal(str(q["total"])) for q in quotes) * SIM_ACCEPT_RATIO)
    else:
        target = _round10_up(offer * Decimal("1.15"))
    target = max(target, _round10_up(offer + 10))

    tips = []
    if lowest is not None:
        cheap = next(b for b in open_bids if Decimal(str(b["total"])) == lowest)
        tips.append(f"La contraoferta más baja es de {cheap['provider']['name']} por ${lowest:,.2f}: "
                    f"puedes elegirla ya.")
    # Juntarse con un vecino: el traslado y el cargo fijo se reparten.
    duo = build_quotes(conn, liters * 2, lat, lng, t, weather=weather)
    if duo and quotes:
        alone = min(Decimal(str(q["total"])) for q in quotes)
        each = money(min(Decimal(str(q["total"])) for q in duo) / 2)
        if each < alone:
            tips.append(f"Si un vecino pide otros {liters:,} L contigo, cada quien pagaría cerca de "
                        f"${each:,.2f} en vez de ${alone:,.2f}: compártele el link del pedido.")
    if weather.get("pct", 0) > 0:
        tips.append(f"Hoy el clima sube los precios ({weather['label']}). Si puedes esperar, "
                    f"programarla para un día más fresco o lluvioso sale más barato.")
    smaller = int(liters * 0.8 // 500 * 500)
    if 0 < smaller < liters:
        sq = build_quotes(conn, smaller, lat, lng, t, weather=weather)
        if sq:
            tips.append(f"Con {smaller:,} L en lugar de {liters:,} L la pipa más barata cobra "
                        f"${min(Decimal(str(q['total'])) for q in sq):,.2f}.")
    if any(q.get("is_new") for q in quotes):
        tips.append("Las pipas marcadas como \"Nuevo\" suelen aceptar precios más bajos para ganar "
                    "sus primeras calificaciones.")
    msg = (f"Nadie aceptó ${offer:,.2f} en 3 minutos. Si ofreces ${target:,.2f} es muy probable "
           f"que una pipa lo acepte.")
    return {**meta, "advice": {"ready": True, "wait_s": 0, "suggested_offer": num(target),
                               "lowest_counter": num(lowest) if lowest is not None else None,
                               "message": msg, "tips": tips[:4]}}


# ---------------------------------------------------------------- subir la oferta
def raise_offer(conn, order, offer, t) -> None:
    contract_service.require_unlocked(order)
    if order["mode"] != "bid":
        raise ApiError(409, "not_a_bid_order", "Esta orden no es de oferta propia")
    if order["status"] != "draft":
        raise ApiError(409, "order_not_editable", "Ya elegiste una pipa: la oferta no se puede cambiar")
    lat, lng = order_point(order)
    quotes = build_quotes(conn, order["liters_total"], lat, lng, t)
    if quotes:
        cheapest = min(Decimal(str(q["total"])) for q in quotes)
        floor = money(cheapest * MIN_RATIO)
        if offer < floor:
            raise ApiError(400, "offer_too_low",
                           f"Tu oferta es muy baja: ofrece al menos ${floor:,.2f}.",
                           {"details": {"min_suggested": num(floor), "cheapest": num(cheapest)}})
    conn.execute(
        "UPDATE orders SET max_budget = %s, offer_at = to_timestamp(%s), updated_at = now() WHERE id = %s",
        (offer, t, order["id"]),
    )
    # Las pipas demo vuelven a pujar con el precio nuevo; las reales conservan su puja.
    # Incluye las que rechazaron (o el cliente rechazó): con precio nuevo vuelven a responder.
    sims = [r["id"] for r in conn.execute(
        "SELECT p.* FROM bids b JOIN providers p ON p.id = b.provider_id "
        "WHERE b.order_id = %s AND b.status IN ('open', 'rejected')", (order["id"],)).fetchall()
        if is_simulated(r)]
    target = order.get("target_provider_id")
    if target and config.demo_charge_cap() is not None:
        sims.append(target)       # la pipa real dirigida también responde sola otra vez (demo)
    if sims:
        conn.execute("DELETE FROM bids WHERE order_id = %s AND status IN ('open', 'rejected') "
                     "AND provider_id = ANY(%s)", (order["id"], sims))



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
    if order.get("target_provider_id") and order["target_provider_id"] != p["id"]:
        raise ApiError(403, "not_targeted", "Esta oferta se le hizo a otra pipa")
    settlement_service.require_not_suspended(conn, p["id"], t)
    if is_excluded(p, t):
        raise ApiError(403, "provider_penalized",
                       "Tu pipa está suspendida de cotizaciones y ofertas por tus strikes")
    require_water_match(order["water_type"], p)
    if order["liters_total"] > p["capacity_l"]:
        raise capacity_error(p, order["liters_total"])
    if order.get("scheduled_at") and not fleet.is_open(p["work_days"], p["work_hours"],
                                                       order["scheduled_at"].timestamp()):
        raise ApiError(409, "provider_unavailable",
                       "Esta entrega está agendada para una hora fuera de tu horario")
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


# ---------------------------------------------------------------- rechazar / abrir a todas
def _require_editable_bid_order(order) -> None:
    contract_service.require_unlocked(order)
    if order["mode"] != "bid":
        raise ApiError(409, "not_a_bid_order", "Esta orden no es de oferta propia")
    if order["status"] != "draft":
        raise ApiError(409, "order_not_editable", "Ya elegiste una pipa: la oferta no se puede cambiar")


def reject_bid(conn, order, bid_id) -> None:
    """El cliente descarta una contraoferta (o aceptación): deja de poder elegirse."""
    _require_editable_bid_order(order)
    bid = conn.execute("SELECT * FROM bids WHERE id = %s AND order_id = %s", (bid_id, order["id"])).fetchone()
    if not bid:
        raise ApiError(404, "bid_not_found", "No existe esa puja")
    if bid["status"] != "open":
        raise ApiError(409, "bid_not_open", "Esa puja ya no está disponible")
    conn.execute("UPDATE bids SET status = 'rejected' WHERE id = %s", (bid_id,))


def open_to_all(conn, order, t) -> None:
    """Convierte una oferta dirigida a una sola pipa en oferta abierta a las pipas cercanas.
    La respuesta de la pipa original (si ya dio una) se conserva."""
    _require_editable_bid_order(order)
    if not order.get("target_provider_id"):
        raise ApiError(409, "not_targeted", "Esta oferta ya está abierta a todas las pipas cercanas")
    conn.execute("UPDATE orders SET target_provider_id = NULL, offer_at = to_timestamp(%s), "
                 "updated_at = now() WHERE id = %s", (t, order["id"]))


# ---------------------------------------------------------------- elegir
def choose(conn, order, bid_id) -> None:
    contract_service.require_unlocked(order)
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
    require_water_match(order["water_type"], p)
    if order["liters_total"] > p["capacity_l"]:
        raise capacity_error(p, order["liters_total"])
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
        raise capacity_error(p, new)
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
    record_adjustment(conn, order["id"], old, new, order["total_price"], total)
    auto_accept(conn, order["id"], p)
