"""API v2: clima, impuestos, comisión, tarifas, oferta propia, litros por hogar, reportes y castigos."""

import os
import re
from datetime import datetime, timedelta
from decimal import Decimal
from urllib.parse import quote

import psycopg
import pytest

from conftest import as_user
from core.db import get_conn
from core.utils import money
from services import fleet_logic as fleet
from services import (agent_service, bid_service, reputation_service, report_service, tariff_service,
                      tax_service, weather_service)

LUPITA = as_user("t_lupita")
ARIANA = as_user("t_ariana")
BETO = as_user("demo_beto")
NUEVO = as_user("t_pipa_nueva")
IZTA = (19.3562, -99.0881)
T0 = datetime(2026, 12, 8, 12, 0, tzinfo=fleet.MX_TZ).timestamp()  # martes, mediodía CDMX
DAY = 86400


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
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else None


def _beto_id(client):
    return next(t["id"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
                if t["name"] == "Pipas Don Beto")


def _quotes(client, liters=2500):
    r = client.get(f"/api/fleet/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters={liters}", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def _direct(client, liters=2500, headers=LUPITA):
    r = client.post("/api/orders/direct", json={
        "provider_id": _beto_id(client), "liters": liters, "lat": IZTA[0], "lng": IZTA[1],
        "address": "Calle Cedro 12", "max_budget": 5000}, headers=headers)
    assert r.status_code == 201, r.get_json()
    return r.get_json()


def _fund(client, oid, version=1):
    assert client.post(f"/api/orders/{oid}/accept", json={"version": version, "accept_contract": True}, headers=LUPITA).status_code == 200
    assert client.post(f"/api/provider/orders/{oid}/accept", json={"version": version, "accept_contract": True}, headers=BETO).status_code == 200
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": f"k-{oid}"}, headers=LUPITA)
    assert r.get_json()["status"] == "funded", r.get_json()


def _bid(client, liters=2500, offer=3000, headers=LUPITA):
    r = client.post("/api/orders/bid", json={"liters": liters, "lat": IZTA[0], "lng": IZTA[1],
                                             "address": "Calle Cedro 12", "offer_total": offer}, headers=headers)
    assert r.status_code == 201, r.get_json()
    return r.get_json()


def _hot(lat, lng):
    return {"temp_max": 31.0, "rain_mm": 0.0, "rain_prob": 10.0}


# ================================================================== clima
@pytest.mark.parametrize("temp,rain,prob,month,pct", [
    (25, 0, 0, 12, 0), (27, 0, 0, 12, 4), (29.9, 0, 0, 12, 4), (30, 0, 0, 12, 8),
    (25, 10, 0, 12, -4), (25, 0, 70, 12, -4), (25, 9.9, 69, 12, 0),
    (25, 0, 0, 3, 3), (25, 0, 0, 5, 3), (25, 0, 0, 6, 0),
    (31, 0, 0, 4, 10),     # 8 + 3 = 11 -> tope +10
    (27, 12, 0, 4, 3),     # 4 - 4 + 3
    (25, 12, 0, 12, -4),
])
def test_weather_factor_rules_and_clamp(temp, rain, prob, month, pct):
    w = weather_service.compute(temp, rain, prob, month)
    assert w["pct"] == pct and w["factor"] == pytest.approx(1 + pct / 100)
    assert 0.95 <= w["factor"] <= 1.10 and w["source"] == "open-meteo"
    assert ("Clima normal" in w["label"]) == (pct == 0)


def test_weather_labels_and_none_source():
    w = weather_service.compute(31, 0, 0, 12)
    assert w["label"] == "Ola de calor · +8 %" and w["reasons"] == ["Ola de calor (+8 %)"]
    n = weather_service.none_weather()
    assert n["factor"] == 1 and n["source"] == "none" and n["pct"] == 0
    assert weather_service.fixed_price(w)["label"] == "Precio fijo"
    # el clamp inferior: -4 no baja de -5
    assert weather_service.compute(20, 50, 90, 12)["pct"] == -4


def test_weather_service_cache_and_failures(clock):
    calls = []

    def fake(lat, lng):
        calls.append((lat, lng))
        return {"temp_max": 31, "rain_mm": 0, "rain_prob": 0}

    a = weather_service.get_weather(19.41, -99.13, fetch=fake)
    b = weather_service.get_weather(19.44, -99.11, fetch=fake)   # misma celda de 0.1°
    assert a == b and a["pct"] == 8 and len(calls) == 1 and calls[0] == (19.4, -99.1)
    weather_service.get_weather(19.6, -99.13, fetch=fake)
    assert len(calls) == 2
    clock.t += 31 * 60
    weather_service.get_weather(19.41, -99.13, fetch=fake)
    assert len(calls) == 3

    def boom(lat, lng):
        raise RuntimeError("sin red")

    w = weather_service.get_weather(10.0, -90.0, fetch=boom)   # nunca lanza
    assert w["source"] == "none" and w["factor"] == 1
    # estiaje: marzo
    clock.t = datetime(2026, 3, 10, 12, tzinfo=fleet.MX_TZ).timestamp()
    assert weather_service.get_weather(20.0, -100.0, fetch=lambda *a: {"temp_max": 20}) ["pct"] == 3


def test_weather_endpoint_and_default_point(client, clock, monkeypatch):
    seen = []

    def fake(lat, lng):
        seen.append((lat, lng))
        return _hot(lat, lng)

    monkeypatch.setattr(weather_service, "fetcher", fake)
    assert client.get("/api/weather").status_code == 401
    w = client.get("/api/weather?lat=19.41&lng=-99.13", headers=LUPITA).get_json()
    assert w["factor"] == 1.08 and w["pct"] == 8 and w["temp_max"] == 31 and w["source"] == "open-meteo"
    client.get("/api/weather", headers=LUPITA)   # sin coordenadas: centro de la CDMX
    assert seen[-1] == (19.4, -99.1)
    assert client.get("/api/weather?lat=abc&lng=1", headers=LUPITA).status_code == 400


def test_quotes_apply_weather_only_with_weather_auto(client, clock, monkeypatch):
    monkeypatch.setattr(weather_service, "fetcher", _hot)
    body = _quotes(client, 6000)
    assert body["weather"]["pct"] == 8
    beto = next(q for q in body["quotes"] if q["name"] == "Pipas Don Beto")
    wa = beto["breakdown"]["weather_adj"]
    assert wa == pytest.approx(beto["breakdown"]["water"] * 0.08, abs=0.011)
    assert beto["weather"]["label"] == "Ola de calor · +8 %"
    assert beto["total"] == pytest.approx(sum(beto["breakdown"].values()), abs=0.02)
    assert beto["taxes"]["water"] == pytest.approx(beto["breakdown"]["water"] + wa, abs=0.01)
    assert beto["taxes"]["total"] == beto["total"] and beto["is_new"] is False and beto["penalized"] is False
    # sin clima automático: precio fijo
    _sql("UPDATE providers SET weather_auto = false WHERE clerk_user_id = 'demo_beto'")
    beto2 = next(q for q in _quotes(client, 6000)["quotes"] if q["name"] == "Pipas Don Beto")
    assert beto2["breakdown"]["weather_adj"] == 0 and beto2["weather"]["label"] == "Precio fijo"
    assert beto2["weather"]["factor"] == 1
    assert beto2["total"] == pytest.approx(beto["total"] - wa, abs=0.02)


def test_quotes_new_provider_flag_and_sorting(client, clock):
    _sql("UPDATE providers SET rating_avg = NULL, rating_count = 0 WHERE clerk_user_id = 'demo_pipa_5'")
    qs = _quotes(client)["quotes"]
    nuevo = next(q for q in qs if q["name"] == "Agua Cristalina del Sur")
    assert nuevo["is_new"] is True and nuevo["tier"] == "nuevo"
    ranks = [fleet.tier_rank(q["tier"]) for q in qs]
    assert ranks == sorted(ranks)
    trucks = client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
    assert next(t for t in trucks if t["name"] == "Pipas Nueva Era")["is_new"] is True


# ================================================================== impuestos y comisión
def test_taxes_breakdown():
    t = tax_service.taxes_breakdown(1000, 500)
    assert (t["water"], t["service"], t["iva"], t["subtotal"], t["total"]) == (500, 500, 68.97, 931.03, 1000)
    assert "IVA 0 %" in t["note"]
    # todo agua: sin IVA; agua mayor al total se recorta
    t = tax_service.taxes_breakdown(800, 800)
    assert t["iva"] == 0 and t["subtotal"] == 800
    assert tax_service.taxes_breakdown(800, 2000)["service"] == 0
    assert tax_service.estimate_water(300, 2500, 200) == 300  # min(total, litros/1000 * precio)


@pytest.mark.parametrize("income,rate", [
    (0, "0.010"), (25000, "0.010"), (25000.01, "0.011"), (50000, "0.011"), (50000.01, "0.015"),
    (83333.33, "0.015"), (83333.34, "0.020"), (208333.33, "0.020"), (208333.34, "0.025"),
])
def test_isr_brackets(income, rate):
    assert tax_service.isr_rate(income) == Decimal(rate)


def test_commission_promo_and_cap():
    assert tax_service.commission_for(1000, in_promo=True) == (Decimal("0.00"), False)
    assert tax_service.commission_for(1000, in_promo=False) == (Decimal("60.00"), False)
    # tope mensual de $1,500 sin IVA
    assert tax_service.commission_for(40000, in_promo=False) == (Decimal("1500.00"), True)
    assert tax_service.commission_for(1000, in_promo=False, accrued_month=Decimal("1480")) == (Decimal("20.00"), True)
    assert tax_service.commission_for(1000, in_promo=False, accrued_month=Decimal("1500")) == (Decimal("0.00"), True)
    assert tax_service.promo_until(datetime(2026, 1, 1)) == datetime(2026, 1, 31)


def _paid_order(pid, total, paid_ts, liters=2500, status="delivered", code=None):
    hid = _sql("""INSERT INTO households (clerk_user_id, name) VALUES (%s, 'X') RETURNING id""",
               (f"h_{code or total}_{paid_ts}",))[0][0]
    oid = _sql("""INSERT INTO orders (organizer_id, liters_total, status, provider_id, total_price, invite_code, version)
                  VALUES (%s, %s, %s, %s, %s, %s, 1) RETURNING id""",
               (hid, liters, status, pid, total, code or f"E{int(total)}{int(paid_ts) % 100000}"))[0][0]
    _sql("""INSERT INTO order_members (order_id, household_id, liters, share, payment_status, paid_at)
            VALUES (%s, %s, %s, %s, 'confirmed', to_timestamp(%s))""", (oid, hid, liters, total, paid_ts))
    return oid


def _beto_row():
    return _sql("SELECT id FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0]


def test_earnings_commission_after_promo(client, clock):
    pid = _beto_row()
    _sql("UPDATE providers SET created_at = to_timestamp(%s) WHERE id = %s", (T0 - 60 * DAY, pid))
    _paid_order(pid, 1000, T0 - 3600)
    r = client.get("/api/provider/earnings", headers=BETO)
    assert r.status_code == 200, r.get_json()
    e = r.get_json()
    assert e["period"] == "week" and e["orders"] == 1 and e["gross"] == 1000
    assert (e["iva"], e["subtotal"]) == (68.97, 931.03)
    assert e["commission_rate"] == 0.06 and e["commission"] == 55.86 and e["commission_iva"] == 8.94
    assert e["promo_active"] is False and e["promo_until"] is None and e["commission_capped"] is False
    assert e["isr_rate"] == 0.01 and e["isr_estimate"] == 9.31
    assert e["net_estimate"] == pytest.approx(931.03 - 55.86 - 8.94 - 9.31, abs=0.005)
    assert "contador" in e["note"]
    assert client.get("/api/provider/earnings?period=month", headers=BETO).get_json()["period"] == "month"
    assert client.get("/api/provider/earnings?period=year", headers=BETO).status_code == 400
    assert client.get("/api/provider/earnings", headers=LUPITA).status_code == 403


def test_earnings_promo_active_and_cap(client, clock):
    pid = _beto_row()
    _sql("UPDATE providers SET created_at = to_timestamp(%s) WHERE id = %s", (T0 - 10 * DAY, pid))
    _paid_order(pid, 1000, T0 - 3600)
    e = client.get("/api/provider/earnings", headers=BETO).get_json()
    assert e["promo_active"] is True and e["promo_until"] and e["commission"] == 0 and e["commission_iva"] == 0
    assert e["net_estimate"] == pytest.approx(931.03 - 9.31, abs=0.005)
    # pedido grande (sin promo): la comisión topa en $1,500 y el ISR sube de tramo
    _sql("UPDATE providers SET created_at = to_timestamp(%s) WHERE id = %s", (T0 - 90 * DAY, pid))
    _paid_order(pid, 40000, T0 - 1800, code="BIG1")
    e = client.get("/api/provider/earnings?period=month", headers=BETO).get_json()
    assert e["orders"] == 2 and e["commission_capped"] is True
    assert e["commission"] == 1500 and e["commission_iva"] == pytest.approx(e["commission"] * 0.16, abs=0.01)
    assert e["isr_rate"] == 0.011   # ingreso mensual sin IVA entre 25,000 y 50,000


# ================================================================== tarifas
@pytest.mark.parametrize("diff,verdict", [
    (-26, "muy_bajo"), (-25.01, "muy_bajo"), (-25, "bajo"), (-10.01, "bajo"), (-10, "competitivo"),
    (0, "competitivo"), (10, "competitivo"), (10.01, "alto"), (25, "alto"), (25.01, "muy_alto"),
])
def test_tariff_verdict_thresholds(diff, verdict):
    assert tariff_service.verdict_for(diff) == verdict


def test_tariff_get_put_advice(client, clock):
    r = client.get("/api/provider/tariff", headers=BETO)
    assert r.status_code == 200, r.get_json()
    body = r.get_json()
    assert body["tariff"] == {"price_per_1000": 200, "price_per_km": 12, "fixed_fee": 100, "min_total": 950,
                              "capacity_l": 10000, "zone": "Iztapalapa", "weather_auto": True}
    adv = body["advice"]
    assert adv["verdict"] in {"muy_bajo", "bajo", "competitivo", "alto", "muy_alto"}
    assert adv["market"]["scope"] == "zona" and adv["market"]["providers"] >= 2
    assert adv["weather"]["source"] == "none" and adv["reputation"]["tier"] == "oro"
    assert adv["example"]["liters"] == 10000 and adv["example"]["distance_km"] == 5
    assert {"total", "iva", "isr_estimate", "commission", "commission_iva", "net"} <= set(adv["example"])
    assert adv["items"] and all(i["level"] in ("ok", "info", "warn") for i in adv["items"])
    assert adv["summary"]
    assert client.get("/api/provider/tariff", headers=LUPITA).status_code == 403

    # se guarda tal cual, sin recortar al mercado
    r = client.put("/api/provider/tariff", json={"price_per_1000": 777.77, "price_per_km": 33, "fixed_fee": 250,
                                                 "min_total": 4000, "weather_auto": False}, headers=BETO)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["tariff"]["price_per_1000"] == 777.77 and r.get_json()["tariff"]["weather_auto"] is False
    assert r.get_json()["advice"]["verdict"] == "muy_alto"
    assert any(i["level"] == "warn" for i in r.get_json()["advice"]["items"])
    assert _sql("SELECT price_per_1000, min_total FROM providers WHERE clerk_user_id = 'demo_beto'")[0] \
        == (Decimal("777.77"), Decimal("4000.00"))

    # el borrador no guarda nada
    adv = client.post("/api/provider/tariff/advice", json={"price_per_1000": 100, "price_per_km": 12, "fixed_fee": 100,
                                                          "min_total": 500}, headers=BETO).get_json()
    assert adv["verdict"] == "muy_bajo" and adv["diff_pct"] < -25
    assert _sql("SELECT price_per_1000 FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == Decimal("777.77")


@pytest.mark.parametrize("field,value", [
    ("price_per_1000", 0), ("price_per_1000", 5000.01), ("price_per_1000", "abc"), ("price_per_km", -1),
    ("price_per_km", 201), ("fixed_fee", 5001), ("min_total", 50001), ("min_total", None),
])
def test_tariff_range_validation(client, field, value):
    body = {"price_per_1000": 200, "price_per_km": 12, "fixed_fee": 100, "min_total": 900, field: value}
    r = client.put("/api/provider/tariff", json=body, headers=BETO)
    assert r.status_code == 400 and r.get_json()["error"] == "invalid_" + field


def test_tariff_range_edges_ok(client):
    r = client.put("/api/provider/tariff", json={"price_per_1000": 5000, "price_per_km": 0, "fixed_fee": 0,
                                                 "min_total": 50000}, headers=BETO)
    assert r.status_code == 200 and r.get_json()["tariff"]["price_per_1000"] == 5000


def test_tariff_advice_items_weather_reputation_and_new(client, clock, monkeypatch):
    monkeypatch.setattr(weather_service, "fetcher", _hot)
    r = client.post("/api/provider/tariff/advice", json={"weather_auto": False}, headers=BETO).get_json()
    assert r["weather"]["pct"] == 8
    assert any("clima" in i["text"].lower() for i in r["items"])
    r = client.post("/api/provider/tariff/advice", json={"weather_auto": True}, headers=BETO).get_json()
    assert any("automáticamente" in i["text"] for i in r["items"])
    _sql("UPDATE providers SET penalty_until = to_timestamp(%s), penalty_reason = 'Prueba', strikes = 1 "
         "WHERE clerk_user_id = 'demo_beto'", (T0 + DAY,))
    r = client.post("/api/provider/tariff/advice", json={}, headers=BETO).get_json()
    assert r["reputation"]["penalized"] is True and r["reputation"]["tier"] == "observacion"
    assert any("observación" in i["text"] for i in r["items"])
    _sql("UPDATE providers SET rating_avg = NULL, rating_count = 0 WHERE clerk_user_id = 'demo_pipa_5'")


def test_tariff_summary_rephrase_never_changes_numbers(monkeypatch):
    from clients import gemini_client

    monkeypatch.setattr(gemini_client, "is_configured", lambda: True)
    base = "Pones $200 por mil litros; un pedido de 10,000 L costaría $2,500."
    monkeypatch.setattr(gemini_client, "generate", lambda *a, **k: "Pides $200 por mil y 10,000 L salen en $2,500.")
    assert tariff_service._rephrase(base).startswith("Pides $200")
    monkeypatch.setattr(gemini_client, "generate", lambda *a, **k: "Pides $210 por mil y 10,000 L salen en $2,500.")
    assert tariff_service._rephrase(base) == base
    monkeypatch.setattr(gemini_client, "generate", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("x")))
    assert tariff_service._rephrase(base) == base


def test_interview_saves_asked_price_without_clamp():
    p = agent_service.decide_pricing({"price_per_liter": 0.5, "price_per_km": 40})
    assert p["price_per_1000"] == 500 and p["price_per_km"] == 40
    p = agent_service.decide_pricing({"price_per_liter": 0.1, "price_per_km": 3},
                                     {"median_1000": 200, "median_km": 12, "scope": "zona", "tier": "oro"})
    assert p["price_per_1000"] == 100 and p["price_per_km"] == 3 and p["fixed_fee"] > 0


def test_interview_final_message_has_advice(client, clock):
    client.post("/api/me/role", json={"role": "proveedor", "name": "Chuy", "provider": {
        "name": "Pipas Chuy", "zone": "Iztapalapa", "capacity_l": 5000, "price_per_1000": 250,
        "min_total": 600}}, headers=NUEVO)
    s = None
    for text in ["Cobro 900 pesos la de mil", "12 pesos por kilómetro y llevo 8 años",
                 "de lunes a sábado de 7 a 7", "Mi pipa es de 6 mil litros y trabajo en Iztapalapa"]:
        s = client.post("/api/provider/interview", json={"message": text}, headers=NUEVO).get_json()
    assert s["status"] == "done"
    assert s["pricing"]["price_per_1000"] == 900            # tal cual, sin recortar al mercado
    assert s["pricing"]["advice"]["verdict"] == "muy_alto"
    last = s["messages"][-1]["text"]
    assert last.startswith("¡Listo! ") and s["pricing"]["advice"]["summary"] in last and "•" in last
    assert _sql("SELECT price_per_1000 FROM providers WHERE clerk_user_id = 't_pipa_nueva'")[0][0] == 900


# ================================================================== oferta propia
def test_bid_offer_too_low_and_validation(client, clock):
    cheapest = min(q["total"] for q in _quotes(client)["quotes"])
    r = client.post("/api/orders/bid", json={"liters": 2500, "lat": IZTA[0], "lng": IZTA[1],
                                             "offer_total": cheapest * 0.4}, headers=LUPITA)
    assert r.status_code == 400
    err = r.get_json()["error"]
    assert err["code"] == "offer_too_low"
    assert err["details"]["cheapest"] == cheapest and err["details"]["min_suggested"] == pytest.approx(cheapest * 0.5, abs=0.01)
    assert client.post("/api/orders/bid", json={"liters": 2500, "lat": IZTA[0], "lng": IZTA[1]},
                       headers=LUPITA).status_code == 400
    assert client.post("/api/orders/bid", json={"liters": 0, "lat": 1, "lng": 1, "offer_total": 5},
                       headers=LUPITA).status_code == 400
    ok = client.post("/api/orders/bid", json={"liters": 2500, "lat": IZTA[0], "lng": IZTA[1],
                                              "offer_total": cheapest * 0.5}, headers=LUPITA)
    assert ok.status_code == 201


def test_bid_order_shape(client, clock):
    o = _bid(client, offer=1500)
    assert o["mode"] == "bid" and o["status"] == "draft" and o["max_budget"] == 1500
    assert o["liters_total"] == 2500 and len(o["members"]) == 1 and o["members"][0]["liters"] == 2500
    assert o["offer"] is None and o["bids_open"] == 0 and o["my_report"] is None and o["can_report"] is False


def test_simulated_bids_schedule_and_choose(client, clock):
    o = _bid(client, offer=1800)
    oid = o["id"]
    assert client.get(f"/api/orders/{oid}/bids", headers=ARIANA).status_code == 403
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert b["offer_total"] == 1800 and b["status"] == "draft" and b["bids"] == []
    assert b["suggested"]["low"] <= b["suggested"]["median"]
    counts = []
    for dt in (3, 4, 4, 4, 30):               # t = 3, 7, 11, 15, 45 s: 1, 2, 3, 4, 4 pujas
        clock.t += dt
        counts.append(len(client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()["bids"]))
    assert counts == [1, 2, 3, 4, 4]
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert b == client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()   # determinista
    totals = [(x["total"], x["eta_min"]) for x in b["bids"]]
    assert totals == sorted(totals)
    for x in b["bids"]:
        assert x["status"] == "open" and x["kind"] in ("accept", "counter") and x["distance_km"] <= 25
        assert x["provider"]["tier"] and "is_new" in x["provider"] and x["provider"]["penalized"] is False
        if x["kind"] == "accept":
            assert x["total"] == 1800
        else:
            assert x["total"] % 10 == 0
    assert client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["bids_open"] == 4

    # solo el organizador elige
    code = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["invite_code"]
    assert client.post(f"/api/orders/{oid}/bids/{b['bids'][0]['id']}/choose", headers=ARIANA).status_code == 403
    assert client.post(f"/api/orders/{oid}/bids/999999/choose", headers=LUPITA).status_code == 404
    pick = b["bids"][1]
    r = client.post(f"/api/orders/{oid}/bids/{pick['id']}/choose", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    o = r.get_json()
    assert o["status"] == "offered" and o["version"] == 1 and o["offer"]["total"] == pick["total"]
    assert o["offer"]["provider"]["id"] == pick["provider"]["id"]
    assert o["offer"]["provider_accepted_version"] == o["version"]
    assert o["members"][0]["share"] == pick["total"] and o["bids_open"] == 0
    assert "Elegiste la oferta" in o["negotiation_log"][-1]["message"]
    after = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert sorted(x["status"] for x in after["bids"]) == ["chosen", "rejected", "rejected", "rejected"]
    assert client.post(f"/api/orders/{oid}/bids/{pick['id']}/choose", headers=LUPITA).status_code == 409
    # cliente acepta y paga como en cualquier pedido
    assert client.post(f"/api/orders/{oid}/accept", json={"version": 1, "accept_contract": True}, headers=LUPITA).get_json()["status"] == "accepted"
    assert code


def test_simulated_bid_prices(client, clock):
    quotes = {q["name"]: q["total"] for q in _quotes(client)["quotes"]}
    rich = _bid(client, offer=quotes[max(quotes, key=quotes.get)] * 2)["id"]       # >= 92 % de todas
    clock.t += 60
    b = client.get(f"/api/orders/{rich}/bids", headers=LUPITA).get_json()
    assert {x["total"] for x in b["bids"]} == {b["offer_total"]}
    poor = _bid(client, offer=min(quotes.values()) * 0.5)["id"]
    clock.t += 60
    b = client.get(f"/api/orders/{poor}/bids", headers=LUPITA).get_json()
    for x in b["bids"]:
        q = quotes[x["provider"]["name"]]
        assert x["kind"] == "counter" and abs(x["total"] - q * 0.97) <= 5.01


def test_real_provider_bids_and_requests(client, clock):
    pid = _beto_row()
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    REAL = as_user("user_real_beto")
    oid = _bid(client, offer=1500)["id"]
    reqs = client.get("/api/provider/requests", headers=REAL).get_json()["requests"]
    item = next(i for i in reqs if i["id"] == oid)
    assert item["mode"] == "bid" and item["client_offer"] == 1500 and item["my_bid"] is None

    r = client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=REAL)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["ok"] is True and r.get_json()["bid"]["kind"] == "accept" and r.get_json()["bid"]["total"] == 1500
    r = client.post(f"/api/provider/requests/{oid}/offer", json={"total": 1700}, headers=REAL)
    assert r.get_json()["bid"]["kind"] == "counter" and r.get_json()["bid"]["total"] == 1700
    r = client.post(f"/api/provider/requests/{oid}/offer", json={"total": 1500}, headers=REAL)
    assert r.get_json()["bid"]["kind"] == "accept"
    assert client.post(f"/api/provider/requests/{oid}/offer", json={"total": -3}, headers=REAL).status_code == 400
    assert _sql("SELECT COUNT(*) FROM bids WHERE order_id = %s AND provider_id = %s", (oid, pid))[0][0] == 1
    # no toma la orden
    o = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert o["status"] == "draft" and o["offer"] is None and o["bids_open"] == 1
    item = next(i for i in client.get("/api/provider/requests", headers=REAL).get_json()["requests"] if i["id"] == oid)
    assert item["my_bid"] == {"total": 1500, "kind": "accept", "status": "open"}
    mine = [x for x in client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()["bids"]
            if x["provider"]["id"] == pid]
    assert len(mine) == 1 and mine[0]["total"] == 1500

    # al elegirla, la pipa real debe aceptar ella (no firma sola)
    r = client.post(f"/api/orders/{oid}/bids/{mine[0]['id']}/choose", headers=LUPITA)
    assert r.get_json()["status"] == "offered"
    # y una oferta sobre una orden ya elegida: 409
    assert client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=REAL).status_code == 409


def test_penalized_three_strikes_excluded_from_bids(client, clock):
    pid = _beto_row()
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto', strikes = 3, penalty_until = to_timestamp(%s) "
         "WHERE id = %s", (T0 + 5 * DAY, pid))
    oid = _bid(client, offer=1500)["id"]
    r = client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=as_user("user_real_beto"))
    assert r.status_code == 403 and r.get_json()["error"] == "provider_penalized"


# ================================================================== litros por hogar
def test_patch_my_liters_direct(client, clock):
    o = _direct(client)
    oid = o["id"]
    code = o["invite_code"]
    r = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 4000}, headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    j = r.get_json()
    assert j["liters_total"] == 4000 and j["version"] == 2 and j["status"] == "offered"
    assert j["offer"]["total"] > o["offer"]["total"] and j["members"][0]["liters"] == 4000
    assert j["members"][0]["share"] == j["offer"]["total"]
    assert j["offer"]["provider_accepted_version"] == 2     # pipa simulada reacepta sola
    # validación y permisos
    assert client.patch(f"/api/orders/{oid}/members/me", json={"liters": 0}, headers=LUPITA).status_code == 400
    assert client.patch(f"/api/orders/{oid}/members/me", json={"liters": 100}, headers=ARIANA).status_code == 403
    # no cabe en la pipa asignada (10,000 L)
    r = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 12000}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "capacity_exceeded"
    # un vecino cambia lo suyo
    assert client.post("/api/orders/join", json={"invite_code": code, "liters": 1000}, headers=ARIANA).status_code == 200
    j = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 2000}, headers=ARIANA).get_json()
    assert j["liters_total"] == 6000 and [m["liters"] for m in j["members"]] == [4000, 2000]
    assert sum(m["share"] for m in j["members"]) == pytest.approx(j["offer"]["total"], abs=0.01)
    r = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 7000}, headers=ARIANA)
    assert r.status_code == 409           # 4000 + 7000 > 10,000


def test_patch_my_liters_blocked_after_paying_or_not_editable(client, clock):
    o = _direct(client)
    _fund(client, o["id"])
    r = client.patch(f"/api/orders/{o['id']}/members/me", json={"liters": 1000}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] in ("contract_locked", "order_not_editable", "already_paid")
    o2 = _direct(client)
    client.post(f"/api/orders/{o2['id']}/accept", json={"version": 1, "accept_contract": True}, headers=LUPITA)
    r = client.post(f"/api/orders/{o2['id']}/pay", json={"idempotency_key": "kk1"}, headers=LUPITA)
    assert r.status_code == 200
    _sql("UPDATE orders SET status = 'draft', contract = NULL, contract_signed_at = NULL WHERE id = %s",
         (o2["id"],))   # forzado: pagó pero editable
    r = client.patch(f"/api/orders/{o2['id']}/members/me", json={"liters": 1000}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "already_paid"


def test_patch_my_liters_negotiated(client, clock):
    r = client.post("/api/orders", json={"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos"},
                    headers=LUPITA)
    oid = r.get_json()["order_id"]
    j = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 3000}, headers=LUPITA).get_json()
    assert j["liters_total"] == 3000 and j["status"] == "draft" and j["mode"] == "negotiated"


def test_patch_my_liters_bid_without_and_with_provider(client, clock):
    oid = _bid(client, liters=1000, offer=3000)["id"]
    clock.t += 60
    bids = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()["bids"]
    assert len(bids) == 4
    # sin pipa elegida: presupuesto proporcional y se borran las pujas abiertas
    j = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 2000}, headers=LUPITA).get_json()
    assert j["liters_total"] == 2000 and j["max_budget"] == 6000 and j["bids_open"] == 0
    assert j["status"] == "draft" and j["version"] == 0
    # las pujas se regeneran con los litros nuevos
    bids = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()["bids"]
    assert bids and all(x["status"] == "open" for x in bids)
    pick = bids[0]
    o = client.post(f"/api/orders/{oid}/bids/{pick['id']}/choose", headers=LUPITA).get_json()
    assert o["offer"]["total"] == pick["total"] and o["version"] == 1
    # con pipa elegida: total proporcional, versión sube y la simulada reacepta sola
    j = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 1000}, headers=LUPITA).get_json()
    assert j["offer"]["total"] == pytest.approx(pick["total"] / 2, abs=0.01)
    assert j["version"] == 2 and j["offer"]["provider_accepted_version"] == 2 and j["status"] == "offered"
    assert j["members"][0]["share"] == j["offer"]["total"]
    cap = _sql("SELECT capacity_l FROM providers WHERE id = %s", (pick["provider"]["id"],))[0][0]
    r = client.patch(f"/api/orders/{oid}/members/me", json={"liters": cap + 1}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "capacity_exceeded"


def test_patch_my_liters_bid_real_provider_must_reaccept(client, clock):
    pid = _beto_row()
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    REAL = as_user("user_real_beto")
    oid = _bid(client, liters=1000, offer=1500)["id"]
    client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=REAL)
    bid = next(x for x in client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()["bids"]
               if x["provider"]["id"] == pid)
    client.post(f"/api/orders/{oid}/bids/{bid['id']}/choose", headers=LUPITA)
    j = client.patch(f"/api/orders/{oid}/members/me", json={"liters": 2000}, headers=LUPITA).get_json()
    assert j["offer"]["total"] == 3000 and j["version"] == 2 and j["offer"]["provider_accepted_version"] is None


def test_join_bid_order_scales_offer(client, clock):
    o = _bid(client, liters=1000, offer=1500)
    j = client.post("/api/orders/join", json={"invite_code": o["invite_code"], "liters": 1000}, headers=ARIANA).get_json()
    assert j["liters_total"] == 2000 and j["max_budget"] == 3000


# ================================================================== reportes
def test_report_rules_and_serialization(client, clock):
    o = _direct(client)
    oid = o["id"]
    assert o["can_report"] is False and o["my_report"] is None
    r = client.post(f"/api/orders/{oid}/report", json={"category": "calidad_agua"}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "payment_required"      # aún no paga
    _fund(client, oid)
    assert client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["can_report"] is True
    assert client.post(f"/api/orders/{oid}/report", json={"category": "calidad_agua"}, headers=ARIANA).status_code == 403
    assert client.post(f"/api/orders/{oid}/report", json={"category": "xx"}, headers=LUPITA).status_code == 400
    r = client.post(f"/api/orders/{oid}/report", json={"category": "calidad_agua",
                                                       "description": "Venía turbia  " + "x" * 2000}, headers=LUPITA)
    assert r.status_code == 201, r.get_json()
    rep, sup = r.get_json()["report"], r.get_json()["support"]
    assert re.fullmatch(r"AC-[A-Z0-9]{6}", rep["folio"]) and rep["status"] == "pendiente"
    assert sup["email"] == "holahihola5@gmail.com"
    assert sup["mailto"].startswith("mailto:holahihola5@gmail.com?subject=" + quote(f"Reporte {rep['folio']} · Pedido #{oid}", safe=""))
    assert "&body=" in sup["mailto"] and " " not in sup["mailto"]
    assert len(_sql("SELECT description FROM reports")[0][0]) == 1000
    assert client.post(f"/api/orders/{oid}/report", json={"category": "trato"}, headers=LUPITA).status_code == 409
    j = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert j["can_report"] is False and j["my_report"] == {"folio": rep["folio"], "category": "calidad_agua",
                                                          "status": "pendiente"}
    # pendiente no toca la reputación
    p = _sql("SELECT strikes, penalty_until FROM providers WHERE clerk_user_id = 'demo_beto'")[0]
    assert p == (0, None)
    assert client.get("/api/provider/reputation", headers=BETO).get_json()["reports"]["pendiente"] == 1


def test_admin_endpoints_and_verification(client, clock, monkeypatch):
    o = _direct(client)
    _fund(client, o["id"])
    rep = client.post(f"/api/orders/{o['id']}/report", json={"category": "no_llego"}, headers=LUPITA).get_json()["report"]
    monkeypatch.delenv("ADMIN_TOKEN", raising=False)
    assert client.get("/api/admin/reports").status_code == 404
    assert client.post(f"/api/admin/reports/{rep['id']}/resolve", json={"status": "verificado"}).status_code == 404
    monkeypatch.setenv("ADMIN_TOKEN", "s3cret")
    H = {"X-Admin-Token": "s3cret"}
    assert client.get("/api/admin/reports").status_code == 401
    assert client.get("/api/admin/reports", headers={"X-Admin-Token": "mal"}).status_code == 401
    lst = client.get("/api/admin/reports?status=pendiente", headers=H).get_json()["reports"]
    assert len(lst) == 1 and lst[0]["folio"] == rep["folio"] and lst[0]["order"]["id"] == o["id"]
    assert lst[0]["provider"]["name"] == "Pipas Don Beto" and lst[0]["household"]["id"]
    assert client.get("/api/admin/reports?status=bla", headers=H).status_code == 400
    assert client.post(f"/api/admin/reports/{rep['id']}/resolve", json={"status": "bla"}, headers=H).status_code == 400
    assert client.post("/api/admin/reports/9999/resolve", json={"status": "verificado"}, headers=H).status_code == 404

    r = client.post(f"/api/admin/reports/{rep['id']}/resolve", json={"status": "verificado", "note": "Visita ok"}, headers=H)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["status"] == "verificado" and r.get_json()["resolution_note"] == "Visita ok"
    assert client.post(f"/api/admin/reports/{rep['id']}/resolve", json={"status": "descartado"}, headers=H).status_code == 409
    assert client.get("/api/admin/reports?status=pendiente", headers=H).get_json()["reports"] == []
    # verificado sí: observación 7 días
    row = _sql("SELECT strikes, EXTRACT(EPOCH FROM penalty_until), penalty_reason FROM providers "
               "WHERE clerk_user_id = 'demo_beto'")[0]
    assert row[0] == 1 and float(row[1]) == pytest.approx(T0 + 7 * DAY) and "verificado" in row[2]
    rp = client.get("/api/provider/reputation", headers=BETO).get_json()
    assert rp["penalized"] is True and rp["tier"] == "observacion" and rp["strikes"] == 1
    assert rp["penalty_reason"] and rp["reports"] == {"pendiente": 0, "verificado": 1, "descartado": 0}
    assert rp["is_new"] is False and rp["advice"] and isinstance(rp["recent"], list)
    beto = next(q for q in _quotes(client)["quotes"] if q["name"] == "Pipas Don Beto")
    assert beto["penalized"] is True and beto["tier"] == "observacion"
    names = [q["name"] for q in _quotes(client)["quotes"]]
    assert names[-1] == "Pipas Don Beto" or fleet.tier_rank(beto["tier"]) == 4


def test_discarded_or_other_category_does_not_penalize(client, clock, monkeypatch):
    monkeypatch.setenv("ADMIN_TOKEN", "s3cret")
    H = {"X-Admin-Token": "s3cret"}
    o1, o2 = _direct(client), _direct(client)
    _fund(client, o1["id"])
    _fund(client, o2["id"], 1)
    r1 = client.post(f"/api/orders/{o1['id']}/report", json={"category": "calidad_agua"}, headers=LUPITA).get_json()["report"]
    r2 = client.post(f"/api/orders/{o2['id']}/report", json={"category": "trato"}, headers=LUPITA).get_json()["report"]
    client.post(f"/api/admin/reports/{r1['id']}/resolve", json={"status": "descartado"}, headers=H)
    client.post(f"/api/admin/reports/{r2['id']}/resolve", json={"status": "verificado"}, headers=H)
    assert _sql("SELECT strikes, penalty_until FROM providers WHERE clerk_user_id = 'demo_beto'")[0] == (0, None)


# ================================================================== reputación y castigos
def _rate(pid, stars, comment, at_ts):
    hid = _sql("INSERT INTO households (clerk_user_id) VALUES (%s) RETURNING id", (f"r_{pid}_{stars}_{at_ts}_{comment}",))[0][0]
    oid = _sql("INSERT INTO orders (organizer_id, invite_code, status, provider_id, total_price) "
               "VALUES (%s, %s, 'delivered', %s, 100) RETURNING id", (hid, f"R{abs(hash((hid, at_ts))) % 10**8}", pid))[0][0]
    _sql("INSERT INTO ratings (order_id, household_id, provider_id, stars, comment, created_at) "
         "VALUES (%s, %s, %s, %s, %s, to_timestamp(%s))", (oid, hid, pid, stars, comment, at_ts))


def _evaluate(pid, now):
    with get_conn() as conn:
        return reputation_service.evaluate(conn, pid, now=now)


def test_complaint_keywords():
    for text in ("El agua venía sucia", "Estaba TURBIA", "mal olor", "mala calidad", "No llegó",
                 "nunca llegó", "viene incompleta", "me dieron menos litros"):
        assert reputation_service.is_complaint(text), text
    for text in ("Muy bien", "color bonito", "llegó tarde", None, ""):
        assert not reputation_service.is_complaint(text), text
    assert [reputation_service.penalty_days(n) for n in (1, 2, 3, 4, 9)] == [7, 15, 30, 30, 30]


def test_low_average_rule_needs_three_ratings(client, clock):
    pid = _beto_row()
    _rate(pid, 3, None, T0 - DAY)
    _rate(pid, 3, None, T0 - DAY + 1)
    assert _evaluate(pid, T0)["triggered"] is False          # solo 2 calificaciones
    _rate(pid, 4, None, T0 - 40 * DAY)                        # fuera de la ventana de 30 días
    assert _evaluate(pid, T0)["triggered"] is False
    _rate(pid, 4, None, T0 - 2 * DAY)                         # 3 en ventana: promedio 3.33 < 3.5
    s = _evaluate(pid, T0)
    assert s["triggered"] is True and s["strikes"] == 1 and "Promedio bajo" in s["reasons"][0]


def test_complaint_rule_needs_two_low_ratings_with_keywords(client, clock):
    pid = _beto_row()
    for i in range(4):                                        # promedio alto: la regla de promedio no salta
        _rate(pid, 5, None, T0 - DAY - i)
    _rate(pid, 5, "El agua venía sucia", T0 - DAY)            # 5 estrellas no cuenta
    _rate(pid, 2, "malo", T0 - DAY + 1)                       # sin palabra clave no cuenta
    _rate(pid, 1, "No llegó nunca", T0 - DAY + 2)
    assert _evaluate(pid, T0)["triggered"] is False
    _rate(pid, 2, "El agua estaba turbia", T0 - DAY + 3)
    s = _evaluate(pid, T0)
    assert s["triggered"] is True and "Quejas" in s["reasons"][0]


def test_penalty_escalation_7_15_30_and_exclusion(client, clock):
    pid = _beto_row()

    def bad_batch(at):
        for i in range(3):
            _rate(pid, 2, f"mala {i}", at + i)

    bad_batch(T0 - DAY)
    s = _evaluate(pid, T0)
    assert s["strikes"] == 1 and s["penalty_until"].timestamp() == pytest.approx(T0 + 7 * DAY)
    # ya castigada: no suma otro strike
    bad_batch(T0 + DAY)
    s = _evaluate(pid, T0 + 2 * DAY)
    assert s["triggered"] is False and s["strikes"] == 1
    # vencido el castigo: la evidencia posterior al primer castigo sí cuenta (la anterior ya no)
    assert _evaluate(pid, T0 + 8 * DAY)["strikes"] == 2
    p2 = _sql("SELECT EXTRACT(EPOCH FROM penalty_until) FROM providers WHERE id = %s", (pid,))[0][0]
    assert float(p2) == pytest.approx(T0 + 8 * DAY + 15 * DAY)
    # sin evidencia nueva después de ese castigo no hay tercer strike
    assert _evaluate(pid, T0 + 24 * DAY)["triggered"] is False
    # evidencia nueva -> tercer strike: 30 días y fuera de cotizaciones
    bad_batch(T0 + 24 * DAY - 100)
    s = _evaluate(pid, T0 + 24 * DAY)
    assert s["strikes"] == 3 and s["penalty_until"].timestamp() == pytest.approx(T0 + 24 * DAY + 30 * DAY)
    clock.t = T0 + 25 * DAY
    names = [q["name"] for q in _quotes(client)["quotes"]]
    assert "Pipas Don Beto" not in names
    r = client.post("/api/orders/direct", json={"provider_id": pid, "liters": 2500, "lat": IZTA[0], "lng": IZTA[1]},
                    headers=LUPITA)
    assert r.status_code in (404, 409)
    # al vencer los 30 días vuelve a aparecer (con su nivel normal)
    clock.t = T0 + 24 * DAY + 31 * DAY
    assert "Pipas Don Beto" in [q["name"] for q in _quotes(client)["quotes"]]


def test_rate_endpoint_runs_evaluation(client, clock):
    pid = _beto_row()
    for i in range(2):
        _rate(pid, 2, f"mal {i}", T0 - DAY + i)
    o = _direct(client)
    _fund(client, o["id"])
    clock.t += 200
    client.get(f"/api/orders/{o['id']}/tracking", headers=LUPITA)
    assert client.post(f"/api/orders/{o['id']}/confirm", json={"ok": True}, headers=LUPITA).status_code == 200
    r = client.post(f"/api/orders/{o['id']}/rate", json={"stars": 1, "comment": "pésimo"}, headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["provider_rating"]["tier"] == "observacion"      # 3 calificaciones, promedio < 3.5
    assert _sql("SELECT strikes FROM providers WHERE id = %s", (pid,))[0][0] == 1
    # nuevo = sin calificaciones
    rp = client.get("/api/provider/reputation", headers=as_user("demo_pipa_8")).get_json()
    assert rp["is_new"] is True and rp["tier"] == "nuevo" and rp["rating_avg"] is None


def test_provider_brief_in_order_offer(client, clock):
    o = _direct(client)
    prov = o["offer"]["provider"]
    assert prov["is_new"] is False and prov["penalized"] is False and prov["tier"] == "oro"
    assert o["offer"]["taxes"]["total"] == o["offer"]["total"]
    assert o["offer"]["taxes"]["water"] + o["offer"]["taxes"]["service"] == pytest.approx(o["offer"]["total"], abs=0.01)
    assert o["offer"]["weather_label"] is None          # el servicio de clima no respondió


def test_bid_advice_after_three_minutes_and_raise_offer(client, clock):
    quotes = {q["name"]: q["total"] for q in _quotes(client)["quotes"]}
    oid = _bid(client, offer=round(min(quotes.values()) * 0.6))["id"]
    clock.t += 60
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert b["bids"] and all(x["kind"] == "counter" for x in b["bids"])
    assert b["advice"] == {"ready": False, "wait_s": 120}
    clock.t += 125
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    adv = b["advice"]
    assert adv["ready"] and adv["suggested_offer"] > b["offer_total"]
    assert adv["lowest_counter"] == min(x["total"] for x in b["bids"])
    assert adv["tips"] and "Nadie aceptó" in adv["message"]
    # solo el organizador sube la oferta; muy baja -> 400
    assert client.post(f"/api/orders/{oid}/offer", json={"offer_total": adv["suggested_offer"]},
                       headers=BETO).status_code in (403, 404)
    assert client.post(f"/api/orders/{oid}/offer", json={"offer_total": 1},
                       headers=LUPITA).get_json()["error"]["code"] == "offer_too_low"
    r = client.post(f"/api/orders/{oid}/offer", json={"offer_total": adv["suggested_offer"]}, headers=LUPITA)
    assert r.status_code == 200 and r.get_json()["max_budget"] == adv["suggested_offer"]
    # las pipas demo vuelven a pujar con el precio nuevo y el reloj del consejo se reinicia
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert b["bids"] == [] and b["elapsed_s"] == 0
    clock.t += 60
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert any(x["kind"] == "accept" for x in b["bids"]) and b["advice"] is None
