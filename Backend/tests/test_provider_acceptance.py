"""Primero acepta la pipa, luego firma y paga el cliente (aplica a todos los pedidos).

Pedido nuevo -> esperando a la pipa (sin firma ni pago) -> la pipa acepta (o una contraoferta se acepta)
-> el cliente firma y paga. Si la pipa rechaza, el pedido queda cancelado por rechazo y "Buscar otra pipa"
lo clona hacia las demás pipas sin volver a llenar nada.
"""

import pytest

from conftest import as_user
from services import order_service
from test_v3 import ARIANA, BETO, IZTA, LUPITA, _accept, _beto_id, _direct, _sql, clock  # noqa: F401

H = 3600
REAL = as_user("user_real_beto")


@pytest.fixture()
def real_beto(client):
    """Don Beto con cuenta real de Clerk: no contesta solo."""
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (_beto_id(client),))
    yield REAL
    _sql("UPDATE providers SET clerk_user_id = 'demo_beto' WHERE id = %s", (_beto_id(client),))


@pytest.fixture()
def slow_sim(monkeypatch):
    """La pipa de demo tarda 20 s en contestar (el valor real), no al instante como en las demás pruebas."""
    monkeypatch.setattr(order_service, "SIM_ANSWER_DELAY_S", 20)


def _get(client, oid, headers=LUPITA):
    return client.get(f"/api/orders/{oid}", headers=headers).get_json()


def _try_accept(client, oid, headers=LUPITA, version=1):
    return client.post(f"/api/orders/{oid}/accept", json={"version": version, "accept_contract": True},
                       headers=headers)


def _provider_accept(client, oid, headers=REAL, version=1):
    r = client.post(f"/api/provider/orders/{oid}/accept", json={"version": version, "accept_contract": True},
                    headers=headers)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def _answer_sim(oid, seconds=30):
    """Pasan `seconds` desde que se envió el pedido (la espera de la pipa demo corre sobre el reloj de la BD)."""
    _sql("UPDATE negotiation_log SET created_at = created_at - make_interval(secs => %s) WHERE order_id = %s",
         (seconds, oid))


def _pay(client, oid, headers=LUPITA):
    return client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": f"k-{oid}"}, headers=headers)


# ------------------------------------------------------------------ pipa simulada
def test_new_order_waits_for_sim_pipa_then_client_signs_and_pays(client, clock, slow_sim):
    o = _direct(client, clock)
    oid = o["id"]
    assert o["status"] == "offered" and o["provider_response"] == "pending"
    assert o["offer"]["provider_accepted_version"] is None and o["funding_deadline"] is None
    assert o["provider_name"] == "Pipas Don Beto"

    # firmar y pagar: 409 mientras la pipa no responde
    r = _try_accept(client, oid)
    assert r.status_code == 409 and r.get_json()["error"] == "provider_not_accepted"
    assert _pay(client, oid).status_code == 409
    assert client.post(f"/api/orders/{oid}/codi/charge", json={}, headers=LUPITA).status_code in (409, 400)
    assert _get(client, oid)["funding_deadline"] is None            # el plazo no corre

    # a los 20 s la pipa demo contesta sola
    _answer_sim(oid, 30)
    g = _get(client, oid)
    assert g["provider_response"] == "accepted" and g["offer"]["provider_accepted_version"] == 1
    clock.t += 90
    j = _try_accept(client, oid)
    assert j.status_code == 200, j.get_json()
    j = j.get_json()
    assert j["status"] == "accepted" and j["contract_signed"] is True
    # el plazo para juntar el pago arranca con la aceptación, no con la creación del pedido
    assert j["funding_deadline"] is not None and j["seconds_to_deadline"] == 30 * 60
    assert _pay(client, oid).get_json()["status"] == "funded"


def test_my_orders_lists_provider_response(client, clock, slow_sim):
    o = _direct(client, clock)
    mine = next(x for x in client.get("/api/orders/mine", headers=LUPITA).get_json() if x["id"] == o["id"])
    assert mine["provider_response"] == "pending"
    _answer_sim(o["id"])
    mine = next(x for x in client.get("/api/orders/mine", headers=LUPITA).get_json() if x["id"] == o["id"])
    assert mine["provider_response"] == "accepted"


def test_group_members_cannot_sign_until_pipa_accepts(client, clock, slow_sim):
    o = _direct(client, clock)
    oid = o["id"]
    code = o["invite_code"]
    # el link de invitación se puede compartir mientras se espera
    assert client.get(f"/api/orders/invite/{code}", headers=ARIANA).status_code == 200
    j = client.post("/api/orders/join", json={"invite_code": code, "liters": 1000}, headers=ARIANA)
    assert j.status_code == 200, j.get_json()
    v = j.get_json()["version"]
    assert j.get_json()["provider_response"] == "pending"
    for h in (LUPITA, ARIANA):
        r = _try_accept(client, oid, h, version=v)
        assert r.status_code == 409 and r.get_json()["error"] == "provider_not_accepted"
    _answer_sim(oid)
    assert _try_accept(client, oid, LUPITA, version=v).status_code == 200
    assert _try_accept(client, oid, ARIANA, version=v).get_json()["status"] == "accepted"


# ------------------------------------------------------------------ pipa real
def test_real_pipa_must_accept_before_client_signs(client, clock, real_beto):
    o = _direct(client, clock)
    oid = o["id"]
    assert o["provider_response"] == "pending"
    r = _try_accept(client, oid)
    assert r.status_code == 409 and r.get_json()["error"] == "provider_not_accepted"
    assert _pay(client, oid).status_code == 409
    # la pipa lo ve en sus pedidos por aceptar
    mine = client.get("/api/provider/orders", headers=real_beto).get_json()
    assert [x["id"] for x in mine] == [oid] and mine[0]["provider_response"] == "pending"

    acc = _provider_accept(client, oid)
    assert acc["status"] == "offered" and acc["provider_response"] == "accepted"   # aún sin firma del cliente
    assert acc["funding_deadline"] is None
    j = _try_accept(client, oid).get_json()
    assert j["status"] == "accepted" and j["funding_deadline"] is not None
    assert _pay(client, oid).get_json()["status"] == "funded"


def test_pipa_reject_cancels_and_search_another_clones(client, clock, real_beto):
    o = _direct(client, clock, hours=3, liters=2000)
    oid = o["id"]
    r = client.post(f"/api/provider/orders/{oid}/reject", json={"reason": "No llego a esa zona"},
                    headers=real_beto)
    assert r.status_code == 200, r.get_json()
    j = r.get_json()
    assert j["status"] == "cancelled" and j["cancel_reason"] == "provider_rejected"
    assert j["provider_response"] == "rejected" and j["can_search_another"] is True
    assert j["cancellation"]["by"] == "provider" and j["cancellation"]["reason"] == "No llego a esa zona"
    assert j["cancellation"]["penalty"] == 0
    # el cliente ya no puede firmar ni pagar un pedido rechazado
    assert _try_accept(client, oid).status_code == 409
    assert _pay(client, oid).status_code == 409
    # y el pedido sigue en su historial
    assert any(x["id"] == oid and x["status"] == "cancelled"
               for x in client.get("/api/orders/mine", headers=LUPITA).get_json())

    r = client.post(f"/api/orders/{oid}/search-another", json={}, headers=LUPITA)
    assert r.status_code == 201, r.get_json()
    n = r.get_json()
    assert n["id"] != oid and n["status"] == "draft" and n["mode"] == "bid"
    assert n["liters_total"] == 2000 and n["delivery_mode"] == "scheduled"
    assert n["scheduled_at"] == o["scheduled_at"] and n["max_budget"] == o["offer"]["total"]
    assert n["lat"] == o["lat"] and n["lng"] == o["lng"] and n["address"] == o["address"]
    assert n["target_provider_id"] is None                    # abierta a todas las pipas cercanas
    assert _get(client, oid)["can_search_another"] is False   # ya se usó: no se clona dos veces
    r = client.post(f"/api/orders/{oid}/search-another", json={}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "already_retried"


def test_search_another_only_for_organizer_and_rejected_or_waiting(client, clock, real_beto):
    o = _direct(client, clock)
    assert client.post(f"/api/orders/{o['id']}/search-another", json={}, headers=ARIANA).status_code == 403
    # esperando respuesta: se cancela sin costo y se abre a las demás pipas
    r = client.post(f"/api/orders/{o['id']}/search-another", json={}, headers=LUPITA)
    assert r.status_code == 201, r.get_json()
    old = _get(client, o["id"])
    assert old["status"] == "cancelled" and old["cancellation"]["penalty"] == 0
    # un pedido aceptado y firmado no se puede "buscar otra"
    o2 = _direct(client, clock)
    _provider_accept(client, o2["id"])
    _try_accept(client, o2["id"])
    r = client.post(f"/api/orders/{o2['id']}/search-another", json={}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "cannot_search_another"


def test_search_another_with_passed_schedule_asks_to_reorder(client, clock, real_beto):
    o = _direct(client, clock, hours=2)
    client.post(f"/api/provider/orders/{o['id']}/reject", json={}, headers=real_beto)
    clock.t += 3 * H
    r = client.post(f"/api/orders/{o['id']}/search-another", json={}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "schedule_passed"


def test_counter_offer_accepted_counts_as_acceptance(client, clock, real_beto):
    """Oferta propia dirigida: la pipa contraoferta; al aceptarla el cliente cuenta como aceptación y firma."""
    b = client.post("/api/orders/bid", json={"liters": 2000, "lat": IZTA[0], "lng": IZTA[1], "offer_total": 1300,
                                             "provider_id": _beto_id(client)}, headers=LUPITA)
    assert b.status_code == 201, b.get_json()
    oid = b.get_json()["id"]
    # mientras la pipa no contesta no hay nada que firmar
    assert b.get_json()["status"] == "draft" and b.get_json()["provider_response"] is None
    assert _try_accept(client, oid, version=0).status_code == 409
    r = client.post(f"/api/provider/requests/{oid}/offer", json={"total": 1500}, headers=real_beto)
    assert r.status_code == 200, r.get_json()
    bid_id = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()["bids"][0]["id"]
    ch = client.post(f"/api/orders/{oid}/bids/{bid_id}/choose", json={}, headers=LUPITA)
    assert ch.status_code == 200, ch.get_json()
    c = ch.get_json()
    assert c["status"] == "offered" and c["provider_response"] == "accepted" and c["offer"]["total"] == 1500
    j = _try_accept(client, oid, version=c["version"])
    assert j.status_code == 200 and j.get_json()["status"] == "accepted"


def test_no_offer_state_has_no_response(client, clock):
    r = client.post("/api/orders", json={"text": "Necesito 2500 litros en Iztapalapa, máximo 100 pesos"}, headers=LUPITA)
    assert r.status_code == 201
    assert r.get_json()["order"]["provider_response"] is None
