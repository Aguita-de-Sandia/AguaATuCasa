"""Flujo completo de la demo: Lupita + Ariana compran 5,000 L a Don Beto."""

from conftest import as_user

LUPITA = as_user("t_lupita")
ARIANA = as_user("t_ariana")
BETO = as_user("demo_beto")  # clerk_user_id de Pipas Don Beto en seed.sql
OTRO = as_user("t_intruso")


def _setup_roles(client):
    assert client.post("/api/me/role", json={"role": "solicitante", "name": "Lupita"}, headers=LUPITA).status_code == 200
    assert client.post("/api/me/role", json={"role": "vecino", "name": "Ariana"}, headers=ARIANA).status_code == 200
    r = client.post("/api/me/role", json={"role": "proveedor", "name": "Don Beto"}, headers=BETO)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["provider"]["name"] == "Pipas Don Beto"


def _create_group_order(client):
    _setup_roles(client)
    r = client.post(
        "/api/orders",
        json={"text": "Necesito 2500 litros hoy en Iztapalapa de 4 a 7pm, máximo 1000 pesos entre las dos"},
        headers=LUPITA,
    )
    assert r.status_code == 201, r.get_json()
    body = r.get_json()
    oid, code = body["order_id"], body["invite_code"]
    assert body["parsed"]["liters"] == 2500
    assert body["parsed"]["zone"].lower() == "iztapalapa"
    assert float(body["parsed"]["max_budget"]) == 1000

    r = client.post("/api/orders/join", json={"invite_code": code, "liters": 2500}, headers=ARIANA)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["liters_total"] == 5000
    return oid


def _negotiated(client):
    oid = _create_group_order(client)
    r = client.post(f"/api/orders/{oid}/negotiate", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    o = r.get_json()
    assert o["status"] == "offered"
    assert o["offer"]["provider"]["name"] == "Pipas Don Beto"
    assert o["offer"]["total"] == 950
    assert [m["share"] for m in o["members"]] == [475, 475]
    beto_rounds = [l["offer"] for l in o["negotiation_log"] if l["provider"] == "Pipas Don Beto"]
    assert beto_rounds == [1100, 990, 950]
    return oid, o["version"]


def _accepted(client):
    oid, v = _negotiated(client)
    # versión vieja -> 409
    assert client.post(f"/api/orders/{oid}/accept", json={"version": v - 1, "accept_contract": True}, headers=LUPITA).status_code == 409
    assert client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=LUPITA).status_code == 200
    assert client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=ARIANA).status_code == 200
    # Don Beto es una pipa sembrada (sin cuenta real de Clerk): firma sola la versión vigente
    assert client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["status"] == "accepted"
    r = client.get("/api/provider/orders", headers=BETO)
    assert r.status_code == 200 and any(o["id"] == oid for o in r.get_json())
    r = client.post(f"/api/provider/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=BETO)
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["status"] == "accepted"
    return oid


def _funded(client):
    oid = _accepted(client)
    r1 = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "k-lupita"}, headers=LUPITA)
    assert r1.status_code == 200, r1.get_json()
    # repetir con la misma llave no duplica
    r1b = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "k-lupita"}, headers=LUPITA)
    assert r1b.status_code == 200
    assert r1b.get_json()["payment"]["tx_hash"] == r1.get_json()["payment"]["tx_hash"]
    o = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert o["funding"] == {"confirmed": 475, "total": 950}
    assert o["status"] == "accepted"

    # Ariana también paga (simulado, solo con ALLOW_SIMULATED_PAYMENTS=1)
    r2 = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "k-ariana"}, headers=ARIANA)
    assert r2.status_code == 200, r2.get_json()
    assert r2.get_json()["payment"]["tx_hash"].startswith("SIM-")
    assert r2.get_json()["payment"]["mode"] == "simulated"
    assert r2.get_json()["status"] == "funded"
    return oid


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.get_json()["ok"] is True


def test_requires_auth(client):
    assert client.post("/api/orders", json={"text": "x"}).status_code == 401


def test_full_flow_with_dispute(client):
    oid = _funded(client)
    members = client.get(f"/api/orders/{oid}", headers=BETO).get_json()["members"]
    lupita_m, ariana_m = members[0]["id"], members[1]["id"]

    for mid, liters in ((lupita_m, 2500), (ariana_m, 2000)):
        r = client.post(
            f"/api/provider/orders/{oid}/deliveries",
            json={"member_id": mid, "liters": liters, "evidence_url": "https://example.com/foto.jpg"},
            headers=BETO,
        )
        assert r.status_code == 200, r.get_json()

    # nadie confirma por otra casa
    assert client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=OTRO).status_code == 403

    assert client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=LUPITA).status_code == 200
    r = client.post(
        f"/api/orders/{oid}/confirm", json={"ok": False, "liters": 2000, "note": "Llegaron 2000 L"}, headers=ARIANA
    )
    assert r.status_code == 200, r.get_json()
    assert r.get_json()["status"] == "delivered"

    s = client.get(f"/api/orders/{oid}/settlement", headers=LUPITA).get_json()
    by_name = {h["name"]: h for h in s["households"]}
    assert by_name["Lupita"]["released"] == 475 and by_name["Lupita"]["retained"] == 0
    assert by_name["Ariana"]["retained"] == 475 and by_name["Ariana"]["released"] == 0
    assert s["provider"]["released"] == 475 and s["provider"]["retained"] == 475


def test_no_offer_when_budget_too_low(client):
    oid = _create_group_order(client)
    assert client.patch(f"/api/orders/{oid}", json={"max_budget": 500}, headers=LUPITA).status_code == 200
    o = client.post(f"/api/orders/{oid}/negotiate", headers=LUPITA).get_json()
    assert o["status"] == "no_offer"
    assert o["offer"] is None
    assert all(m["share"] is None for m in o["members"])


def test_change_after_offer_requires_new_acceptance(client):
    oid, v = _negotiated(client)
    client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=LUPITA)
    # Ariana cambia su reserva -> la oferta se invalida
    o = client.post(f"/api/orders/join", json={"invite_code": client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()["invite_code"], "liters": 1500}, headers=ARIANA).get_json()
    assert o["status"] == "draft"
    assert o["version"] > v
    assert client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=LUPITA).status_code in (409,)


def test_cancel_refunds_confirmed_payments(client):
    oid = _accepted(client)
    client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "k1"}, headers=LUPITA)
    # Ariana no puede cancelar (no es organizadora)
    assert client.post(f"/api/orders/{oid}/cancel", headers=ARIANA).status_code == 403
    r = client.post(f"/api/orders/{oid}/cancel", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    body = r.get_json()
    o = body["order"]
    assert o["status"] == "cancelled"
    assert o["members"][0]["payment_status"] == "refunded"
    # contrato firmado, pedido sin pago completo (solo pagó Lupita): sin amonestación, reembolso del 100 %
    assert body["cancellation"]["phase"] == "firmado" and body["cancellation"]["penalty"] == 0
    assert body["cancellation"]["counts_toward_block"] is False
    assert o["members"][0]["refund_due"] == 475 and o["members"][0]["refund_status"] == "pendiente"
    s = client.get(f"/api/orders/{oid}/settlement", headers=LUPITA).get_json()
    assert s["households"][0]["refunded"] == 475


def test_cannot_pay_before_accepted(client):
    oid, _ = _negotiated(client)
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "early"}, headers=LUPITA)
    assert r.status_code == 409


def test_split_last_absorbs_cents():
    from core.utils import split

    shares = split(1000, [{"id": 1, "liters": 1}, {"id": 2, "liters": 1}, {"id": 3, "liters": 1}])
    assert sum(shares.values()) == 1000
    assert str(shares[3]) == "333.34"
