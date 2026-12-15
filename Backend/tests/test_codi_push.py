"""Cobro CoDi por notificación (push). pey siempre simulado."""

import pytest

from clients import pey_client
from conftest import as_user
from test_codi import ARIANA, LUPITA, FakePey, _accepted, _db, _order, _payment_event, _post_webhook


class FakePush(FakePey):
    def __init__(self, monkeypatch):
        super().__init__(monkeypatch)
        self.pushes, self.tx_gets, self.tx = [], [], {}
        self._p = 0
        monkeypatch.setattr(pey_client, "create_push", self.create_push)
        monkeypatch.setattr(pey_client, "get_transaction", self.get_transaction)

    def create_push(self, payload):
        self.pushes.append(payload)
        self._p += 1
        return {"transactionId": f"01PUSHTX{self._p:04d}", "codiId": "12345678901234567890"}

    def get_transaction(self, tx_id):
        self.tx_gets.append(tx_id)
        return self.tx.get(tx_id, {"id": tx_id, "status": "PENDING", "amount": 0.01})


@pytest.fixture()
def pey(monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.01")
    return FakePush(monkeypatch)


def _push(client, oid, phone="55 1234-5678", who=LUPITA, expect=201):
    r = client.post(f"/api/orders/{oid}/codi/push", json={"phone": phone}, headers=who)
    assert r.status_code == expect, r.get_json()
    return r.get_json()


@pytest.mark.parametrize("phone", ["123", "", None, "55123abc78", "+52 1 55", 5512345678.5])
def test_push_phone_validation(client, pey, phone):
    oid = _accepted(client)
    r = client.post(f"/api/orders/{oid}/codi/push", json={"phone": phone}, headers=LUPITA)
    assert r.status_code == 400 and r.get_json()["error"] == "validation_error"
    assert "phone" in r.get_json()["fields"] and pey.pushes == []


def test_push_create_normalizes_phone_and_masks(client, pey):
    oid = _accepted(client)
    body = _push(client, oid, "+52 55-1234 5678")
    sent = pey.pushes[0]
    assert sent["phoneNumber"] == "5512345678" and sent["amount"] == 0.01
    assert sent["expiration"] >= 360 and sent["numRef"] == str(oid)
    c = body["charge"]
    assert c["kind"] == "push" and c["phone_last4"] == "5678" and c["qr_id"] is None and c["qr_string"] is None
    assert c["amount"] == 475 and c["charged_amount"] == 0.01 and c["status"] == "pending"
    assert "5512345678" not in str(body)
    assert body["order"]["id"] == oid and pey.created == []


def test_push_reuse_and_coexists_with_qr(client, pey, db_url):
    oid = _accepted(client)
    first = _push(client, oid)["charge"]
    again = _push(client, oid, expect=200)["charge"]
    assert again["id"] == first["id"] and len(pey.pushes) == 1
    r = client.post(f"/api/orders/{oid}/codi/push", json={"phone": "55 9999 0000"}, headers=LUPITA)
    assert r.status_code == 429 and len(pey.pushes) == 1             # ráfaga: otro teléfono, antes de 30 s
    with _db(db_url) as c:
        c.execute("UPDATE codi_charges SET created_at = now() - interval '1 minute'")
    other = _push(client, oid, "55 9999 0000")["charge"]            # otro teléfono -> nueva solicitud
    assert other["id"] != first["id"] and len(pey.pushes) == 2
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=LUPITA)  # QR con push pendiente: permitido
    assert r.status_code == 201 and r.get_json()["charge"]["kind"] == "qr"
    assert _push(client, oid, expect=200)["charge"]["id"] == first["id"]


def test_push_preconditions(client, pey):
    from test_flow import _negotiated

    oid, _ = _negotiated(client)
    r = client.post(f"/api/orders/{oid}/codi/push", json={"phone": "5512345678"}, headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "order_not_accepted"
    assert pey.pushes == []


def test_push_webhook_confirms_member_and_funds(client, pey):
    oid = _accepted(client)
    tx1 = _push(client, oid)["charge"]
    tx2 = _push(client, oid, "5598765432", ARIANA)["charge"]
    ids = {c["id"]: c for c in (tx1, tx2)}
    assert len(ids) == 2
    for i, who in enumerate((1, 2)):
        ev = {"type": "codi.pn.payment_received", "amount": 0.01, "apiKeyId": "k", "concept": "x",
              "datePaid": 1790724818, "numRef": "1", "transactionId": f"01PUSHTX000{who}",
              "metadata": {"trackingKey": "TK"}}
        assert _post_webhook(client, ev, f"wp{who}").status_code == 200
    o = _order(client, oid)
    assert o["status"] == "funded" and o["funding"] == {"confirmed": 950, "total": 950}


def test_push_reconcile_via_transaction_status(client, pey):
    oid = _accepted(client)
    _push(client, oid)
    r = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert r["charge"]["status"] == "pending" and pey.tx_gets == ["01PUSHTX0001"]
    assert r["last_push_phone_last4"] == "5678" and pey.qr_calls == []
    pey.tx["01PUSHTX0001"] = {"id": "01PUSHTX0001", "status": "PAID", "amount": 0.01, "datePaid": 1790724818}
    with _db(client.application.config.get("DB_URL") or __import__("os").environ["DATABASE_URL"]) as conn:
        conn.execute("UPDATE codi_charges SET last_reconciled_at = now() - interval '1 minute'")
    r = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert r["charge"]["status"] == "paid"
    assert next(m for m in r["order"]["members"] if m["is_me"])["payment_status"] == "confirmed"


def test_last_push_phone_prefill_is_last4_only(client, pey):
    oid = _accepted(client)
    assert client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()["last_push_phone_last4"] is None
    _push(client, oid)
    r = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert r["last_push_phone_last4"] == "5678"


def test_push_requires_client_auth(client, pey):
    oid = _accepted(client)
    assert client.post(f"/api/orders/{oid}/codi/push", json={"phone": "5512345678"}).status_code == 401
