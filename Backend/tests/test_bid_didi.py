"""Oferta estilo DiDi: aceptar / contraofertar / rechazar, pipas de relleno, rechazo del cliente,
oferta dirigida a una pipa y conversión a oferta abierta."""

from decimal import Decimal

import pytest

from conftest import as_user
from services import bid_service
from test_v2 import ARIANA, BETO, IZTA, LUPITA, _beto_id, _beto_row, _bid, _quotes, _sql, clock  # noqa: F401

FAR = (19.71, -98.97)      # Tecámac: lejos de todas las pipas sembradas


def _get(client, oid):
    return client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()


def _post_bid(client, offer, liters=1000, loc=IZTA, **extra):
    r = client.post("/api/orders/bid", json={"liters": liters, "lat": loc[0], "lng": loc[1],
                                             "offer_total": offer, **extra}, headers=LUPITA)
    return r


@pytest.mark.parametrize("offer,kind", [(920, "accept"), (1000, "accept"), (919.9, "counter"),
                                        (700, "counter"), (699.9, "reject"), (100, "reject")])
def test_decide_thresholds(offer, kind):
    k, total, reason = bid_service.decide(Decimal(str(offer)), Decimal("1000"))
    assert k == kind
    if k == "accept":
        assert total == Decimal(str(offer)) and reason is None
    elif k == "counter":
        assert Decimal(str(offer)) <= total <= Decimal("1000") and total % 10 == 0 and reason is None
    else:
        assert total == Decimal("1000") and reason == "Muy por debajo de su tarifa"


def test_counter_is_midpoint_rounded_to_ten():
    assert bid_service.decide(Decimal("800"), Decimal("1000")) == ("counter", Decimal("900.00"), None)
    assert bid_service.decide(Decimal("915"), Decimal("1000"))[1] == Decimal("960.00")


def test_fallback_candidates_when_nothing_in_range(client, clock):
    oid = _post_bid(client, 5000, loc=FAR).get_json()["id"]
    clock.t += 60
    b = _get(client, oid)
    assert len(b["bids"]) >= 1                       # antes: cero respuestas
    assert all(60 >= x["distance_km"] > 25 for x in b["bids"])
    assert b == _get(client, oid)                    # determinista
    assert b["pending"] == 0 and b["no_capacity"] is None


def test_no_capacity_message_data(client, clock):
    r = _post_bid(client, 40000, liters=30000)       # ninguna pipa carga 30,000 L
    assert r.status_code == 201
    oid = r.get_json()["id"]
    clock.t += 60
    b = _get(client, oid)
    assert b["bids"] == [] and b["no_capacity"]["liters"] == 30000
    assert b["no_capacity"]["max_liters"] < 30000


def test_reject_all_and_guidance(client, clock):
    cheapest = min(q["total"] for q in _quotes(client, 1000)["quotes"])
    oid = _post_bid(client, cheapest * 0.5).get_json()["id"]
    clock.t += 3
    b = _get(client, oid)
    assert b["all_rejected"] is False and b["pending"] > 0    # aún faltan pipas por responder
    clock.t += 60
    b = _get(client, oid)
    assert b["bids"] and all(x["kind"] == "reject" and x["status"] == "rejected" for x in b["bids"])
    assert b["all_rejected"] is True and b["pending"] == 0
    assert b["recommended_offer"] > b["offer_total"]
    assert client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["bids_open"] == 0
    # subir al precio recomendado: ahora alguna acepta
    assert client.post(f"/api/orders/{oid}/offer", json={"offer_total": b["recommended_offer"]},
                       headers=LUPITA).status_code == 200
    clock.t += 60
    b = _get(client, oid)
    assert any(x["kind"] == "accept" for x in b["bids"]) and b["all_rejected"] is False


def test_client_rejects_a_counter(client, clock):
    q = _quotes(client, 1000)["quotes"]
    oid = _post_bid(client, round(min(x["total"] for x in q) * 0.85)).get_json()["id"]
    clock.t += 60
    b = _get(client, oid)
    counter = next(x for x in b["bids"] if x["kind"] == "counter")
    assert client.post(f"/api/orders/{oid}/bids/{counter['id']}/reject", headers=ARIANA).status_code == 403
    assert client.post(f"/api/orders/{oid}/bids/999999/reject", headers=LUPITA).status_code == 404
    r = client.post(f"/api/orders/{oid}/bids/{counter['id']}/reject", headers=LUPITA)
    assert r.status_code == 200
    after = _get(client, oid)
    mine = next(x for x in after["bids"] if x["id"] == counter["id"])
    assert mine["status"] == "rejected" and mine["kind"] == "counter"
    assert len(after["bids"]) == len(b["bids"])             # no vuelve a pujar solo
    assert client.post(f"/api/orders/{oid}/bids/{counter['id']}/choose", headers=LUPITA).status_code == 409
    assert client.post(f"/api/orders/{oid}/bids/{counter['id']}/reject", headers=LUPITA).status_code == 409


def test_targeted_offer_to_simulated_pipa(client, clock):
    pid = _beto_id(client)
    quote = next(x["total"] for x in _quotes(client, 1000)["quotes"] if x["name"] == "Pipas Don Beto")
    r = _post_bid(client, quote, provider_id=pid)
    assert r.status_code == 201 and r.get_json()["target_provider_id"] == pid
    oid = r.get_json()["id"]
    clock.t += 3
    b = _get(client, oid)
    assert [x["provider"]["id"] for x in b["bids"]] == [pid] and b["bids"][0]["kind"] == "accept"
    assert b["target_provider_id"] == pid
    # oferta baja a otra pipa dirigida: rechaza (2 h después: la pipa ya no está apartada por la primera)
    clock.t += 2 * 3600
    oid2 = _post_bid(client, quote * 0.4, provider_id=pid).get_json()["id"]
    clock.t += 5
    b = _get(client, oid2)
    assert len(b["bids"]) == 1 and b["bids"][0]["kind"] == "reject" and b["all_rejected"] is True


def test_targeted_validation(client, clock):
    assert _post_bid(client, 900, provider_id=999999).status_code == 404
    assert _post_bid(client, 900, provider_id="x").status_code == 400
    r = _post_bid(client, 900, liters=1000, provider_id=_beto_id(client))
    assert r.status_code == 201
    # capacidad: Beto no carga 100,000 L
    r = _post_bid(client, 90000, liters=100000, provider_id=_beto_id(client))
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "capacity_exceeded"


def test_targeted_real_pipa_demo_auto_answer(client, clock, monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.01")
    pid = _beto_row()
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    REAL = as_user("user_real_beto")
    OTRA = as_user("demo_beto")
    quote = next(x["total"] for x in _quotes(client, 1000)["quotes"] if x["name"] == "Pipas Don Beto")
    oid = _post_bid(client, round(quote * 0.8), provider_id=pid).get_json()["id"]
    # aparece en sus solicitudes
    reqs = client.get("/api/provider/requests", headers=REAL).get_json()["requests"]
    item = next(i for i in reqs if i["id"] == oid)
    assert item["targeted"] is True and item["my_bid"] is None
    clock.t += 15
    b = _get(client, oid)
    assert b["bids"] == [] and b["pending"] == 1               # todavía no responde
    clock.t += 6
    b = _get(client, oid)
    assert len(b["bids"]) == 1 and b["bids"][0]["kind"] == "counter" and b["pending"] == 0
    assert b["bids"][0]["provider"]["id"] == pid
    # otra pipa real no puede pujar en una oferta dirigida
    other = _sql("SELECT id FROM providers WHERE id <> %s AND active ORDER BY id LIMIT 1", (pid,))[0][0]
    _sql("UPDATE providers SET clerk_user_id = 'user_other' WHERE id = %s", (other,))
    assert client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=as_user("user_other")).status_code == 403
    assert all(i["id"] != oid for i in client.get("/api/provider/requests",
                                                   headers=as_user("user_other")).get_json()["requests"])


def test_targeted_real_pipa_no_auto_answer_without_demo(client, clock):
    pid = _beto_row()
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    oid = _post_bid(client, 900, provider_id=pid).get_json()["id"]
    clock.t += 120
    b = _get(client, oid)
    assert b["bids"] == [] and b["pending"] == 1


def test_convert_targeted_to_open_offer(client, clock):
    pid = _beto_id(client)
    quote = next(x["total"] for x in _quotes(client, 1000)["quotes"] if x["name"] == "Pipas Don Beto")
    oid = _post_bid(client, round(quote * 0.4), provider_id=pid).get_json()["id"]
    clock.t += 10
    assert _get(client, oid)["all_rejected"] is True
    assert client.post(f"/api/orders/{oid}/open-to-all", headers=ARIANA).status_code == 403
    r = client.post(f"/api/orders/{oid}/open-to-all", headers=LUPITA)
    assert r.status_code == 200 and r.get_json()["target_provider_id"] is None
    assert client.post(f"/api/orders/{oid}/open-to-all", headers=LUPITA).status_code == 409
    clock.t += 60
    b = _get(client, oid)
    assert len(b["bids"]) > 1 and b["target_provider_id"] is None
    # la respuesta de la pipa original se conserva
    assert sum(1 for x in b["bids"] if x["provider"]["id"] == pid) == 1
