"""API v8: plazo para juntar el pago, expiración automática, extensión y estado del contrato."""

from datetime import datetime, timedelta

import pytest

from conftest import as_user
from services import fleet_logic as fleet
from services import funding_service
from test_flow import _setup_roles
from test_penalties_policy import _group_signed, _pay
from test_v3 import (ARIANA, BETO, IZTA, LUPITA, T0, _accept, _beto_id, _cancel, _direct, _funded, _signed,  # noqa: F401
                     _sql, clock)

H = 3600


def _get(client, oid, headers=LUPITA):
    r = client.get(f"/api/orders/{oid}", headers=headers)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def _direct_hours(client, hours):
    r = client.post("/api/orders/direct", json={
        "provider_id": _beto_id(client), "liters": 2500, "lat": IZTA[0], "lng": IZTA[1],
        "address": "Calle Cedro 12", "max_budget": 5000, "funding_hours": hours}, headers=LUPITA)
    return r


# ------------------------------------------------------------ horas por defecto y validación
def test_default_hours_solo_is_2_and_deadline_starts_at_acceptance(client, clock):
    o = _direct(client, clock)
    assert o["funding_deadline"] is None and o["seconds_to_deadline"] is None
    assert o["funding_hours"] == 2 and o["funding_extended"] is False
    clock.t += 600                        # el deadline no corre mientras no se acepta
    j = _accept(client, o["id"])
    assert j["status"] == "accepted" and j["funding_hours"] == 2
    assert datetime.fromisoformat(j["funding_deadline"]).timestamp() == pytest.approx(clock.t + 2 * H)
    assert j["seconds_to_deadline"] == 2 * H
    clock.t += 30 * 60
    assert _get(client, o["id"])["seconds_to_deadline"] == int(1.5 * H)


def test_default_hours_shared_is_24(client, clock):
    o = _group_signed(client)
    assert o["funding_hours"] == 24
    assert datetime.fromisoformat(o["funding_deadline"]).timestamp() == pytest.approx(clock.t + 24 * H)


def test_custom_hours_and_validation(client, clock):
    _setup_roles(client)
    for bad in (3, 0, "abc", 72, True, 6.5):
        r = _direct_hours(client, bad)
        assert r.status_code == 400 and r.get_json()["error"]["code"] == "invalid_funding_hours", bad
    r = _direct_hours(client, 12)
    assert r.status_code == 201 and r.get_json()["funding_hours"] == 12
    j = _accept(client, r.get_json()["id"])
    assert datetime.fromisoformat(j["funding_deadline"]).timestamp() == pytest.approx(clock.t + 12 * H)
    # el resto de los caminos de creación
    r = client.post("/api/orders", json={"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos",
                                         "funding_hours": 6}, headers=LUPITA)
    assert r.status_code == 201 and r.get_json()["order"]["funding_hours"] == 6
    r = client.post("/api/orders", json={"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos",
                                         "funding_hours": 5}, headers=LUPITA)
    assert r.status_code == 400 and r.get_json()["error"]["code"] == "invalid_funding_hours"
    bid = {"liters": 1000, "lat": IZTA[0], "lng": IZTA[1], "offer_total": 1500}
    r = client.post("/api/orders/bid", json={**bid, "funding_hours": 48}, headers=LUPITA)
    assert r.status_code == 201 and r.get_json()["funding_hours"] == 48
    assert client.post("/api/orders/bid", json={**bid, "funding_hours": 1}, headers=LUPITA).status_code == 400
    oid = client.post("/api/orders", json={"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos"},
                      headers=LUPITA).get_json()["order_id"]
    assert client.post(f"/api/orders/{oid}/negotiate", json={"funding_hours": 7}, headers=LUPITA).status_code == 400
    r = client.post(f"/api/orders/{oid}/negotiate", json={"funding_hours": 12}, headers=LUPITA)
    assert r.status_code == 200 and r.get_json()["funding_hours"] == 12


# ------------------------------------------------------------ expiración
def test_expiry_cancels_without_penalty_and_is_idempotent(client, clock):
    j = _signed(client, clock)
    oid = j["id"]
    clock.t += 2 * H - 5
    assert _get(client, oid)["status"] == "accepted"
    clock.t += 10
    o = _get(client, oid)
    assert o["status"] == "cancelled" and o["cancel_reason"] == "funding_expired"
    assert o["cancel_message"].startswith("No se juntó el pago a tiempo")
    assert o["contract_status"] == "cancelado" and o["seconds_to_deadline"] is None
    c = o["cancellation"]
    assert c["by"] == "system" and c["penalty"] == 0 and c["counts_toward_block"] is False
    assert c["penalty_status"] == "condonada"
    _get(client, oid)
    _get(client, oid, BETO)
    assert _sql("SELECT COUNT(*) FROM cancellations WHERE order_id = %s", (oid,))[0][0] == 1
    assert _sql("SELECT after_payment FROM cancellations WHERE order_id = %s", (oid,))[0][0] is False
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 0
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"] is None
    # el cliente puede pedir de nuevo
    assert _direct(client, clock)["status"] == "offered"


def test_expiry_refunds_members_who_paid(client, clock):
    o = _group_signed(client)
    oid = o["id"]
    _pay(client, oid, LUPITA, "k-l")
    clock.t += 24 * H + 1
    # el pago tardío ya no se acepta (aunque nadie haya abierto la orden todavía)
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "k-a"}, headers=ARIANA)
    assert r.status_code == 409 and r.get_json()["error"] == "funding_expired"
    # lectura del proveedor: cancela y deja el reembolso pendiente
    po = client.get(f"/api/provider/orders/{oid}", headers=BETO).get_json()
    assert po["status"] == "cancelled" and po["cancel_reason"] == "funding_expired"
    paid = [m for m in po["members"] if m["payment_status"] == "refunded"]
    unpaid = [m for m in po["members"] if m["payment_status"] == "none"]
    assert len(paid) == 1 and len(unpaid) == 1
    assert paid[0]["refund_status"] == "pendiente" and paid[0]["refund_due"] == paid[0]["share"]
    assert unpaid[0]["refund_status"] is None
    assert po["cancellation"]["refund_total"] == paid[0]["share"]
    # la pipa marca el reembolso como hecho (mecanismo existente)
    r = client.post(f"/api/provider/orders/{oid}/refunds/{paid[0]['id']}/done", headers=BETO)
    assert r.status_code == 200
    me = next(m for m in r.get_json()["members"] if m["id"] == paid[0]["id"])
    assert me["refund_status"] == "hecho"


def test_global_sweep_is_throttled_and_expires_all(client, clock):
    a = _signed(client, clock)["id"]
    clock.t += 3 * H
    funding_service.reset_sweep_cache()
    assert client.get("/api/orders/mine", headers=LUPITA).status_code == 200   # no abre la orden: solo barre
    assert _sql("SELECT status, cancel_reason FROM orders WHERE id = %s", (a,))[0] == ("cancelled", "funding_expired")
    # segunda orden vencida: el barrido está limitado a una vez cada 5 min por proceso
    b = _signed(client, clock)["id"]
    clock.t += 3 * H
    client.get("/api/orders/mine", headers=LUPITA)
    assert _sql("SELECT status FROM orders WHERE id = %s", (b,))[0][0] == "accepted"
    funding_service.reset_sweep_cache()
    client.get("/api/orders/mine", headers=LUPITA)
    assert _sql("SELECT status FROM orders WHERE id = %s", (b,))[0][0] == "cancelled"
    mine = client.get("/api/orders/mine", headers=LUPITA).get_json()
    assert {m["cancel_reason"] for m in mine} == {"funding_expired"}


def test_funded_order_never_expires(client, clock):
    j = _funded(client, clock)
    clock.t += 5 * 24 * H
    o = _get(client, j["id"])
    assert o["status"] == "funded" and o["cancel_reason"] is None and o["seconds_to_deadline"] is None
    funding_service.reset_sweep_cache()
    client.get("/api/provider/orders", headers=BETO)
    assert _get(client, j["id"])["status"] == "funded"


# ------------------------------------------------------------ extender
def test_extend_once_organizer_only(client, clock):
    o = _group_signed(client)
    oid = o["id"]
    dl = datetime.fromisoformat(o["funding_deadline"]).timestamp()
    r = client.post(f"/api/orders/{oid}/funding/extend", headers=ARIANA)
    assert r.status_code == 403 and r.get_json()["error"] == "not_organizer"
    r = client.post(f"/api/orders/{oid}/funding/extend", headers=LUPITA)
    assert r.status_code == 200
    j = r.get_json()
    assert j["funding_extended"] is True
    assert datetime.fromisoformat(j["funding_deadline"]).timestamp() == pytest.approx(dl + 24 * H)
    assert j["funding_hours"] == 24
    r = client.post(f"/api/orders/{oid}/funding/extend", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "already_extended"
    # la prórroga mueve la expiración
    clock.t += 24 * H + 60
    assert _get(client, oid)["status"] == "accepted"
    clock.t += 24 * H
    assert _get(client, oid)["status"] == "cancelled"


def test_extend_requires_pending_funding(client, clock):
    o = _direct(client, clock)           # aún sin aceptar
    r = client.post(f"/api/orders/{o['id']}/funding/extend", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "order_not_pending_funding"
    clock.t += 3 * H                     # la pipa ya no está apartada por el pedido anterior
    f = _funded(client, clock)
    r = client.post(f"/api/orders/{f['id']}/funding/extend", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "order_not_pending_funding"
    clock.t += 3 * H
    s = _signed(client, clock)
    clock.t += 3 * H                      # vencida: no se puede extender y se cancela
    r = client.post(f"/api/orders/{s['id']}/funding/extend", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "order_not_pending_funding"
    assert _get(client, s["id"])["status"] == "cancelled"


# ------------------------------------------------------------ contrato vigente solo con pago completo
def test_contract_status_transitions(client, clock):
    # solo: pendiente_firma -> firmado_pendiente_pago -> vigente
    d = _direct(client, clock)
    assert d["contract_status"] == "pendiente_firma"
    j = _accept(client, d["id"])
    assert j["contract_status"] == "firmado_pendiente_pago"
    c = client.get(f"/api/orders/{d['id']}/contract", headers=LUPITA).get_json()
    assert c["contract_status"] == "firmado_pendiente_pago"
    assert client.get(f"/api/orders/{d['id']}/contract", headers=BETO).get_json()["contract_status"] \
        == "firmado_pendiente_pago"
    r = client.post(f"/api/orders/{d['id']}/pay", json={"idempotency_key": "k1"}, headers=LUPITA)
    assert r.get_json()["contract_status"] == "vigente"
    assert client.get(f"/api/orders/{d['id']}/contract", headers=LUPITA).get_json()["contract_status"] == "vigente"
    assert _get(client, d["id"], BETO)["contract_status"] == "vigente"


def test_contract_status_per_member_and_cancelled(client, clock):
    _setup_roles(client)
    r = client.post("/api/orders", json={"text": "Necesito 2500 litros hoy en Iztapalapa, máximo 1000 pesos"},
                    headers=LUPITA)
    oid, code = r.get_json()["order_id"], r.get_json()["invite_code"]
    client.post("/api/orders/join", json={"invite_code": code, "liters": 1500}, headers=ARIANA)
    o = client.post(f"/api/orders/{oid}/negotiate", headers=LUPITA).get_json()
    v = o["version"]
    _sql("UPDATE orders SET provider_id = (SELECT id FROM providers WHERE clerk_user_id = 'demo_beto') "
         "WHERE id = %s", (oid,))
    client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=LUPITA)
    assert _get(client, oid, LUPITA)["contract_status"] == "firmado_pendiente_pago"
    assert _get(client, oid, ARIANA)["contract_status"] == "pendiente_firma"
    client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=ARIANA)
    client.post(f"/api/provider/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=BETO)
    assert _get(client, oid, ARIANA)["contract_status"] == "firmado_pendiente_pago"
    # cancelar antes del pago completo es gratis para todos
    out = _cancel(client, oid)
    assert out["order"]["contract_status"] == "cancelado"
    assert out["cancellation"]["penalty"] == 0 and out["cancellation"]["counts_toward_block"] is False


def test_cancel_before_funding_free_for_both_sides(client, clock):
    for _ in range(3):
        o = _signed(client, clock)
        assert _cancel(client, o["id"])["cancellation"]["penalty"] == 0
    o = _signed(client, clock)
    r = client.post(f"/api/provider/orders/{o['id']}/cancel", json={"reason": "no me da tiempo"}, headers=BETO)
    assert r.status_code == 200 and r.get_json()["cancellation"]["penalty"] == 0
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 0
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"] is None
