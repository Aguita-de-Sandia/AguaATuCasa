"""Pipas en el mapa: flota, cotizaciones, pedido directo, rastreo, calificación y entrevista."""

import os
from datetime import datetime, timedelta

import psycopg
import pytest

from services import fleet_logic as fleet
from conftest import as_user

LUPITA = as_user("t_lupita")
BETO = as_user("demo_beto")
NUEVO = as_user("t_pipa_nueva")
IZTA = (19.3562, -99.0881)

T0 = datetime(2026, 12, 8, 12, 0, tzinfo=fleet.MX_TZ).timestamp()  # martes, mediodía CDMX


class Clock:
    def __init__(self):
        self.t = T0

    def __call__(self):
        return self.t


@pytest.fixture()
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(fleet, "now", c)
    return c


def _sql(sql, params=()):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        return conn.execute(sql, params).fetchall() if sql.lstrip().upper().startswith("SELECT") else conn.execute(sql, params)


# ------------------------------------------------------------------ funciones puras
def test_haversine_and_polyline():
    assert fleet.haversine_km(19.43, -99.13, 19.44, -99.13) == pytest.approx(1.112, abs=0.01)
    sq = [[0.0, 0.0], [0.0, 1.0], [1.0, 1.0], [1.0, 0.0]]  # lazo cerrado
    assert fleet.position_at_fraction(sq, 0) == pytest.approx((0, 0))
    lat, lng = fleet.position_at_fraction(sq, 0.125)  # a la mitad del primer lado
    assert (lat, lng) == pytest.approx((0, 0.5), abs=0.02)
    assert fleet.position_at_fraction(sq, 1.0) == pytest.approx((0, 0))
    # el último lado regresa al origen (cerrado)
    lat, lng = fleet.position_at_fraction(sq, 0.9)
    assert lng == pytest.approx(0, abs=0.01) and 0 < lat < 1
    assert fleet.truck_fraction(150, 600, 0.9) == pytest.approx(0.15)


def test_generate_route_shape():
    r = fleet.generate_route(19.3574, -99.0927, 7)
    assert 16 <= len(r) <= 30
    assert r == fleet.generate_route(19.3574, -99.0927, 7)
    assert all(fleet.haversine_km(19.3574, -99.0927, a, b) < 3 for a, b in r)


@pytest.mark.parametrize("avg,count,tier", [
    (None, 0, "nuevo"), (4.9, 132, "oro"), (4.9, 9, "plata"), (4.5, 3, "plata"),
    (4.2, 17, "bronce"), (4.0, 20, "bronce"), (3.9, 4, "bronce"), (3.7, 22, "observacion"),
])
def test_tiers(avg, count, tier):
    assert fleet.tier_for(avg, count) == tier


def test_quote_math():
    q = fleet.compute_quote(2500, 2.0, 220, 12, 100, 0, "oro")
    assert q["breakdown"] == {"water": 605, "distance": 24, "fixed_fee": 100}
    assert float(q["total"]) == 729
    q = fleet.compute_quote(500, 1.0, 200, 10, 50, 600, "observacion")
    assert float(q["total"]) == 600  # respeta min_total
    assert fleet.eta_min(5) == 15


def test_days_hours_and_open():
    assert fleet.format_days(fleet.parse_days("de lunes a sábado")) == "Lun–Sáb"
    assert fleet.format_days(fleet.parse_days("todos los días")) == "Lun–Dom"
    assert fleet.parse_hours("de 7 a 7") == (420, 1140)
    assert fleet.parse_hours("de 8 a 5") == (480, 1020)
    assert fleet.parse_hours("de 6am a 8pm") == (360, 1200)
    assert fleet.parse_hours("24 horas") == (0, 1440)
    assert fleet.is_open("Lun–Sáb", "07:00–19:00", T0)
    assert not fleet.is_open("Lun–Sáb", "07:00–19:00", T0 + 8 * 3600)  # 20:00
    assert not fleet.is_open("Lun–Sáb", "07:00–19:00", T0 + 5 * 86400)  # domingo


def test_tracking_phase_pure():
    assert fleet.tracking_phase("accepted", None, T0) == "esperando_fondeo"
    assert fleet.tracking_phase("funded", None, T0) == "programada"
    assert fleet.tracking_phase("funded", T0, T0 + 10) == "en_camino"
    assert fleet.tracking_phase("funded", T0, T0 + 181) == "llego"
    assert fleet.tracking_phase("delivered", T0, T0 + 500) == "entregada"
    assert fleet.should_dispatch("funded", None, T0 + 600, T0)
    assert not fleet.should_dispatch("funded", None, T0 + 3600, T0)


# ------------------------------------------------------------------ API
def _fleet(client, clock):
    r = client.get("/api/fleet", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def test_fleet_endpoint(client, clock):
    body = _fleet(client, clock)
    assert body["server_time"] == T0
    trucks = {t["name"]: t for t in body["trucks"]}
    assert len(trucks) >= 12
    beto = trucks["Pipas Don Beto"]
    assert beto["tier"] == "oro" and beto["driver"] and beto["plate"] == "AGF-102"
    assert beto["status"] == "disponible" and 16 <= len(beto["route"]) <= 30
    expect = fleet.truck_position(beto["route"], beto["period_s"], beto["phase"], T0)
    assert (beto["lat"], beto["lng"]) == pytest.approx(expect, abs=1e-5)
    assert trucks["Pipas Nueva Era"]["status"] == "fuera_de_horario"
    assert {t["tier"] for t in trucks.values()} == {"oro", "plata", "bronce", "observacion", "nuevo"}
    assert client.get("/api/fleet").status_code == 401


def test_closed_pipa_parks_and_open_pipa_moves(client, clock):
    def pos(body, name):
        t = {x["name"]: x for x in body["trucks"]}[name]
        return (t["lat"], t["lng"])

    a = _fleet(client, clock)
    clock.t = T0 + 300  # 5 min despues, mismo dia y hora abierta/cerrada
    b = _fleet(client, clock)
    assert pos(a, "Pipas Nueva Era") == pos(b, "Pipas Nueva Era")  # cerrada: estacionada
    assert pos(a, "Pipas Don Beto") != pos(b, "Pipas Don Beto")  # abierta: se mueve


def test_quotes_ordering_and_min_total(client, clock):
    r = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    qs = r.get_json()["quotes"]
    names = [q["name"] for q in qs]
    assert "Pipas Nueva Era" not in names  # fuera de horario
    ranks = [fleet.tier_rank(q["tier"]) for q in qs]
    assert ranks == sorted(ranks)
    assert qs[0]["tier"] == "oro"
    for same in zip(qs, qs[1:]):
        if same[0]["tier"] == same[1]["tier"]:
            assert same[0]["total"] <= same[1]["total"]
    q0 = qs[0]
    assert q0["total"] >= sum(q0["breakdown"].values()) - 0.02  # o el mínimo de la pipa
    assert q0["eta_min"] >= 3 and q0["distance_km"] >= 0
    # capacidad: 15,000 L solo cabe en la de 20,000
    big = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=15000", headers=LUPITA).get_json()["quotes"]
    assert [q["name"] for q in big] == ["Pipas Premium 24/7"]
    # litros mínimos: se aplica min_total
    small = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=10", headers=LUPITA).get_json()["quotes"]
    mins = {r["name"]: float(r["min_total"]) for r in client.get("/api/providers").get_json()}
    assert all(q["total"] >= mins[q["name"]] for q in small)
    assert client.get("/api/quotes?lat=x&lng=1&liters=5", headers=LUPITA).status_code == 400


def _beto_id(client):
    return next(t["id"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
                if t["name"] == "Pipas Don Beto")


def _direct(client, clock, scheduled=None, provider=None, liters=2500):
    body = {"provider_id": provider or _beto_id(client), "liters": liters, "lat": IZTA[0], "lng": IZTA[1],
            "address": "Calle Cedro 12, Iztapalapa", "max_budget": 1000}
    if scheduled is not None:
        body["scheduled_at"] = scheduled
    return client.post("/api/orders/direct", json=body, headers=LUPITA)


def _fund(client, oid, version=1):
    assert client.post(f"/api/orders/{oid}/accept", json={"version": version, "accept_contract": True}, headers=LUPITA).status_code == 200
    r = client.post(f"/api/provider/orders/{oid}/accept", json={"version": version, "accept_contract": True}, headers=BETO)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["status"] == "accepted"
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": f"k-{oid}"}, headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["status"] == "funded"


def test_direct_order_to_tracking_and_rating(client, clock):
    r = _direct(client, clock)
    assert r.status_code == 201, r.get_json()
    o = r.get_json()
    oid = o["id"]
    assert o["status"] == "offered" and o["mode"] == "direct" and o["version"] == 1
    assert o["lat"] == IZTA[0] and o["address"].startswith("Calle Cedro")
    assert o["offer"]["provider"]["name"] == "Pipas Don Beto"
    assert o["offer"]["provider"]["tier"] == "oro" and o["offer"]["provider"]["plate"] == "AGF-102"
    assert o["members"][0]["share"] == o["offer"]["total"]
    assert o["negotiation_log"][0]["message"].startswith("Elegiste a Pipas Don Beto: total $")
    assert o["can_rate"] is False and o["my_rating"] is None

    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["phase"] == "esperando_fondeo"

    _fund(client, oid)
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["phase"] == "en_camino" and trk["progress"] == 0
    assert trk["provider"]["name"] == "Pipas Don Beto" and trk["trip_s"] == 180
    assert trk["destination"]["lat"] == IZTA[0] and len(trk["route"]) == 2
    assert trk["eta_min"] == 3

    clock.t += 90
    trk = client.get(f"/api/orders/{oid}/tracking", headers=BETO).get_json()
    assert trk["phase"] == "en_camino" and trk["progress"] == pytest.approx(0.5)
    mid = ((trk["route"][0][0] + trk["route"][1][0]) / 2, (trk["route"][0][1] + trk["route"][1][1]) / 2)
    assert (trk["truck"]["lat"], trk["truck"]["lng"]) == pytest.approx(mid, abs=1e-6)
    # en la flota la pipa va "en_servicio"
    beto = next(t for t in _fleet(client, clock)["trucks"] if t["name"] == "Pipas Don Beto")
    assert beto["status"] == "en_servicio" and (beto["lat"], beto["lng"]) == pytest.approx(mid, abs=1e-5)

    clock.t += 200
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["phase"] == "llego" and trk["progress"] == 1
    assert client.get(f"/api/orders/{oid}/tracking", headers=as_user("t_intruso")).status_code == 403

    # entrega, confirmación y calificación
    assert client.post(f"/api/orders/{oid}/rate", json={"stars": 5}, headers=LUPITA).status_code == 409
    mid_ = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["members"][0]["id"]
    r = client.post(f"/api/provider/orders/{oid}/deliveries",
                    json={"member_id": mid_, "liters": 2500, "evidence_url": "https://example.com/f.jpg"},
                    headers=BETO)
    assert r.status_code == 200, r.get_json()
    r = client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=LUPITA)
    assert r.get_json()["status"] == "delivered"
    assert r.get_json()["can_rate"] is True
    assert client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()["phase"] == "entregada"

    # calificar: Beto está en el límite de plata/oro; se fuerza su histórico para ver el cambio de nivel
    _sql("UPDATE providers SET rating_avg = 4.79, rating_count = 20 WHERE clerk_user_id = 'demo_beto'")
    assert client.post(f"/api/orders/{oid}/rate", json={"stars": 7}, headers=LUPITA).status_code == 400
    r = client.post(f"/api/orders/{oid}/rate", json={"stars": 5, "comment": "Llegó rápido"}, headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    out = r.get_json()
    assert out["my_rating"] == 5 and out["can_rate"] is False
    assert out["provider_rating"] == {"rating": 4.8, "rating_count": 21, "tier": "oro"}
    again = client.post(f"/api/orders/{oid}/rate", json={"stars": 1}, headers=LUPITA)
    assert again.status_code == 409
    beto = next(t for t in _fleet(client, clock)["trucks"] if t["name"] == "Pipas Don Beto")
    assert beto["rating_count"] == 21 and beto["tier"] == "oro"
    # y una mala calificación baja el nivel
    _sql("UPDATE providers SET rating_avg = 4.80, rating_count = 10 WHERE clerk_user_id = 'demo_beto'")
    assert fleet.tier_for(*fleet.new_rating(4.80, 10, 1)) == "bronce"  # 4.45 de promedio


def test_direct_scheduled_and_validation(client, clock):
    past = (datetime.fromtimestamp(T0, fleet.MX_TZ) - timedelta(hours=1)).isoformat()
    assert _direct(client, clock, scheduled=past).status_code == 400
    assert _direct(client, clock, liters=999_999_9).status_code in (400, 409)
    assert _direct(client, clock, liters=50000).status_code == 409  # no cabe
    nueva_era = next(t["id"] for t in _fleet(client, clock)["trucks"] if t["name"] == "Pipas Nueva Era")
    assert _direct(client, clock, provider=nueva_era).status_code == 409  # fuera de horario

    fut = (datetime.fromtimestamp(T0, fleet.MX_TZ) + timedelta(hours=2)).isoformat()
    r = _direct(client, clock, scheduled=fut)
    assert r.status_code == 201, r.get_json()
    oid = r.get_json()["id"]
    assert r.get_json()["scheduled_at"] is not None
    _fund(client, oid)
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["phase"] == "programada" and trk["dispatched_at"] is None
    clock.t += 105 * 60  # faltan 15 min -> sale
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["phase"] == "en_camino" and trk["dispatched_at"]


def test_direct_order_requotes_when_neighbor_joins(client, clock):
    o = _direct(client, clock).get_json()
    code = client.get(f"/api/orders/{o['id']}", headers=LUPITA).get_json()["invite_code"]
    r = client.post("/api/orders/join", json={"invite_code": code, "liters": 1000}, headers=as_user("t_ariana"))
    assert r.status_code == 200, r.get_json()
    j = r.get_json()
    assert j["status"] == "offered" and j["version"] == 2 and j["liters_total"] == 3500
    assert j["offer"]["provider"]["name"] == "Pipas Don Beto"
    assert sum(m["share"] for m in j["members"]) == pytest.approx(j["offer"]["total"], abs=0.01)


# ------------------------------------------------------------------ entrevista
def test_interview_flow_without_gemini(client, clock):
    assert "GEMINI_API_KEY" not in os.environ
    r = client.post("/api/me/role", json={
        "role": "proveedor", "name": "Chuy",
        "provider": {"name": "Pipas Chuy", "zone": "Iztapalapa", "capacity_l": 5000,
                     "price_per_1000": 250, "min_total": 600}}, headers=NUEVO)
    assert r.status_code == 200, r.get_json()
    assert client.get("/api/me", headers=NUEVO).get_json()["provider"]["interview_done"] is False
    # los sembrados ya hicieron su entrevista
    assert client.get("/api/me", headers=BETO).get_json()["provider"]["interview_done"] is True

    s = client.get("/api/provider/interview", headers=NUEVO).get_json()
    assert s["status"] == "in_progress" and s["next_key"] == "price_per_liter"
    s = client.post("/api/provider/interview", json={}, headers=NUEVO).get_json()
    assert s["messages"][0]["role"] == "agent" and "litro" in s["messages"][0]["text"]

    def say(text):
        r = client.post("/api/provider/interview", json={"message": text}, headers=NUEVO)
        assert r.status_code == 200, r.get_json()
        return r.get_json()

    s = say("Cobro como 200 pesos la de mil")
    assert s["answers"]["price_per_liter"] == 0.2 and s["next_key"] == "price_per_km"
    s = say("blablabla")  # no se entiende: repite la pregunta
    assert s["next_key"] == "price_per_km" and "No alcancé" in s["messages"][-1]["text"]
    s = say("12 pesos por kilómetro y llevo 8 años")
    assert s["answers"]["price_per_km"] == 12 and s["answers"]["years_active"] == 8
    assert s["next_key"] == "work_days"
    s = say("de lunes a sábado de 7 a 7")
    assert s["answers"]["work_days"] == "Lun–Sáb" and s["answers"]["work_hours"] == "07:00–19:00"
    assert s["next_key"] == "capacity_l"
    s = say("Mi pipa es de 6 mil litros y trabajo en Iztapalapa")
    assert s["status"] == "done" and s["next_key"] is None
    pr = s["pricing"]
    # el precio que pidió el pipero se guarda tal cual (ya no se recorta al mercado)
    assert pr["price_per_1000"] == 200
    assert pr["price_per_km"] == 12 and pr["fixed_fee"] > 0 and pr["min_total"] >= 300
    assert "$" in pr["explanation"]

    me = client.get("/api/me", headers=NUEVO).get_json()["provider"]
    assert me["interview_done"] is True and me["price_per_1000"] == pr["price_per_1000"]
    row = _sql("SELECT work_days, work_hours, years_active, capacity_l, price_per_km, route "
               "FROM providers WHERE clerk_user_id = 't_pipa_nueva'")[0]
    assert row[:5] == ("Lun–Sáb", "07:00–19:00", 8, 6000, 12)
    assert row[5] and len(row[5]) >= 16
    # sin alta de pipero completa (onboarding) la pipa no aparece a los clientes
    assert "Pipas Chuy" not in [t["name"] for t in _fleet(client, clock)["trucks"]]
    _sql("UPDATE providers SET onboarding_completed_at = now() WHERE clerk_user_id = 't_pipa_nueva'")
    assert "Pipas Chuy" in [t["name"] for t in _fleet(client, clock)["trucks"]]
    # repetir no rompe nada
    assert say("hola")["status"] == "done"
    assert client.get("/api/provider/interview", headers=LUPITA).status_code == 403


def test_interview_pricing_is_not_clamped_to_market():
    from services import agent_service as agent

    p = agent.decide_pricing({"price_per_liter": 0.5, "price_per_km": 40})
    assert p["price_per_1000"] == 500 and p["price_per_km"] == 40
    p = agent.decide_pricing({"price_per_liter": 0.1, "price_per_km": 3})
    assert p["price_per_1000"] == 100 and p["price_per_km"] == 3
    assert "$" in p["explanation"]


def test_simulated_pipa_accepts_and_delivers_by_itself(client, clock):
    """Las pipas sembradas (sin cuenta real de Clerk) firman y entregan solas."""
    o = _direct(client, clock).get_json()
    oid = o["id"]
    assert client.post(f"/api/orders/{oid}/accept", json={"version": 1, "accept_contract": True}, headers=LUPITA).get_json()["status"] == "accepted"
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": f"s-{oid}"}, headers=LUPITA)
    assert r.get_json()["status"] == "funded"
    assert client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()["phase"] == "en_camino"
    clock.t += 200
    assert client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()["phase"] == "llego"
    me = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["members"][0]
    assert me["delivery_status"] == "delivered" and me["delivered_liters"] == 2500
    assert me["evidence_url"].startswith("data:image/svg+xml")
    # confirmar habilita calificar
    r = client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=LUPITA)
    assert r.status_code == 200 and r.get_json()["can_rate"] is True


def test_real_clerk_provider_must_accept(client, clock):
    """Una pipa con cuenta real de Clerk (user_…) no firma sola."""
    pid = _beto_id(client)
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    try:
        o = _direct(client, clock, provider=pid).get_json()
        client.post(f"/api/orders/{o['id']}/accept", json={"version": 1, "accept_contract": True}, headers=LUPITA)
        assert client.get(f"/api/orders/{o['id']}", headers=LUPITA).get_json()["status"] == "offered"
    finally:
        _sql("UPDATE providers SET clerk_user_id = 'demo_beto' WHERE id = %s", (pid,))


def test_open_requests_and_offer(client, clock):
    """Una pipa real ve solicitudes sin oferta cerca y puede ofertar; el cliente demo paga solo."""
    pid = _beto_id(client)
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    REAL = as_user("user_real_beto")
    try:
        # Carmen (cliente demo) pidió y nadie aceptó.
        _sql("INSERT INTO households (clerk_user_id, name, role) VALUES ('demo_carmen2', 'Carmen', 'solicitante') ON CONFLICT DO NOTHING")
        hid = _sql("SELECT id FROM households WHERE clerk_user_id = 'demo_carmen2'")[0][0]
        _sql("""INSERT INTO orders (organizer_id, liters_total, zone, max_budget, status, version,
                                         invite_code, lat, lng)
                      VALUES (%s, 2500, 'Iztapalapa', 400, 'no_offer', 0, 'TSTRQ1', %s, %s)""",
                   (hid, IZTA[0], IZTA[1]))
        oid = _sql("SELECT id FROM orders WHERE invite_code = 'TSTRQ1'")[0][0]
        _sql("INSERT INTO order_members (order_id, household_id, liters) VALUES (%s, %s, 2500)", (oid, hid))

        r = client.get("/api/provider/requests", headers=REAL)
        assert r.status_code == 200
        item = next(i for i in r.get_json()["requests"] if i["id"] == oid)
        assert item["liters"] == 2500 and item["max_budget"] == 400 and item["fits_budget"] is False

        # Por arriba del presupuesto del cliente demo: se rechaza con mensaje claro.
        r = client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=REAL)
        assert r.status_code == 409 and r.get_json()["error"] == "over_budget"

        r = client.post(f"/api/provider/requests/{oid}/offer", json={"total": 400}, headers=REAL)
        assert r.status_code == 200, r.get_json()
        o = r.get_json()
        assert o["status"] == "funded" and o["offer"]["total"] == 400

        # Ya no aparece como abierta y no se puede volver a tomar.
        assert all(i["id"] != oid for i in client.get("/api/provider/requests", headers=REAL).get_json()["requests"])
        assert client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=REAL).status_code == 409
    finally:
        _sql("UPDATE providers SET clerk_user_id = 'demo_beto' WHERE id = %s", (pid,))
