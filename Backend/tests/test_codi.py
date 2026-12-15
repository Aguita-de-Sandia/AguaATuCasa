"""Cobros CoDi (pey), webhook y cuenta bancaria del proveedor.

TODO el cliente de pey está simulado: pey no tiene sandbox y mueve dinero real.
(conftest.py además bloquea cualquier llamada HTTP real.)
"""

import json
import os
import time
from datetime import datetime, timezone

import psycopg
import pytest
import requests

from clients import pey_client
from conftest import WEBHOOK_SECRET, as_user
from services.bank_account_service import clabe_is_valid
from standardwebhooks.webhooks import Webhook
from test_flow import ARIANA, BETO, LUPITA, _accepted, _negotiated

TEST_CLABE = "012180000000000015"  # CLABE sintética (ficticia), dígito verificador válido


# ---------------------------------------------------------------- utilidades
class FakePey:
    """Sustituye las funciones públicas de clients.pey_client."""

    def __init__(self, monkeypatch):
        self.created = []
        self.qr_calls = []
        self.registered = []
        self.bank_gets = []
        self.items = []
        self.bank_info = {"codiStatus": "ACTIVE"}
        self._n = 0
        monkeypatch.setattr(pey_client, "create_qr", self.create_qr)
        monkeypatch.setattr(pey_client, "qr_transactions", self.qr_transactions)
        monkeypatch.setattr(pey_client, "register_bank_account", self.register_bank_account)
        monkeypatch.setattr(pey_client, "get_bank_account", self.get_bank_account)

    def create_qr(self, payload):
        self.created.append(payload)
        self._n += 1
        return {"id": f"qr{self._n:04d}", "qrString": '{"TYP":20,"n":%d}' % self._n}

    def qr_transactions(self, qr_id):
        self.qr_calls.append(qr_id)
        return list(self.items)

    def register_bank_account(self, payload):
        self.registered.append(payload)
        return {"id": "01BANKACCOUNTULID", "codiStatus": "PENDING"}

    def get_bank_account(self, bank_id):
        self.bank_gets.append(bank_id)
        return {"id": bank_id, **self.bank_info}


@pytest.fixture()
def pey(monkeypatch):
    return FakePey(monkeypatch)


def _db(db_url):
    return psycopg.connect(db_url, autocommit=True, row_factory=psycopg.rows.dict_row)


def _post_webhook(client, event, webhook_id="msg_1", secret=WEBHOOK_SECRET, sign=True, raw=None):
    raw = raw if raw is not None else json.dumps(event)
    ts = datetime.now(timezone.utc)
    headers = {"webhook-id": webhook_id, "webhook-timestamp": str(int(ts.timestamp())),
               "Content-Type": "application/json"}
    headers["webhook-signature"] = (
        Webhook(secret).sign(webhook_id, ts, raw) if sign else "v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
    )
    return client.post("/api/webhooks/pey", data=raw, headers=headers)


def _payment_event(qr_id, amount, tx):
    return {"type": "codi.qr.payment_received", "amount": amount, "apiKeyId": "k", "codiQrId": qr_id,
            "concept": "x", "datePaid": int(time.time()), "numRef": "1", "transactionId": tx,
            "metadata": {"trackingKey": "TK123", "externalMetadata": {"orderId": "1"}}}


def _charge(client, oid, who=LUPITA, expect=201):
    r = client.post(f"/api/orders/{oid}/codi/charge", json={"amount": 1}, headers=who)
    assert r.status_code == expect, r.get_json()
    return r.get_json()


def _order(client, oid):
    return client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()


# ---------------------------------------------------------------- crear cargo
def test_charge_amount_comes_from_share_and_uses_default_account(client, pey):
    oid = _accepted(client)
    body = _charge(client, oid)  # el cliente manda amount=1: se ignora
    sent = pey.created[0]
    assert sent["amount"] == 475.0
    assert sent["concept"] == f"Agua en tu Casa · Pedido #{oid}"[:40]
    assert sent["numRef"] == str(oid)
    assert sent["expiration"] == 900
    assert sent["metadata"] == {"orderId": str(oid), "memberId": str(body["order"]["members"][0]["id"])}
    assert "bankAccountId" not in sent          # pipa sin cuenta ACTIVE -> cuenta de pruebas
    assert "generateImage" not in sent
    c = body["charge"]
    assert set(c) == {"id", "qr_id", "qr_string", "amount", "paid_amount", "concept", "expires_at",
                      "status", "payee", "kind", "phone_last4", "charged_amount", "demo", "folio", "num_ref",
                      "created_at", "paid_at"}
    assert c["amount"] == 475 and c["paid_amount"] == 0 and c["status"] == "pending"
    assert c["qr_id"] == "qr0001" and c["expires_at"]
    assert c["payee"] == {"name": "Cuenta demo de pey (titular: Ramón)", "kind": "platform_test"}
    assert body["order"]["id"] == oid


def test_charge_uses_provider_bank_account_when_active(client, pey, db_url):
    oid = _accepted(client)
    with _db(db_url) as conn:
        conn.execute("UPDATE providers SET pey_bank_account_id = 'BANK1', codi_status = 'ACTIVE' "
                     "WHERE clerk_user_id = 'demo_beto'")
    c = _charge(client, oid)["charge"]
    assert pey.created[0]["bankAccountId"] == "BANK1"
    assert c["payee"] == {"name": "Pipas Don Beto", "kind": "provider"}


def test_charge_not_active_account_is_omitted(client, pey, db_url):
    oid = _accepted(client)
    with _db(db_url) as conn:
        conn.execute("UPDATE providers SET pey_bank_account_id = 'BANK1', codi_status = 'PROCESSING' "
                     "WHERE clerk_user_id = 'demo_beto'")
    _charge(client, oid)
    assert "bankAccountId" not in pey.created[0]


def test_charge_preconditions(client, pey):
    oid, _ = _negotiated(client)                      # ofrecida, no aceptada
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "order_not_accepted"
    assert pey.created == []
    # no miembro
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=as_user("t_intruso"))
    assert r.status_code == 403
    assert client.post(f"/api/orders/{oid}/codi/charge").status_code == 401


def test_charge_requires_current_accepted_version_and_unpaid(client, pey, db_url):
    oid = _accepted(client)
    with _db(db_url) as conn:
        conn.execute("UPDATE order_members SET accepted_version = 0 WHERE order_id = %s", (oid,))
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "version_conflict"
    with _db(db_url) as conn:
        conn.execute("UPDATE order_members SET accepted_version = (SELECT version FROM orders WHERE id = %s), "
                     "payment_status = 'confirmed' WHERE order_id = %s", (oid, oid))
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "already_paid"
    assert pey.created == []


def test_pending_charge_is_reused_and_expired_is_replaced(client, pey, db_url):
    oid = _accepted(client)
    first = _charge(client, oid)["charge"]
    again = _charge(client, oid, expect=200)["charge"]
    assert again["id"] == first["id"] and again["qr_id"] == first["qr_id"]
    assert len(pey.created) == 1
    # el QR de Ariana es otro (otra parte)
    other = _charge(client, oid, who=ARIANA)["charge"]
    assert other["qr_id"] != first["qr_id"] and len(pey.created) == 2
    # vencido -> se crea uno nuevo
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 minute', "
                     "created_at = now() - interval '16 minutes' WHERE id = %s",
                     (first["id"],))
    new = _charge(client, oid)["charge"]
    assert new["id"] != first["id"] and len(pey.created) == 3


def test_charge_pey_errors_are_mapped(client, monkeypatch):
    oid = _accepted(client)

    def boom(payload):
        raise pey_client.PeyError(503, "pey_unavailable", "pey no disponible", 503)

    monkeypatch.setattr(pey_client, "create_qr", boom)
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=LUPITA)
    assert r.status_code == 503 and r.get_json()["error"] == "pey_unavailable"


# ---------------------------------------------------------------- webhook
def test_webhook_bad_signature_and_missing_secret(client, pey, monkeypatch):
    ev = _payment_event("qr0001", 475, "T1")
    r = _post_webhook(client, ev, sign=False)
    assert r.status_code == 400 and r.get_json()["error"] == "invalid_signature"
    # firmado con otro secreto
    r = _post_webhook(client, ev, secret="whsec_" + "b3RybyBzZWNyZXRvIGRpc3RpbnRvIDEyMw==")
    assert r.status_code == 400
    # sin headers
    assert client.post("/api/webhooks/pey", data="{}").status_code == 400
    monkeypatch.delenv("PEY_WEBHOOK_SECRET")
    assert _post_webhook(client, ev).status_code == 503


def test_webhook_is_idempotent(client, pey, db_url):
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    ev = _payment_event(c["qr_id"], 475, "TX-A")
    r1 = _post_webhook(client, ev, webhook_id="evt_dup")
    assert r1.status_code == 200 and r1.get_json()["duplicate"] is False
    r2 = _post_webhook(client, ev, webhook_id="evt_dup")
    assert r2.status_code == 200 and r2.get_json()["duplicate"] is True
    with _db(db_url) as conn:
        assert conn.execute("SELECT count(*) AS n FROM codi_payments").fetchone()["n"] == 1
        assert conn.execute("SELECT count(*) AS n FROM webhook_events").fetchone()["n"] == 1
    # mismo transactionId con otro webhook-id tampoco duplica el pago
    assert _post_webhook(client, ev, webhook_id="evt_other").status_code == 200
    with _db(db_url) as conn:
        assert conn.execute("SELECT count(*) AS n FROM codi_payments").fetchone()["n"] == 1


def test_webhook_payments_fund_order_and_dispatch(client, pey, db_url):
    oid = _accepted(client)
    c1 = _charge(client, oid)["charge"]
    c2 = _charge(client, oid, who=ARIANA)["charge"]

    assert _post_webhook(client, _payment_event(c1["qr_id"], 475, "TX-1"), "e1").status_code == 200
    o = _order(client, oid)
    me = next(m for m in o["members"] if m["is_me"])
    assert me["payment_status"] == "confirmed" and me["payment_mode"] == "codi" and me["tx_hash"] == "TX-1"
    assert o["status"] == "accepted" and o["funding"] == {"confirmed": 475, "total": 950}
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert got["charge"]["status"] == "paid" and got["charge"]["paid_amount"] == 475

    assert _post_webhook(client, _payment_event(c2["qr_id"], 475, "TX-2"), "e2").status_code == 200
    o = _order(client, oid)
    assert o["status"] == "funded"
    assert [m["payment_mode"] for m in o["members"]] == ["codi", "codi"]
    with _db(db_url) as conn:
        row = conn.execute("SELECT dispatched_at, paid_amount FROM orders o JOIN order_members m "
                           "ON m.order_id = o.id WHERE o.id = %s LIMIT 1", (oid,)).fetchone()
        assert row["dispatched_at"] is not None       # maybe_dispatch corrió
        pay = conn.execute("SELECT * FROM codi_payments WHERE transaction_id = 'TX-1'").fetchone()
        assert pay["source"] == "webhook" and pay["tracking_key"] == "TK123"
    # ya pagado: no se puede crear otro cobro
    assert client.post(f"/api/orders/{oid}/codi/charge", headers=LUPITA).status_code == 409


def test_partial_payments_accumulate_until_share_is_covered(client, pey):
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    _post_webhook(client, _payment_event(c["qr_id"], 200, "P1"), "p1")
    me = next(m for m in _order(client, oid)["members"] if m["is_me"])
    assert me["payment_status"] == "none"
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()["charge"]
    assert got["paid_amount"] == 200 and got["status"] == "pending"
    _post_webhook(client, _payment_event(c["qr_id"], 275, "P2"), "p2")
    me = next(m for m in _order(client, oid)["members"] if m["is_me"])
    assert me["payment_status"] == "confirmed" and me["tx_hash"] == "P2"


def test_overpayment_confirms_and_logs_warning(client, pey, caplog):
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    with caplog.at_level("WARNING"):
        _post_webhook(client, _payment_event(c["qr_id"], 500, "OVER"), "ov")
    assert "Sobrepago" in caplog.text
    assert "TK123" not in caplog.text and "OVER" not in caplog.text   # sin datos sensibles
    me = next(m for m in _order(client, oid)["members"] if m["is_me"])
    assert me["payment_status"] == "confirmed"


def test_webhook_failure_rolls_back_so_pey_retries(client, pey, db_url, monkeypatch):
    from services import codi_service

    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    real = codi_service.apply_payment

    def failing(*a, **k):
        real(*a, **k)               # aplica y luego truena: todo debe revertirse
        raise RuntimeError("boom")

    monkeypatch.setattr(codi_service, "apply_payment", failing)
    r = _post_webhook(client, _payment_event(c["qr_id"], 475, "RB"), "rb1")
    assert r.status_code == 500
    with _db(db_url) as conn:
        assert conn.execute("SELECT count(*) AS n FROM webhook_events").fetchone()["n"] == 0
        assert conn.execute("SELECT count(*) AS n FROM codi_payments").fetchone()["n"] == 0
    monkeypatch.setattr(codi_service, "apply_payment", real)
    assert _post_webhook(client, _payment_event(c["qr_id"], 475, "RB"), "rb1").status_code == 200
    me = next(m for m in _order(client, oid)["members"] if m["is_me"])
    assert me["payment_status"] == "confirmed"


def test_webhook_other_types_and_unknown_qr_are_ignored(client, pey):
    r = _post_webhook(client, {"type": "payment_link.status_updated"}, "x1")
    assert r.status_code == 200 and r.get_json()["handled"] is False
    r = _post_webhook(client, _payment_event("desconocido", 10, "TX9"), "x2")
    assert r.status_code == 200 and r.get_json()["handled"] is False


# ---------------------------------------------------------------- conciliación
def test_get_charge_reconciles_paid_transactions(client, pey, db_url):
    oid = _accepted(client)
    assert client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()["charge"] is None
    c = _charge(client, oid)["charge"]
    # sin pagos: consulta a pey, sigue pendiente
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert got["charge"]["status"] == "pending" and pey.qr_calls == [c["qr_id"]]
    # dentro de 5 s no vuelve a consultar
    client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA)
    assert len(pey.qr_calls) == 1
    # llega un pago que el webhook no entregó
    pey.items = [{"transactionId": "TXR", "status": "PAID", "amount": 475, "datePaid": int(time.time()),
                  "metadata": {"trackingKey": "TKR"}},
                 {"transactionId": "TXP", "status": "PENDING", "amount": 475}]
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET last_reconciled_at = now() - interval '10 seconds'")
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert got["charge"]["status"] == "paid" and got["charge"]["paid_amount"] == 475
    me = next(m for m in got["order"]["members"] if m["is_me"])
    assert me["payment_status"] == "confirmed" and me["tx_hash"] == "TXR" and me["payment_mode"] == "codi"
    with _db(db_url) as conn:
        assert conn.execute("SELECT source FROM codi_payments").fetchone()["source"] == "reconcile"
    # el webhook posterior del mismo pago no duplica
    _post_webhook(client, _payment_event(c["qr_id"], 475, "TXR"), "late")
    with _db(db_url) as conn:
        assert conn.execute("SELECT count(*) AS n FROM codi_payments").fetchone()["n"] == 1


def test_get_charge_marks_expired_when_unpaid(client, pey, db_url):
    oid = _accepted(client)
    _charge(client, oid)
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 second'")
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert got["charge"]["status"] == "expired"


def test_get_charge_survives_pey_failure(client, pey, monkeypatch):
    oid = _accepted(client)
    _charge(client, oid)

    def down(qr_id):
        raise pey_client.PeyError(503, "pey_unavailable", "x", 503)

    monkeypatch.setattr(pey_client, "qr_transactions", down)
    r = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA)
    assert r.status_code == 200 and r.get_json()["charge"]["status"] == "pending"


# ---------------------------------------------------------------- cuenta bancaria
def test_clabe_check_digit():
    assert clabe_is_valid(TEST_CLABE)
    assert not clabe_is_valid("012180000000000016")      # dígito verificador malo
    assert not clabe_is_valid("12345")
    assert not clabe_is_valid("01218000000000001x")
    assert not clabe_is_valid(None)


def test_bank_account_validation_errors(client, pey):
    _accepted(client)  # crea los roles; Beto es proveedor
    r = client.post("/api/provider/bank-account", json={"alias": "", "name": " ", "clabe": "123",
                                                         "entity": "X", "taxId": "ABC"}, headers=BETO)
    assert r.status_code == 400
    assert set(r.get_json()["fields"]) == {"alias", "name", "clabe", "entity", "taxId"}
    r = client.post("/api/provider/bank-account", json={"alias": "a", "name": "n", "clabe": "012180000000000016",
                                                         "entity": "PERSON"}, headers=BETO)
    assert r.status_code == 400 and set(r.get_json()["fields"]) == {"clabe"}
    r = client.post("/api/provider/bank-account", json={"alias": "a" * 256, "name": "n", "clabe": TEST_CLABE,
                                                         "entity": "PERSON"}, headers=BETO)
    assert r.status_code == 400 and set(r.get_json()["fields"]) == {"alias"}
    assert pey.registered == []                         # nunca se llamó a pey
    assert client.post("/api/provider/bank-account", json={}, headers=LUPITA).status_code == 403


def test_bank_account_register_and_refresh(client, pey, db_url):
    _accepted(client)
    assert client.get("/api/provider/bank-account", headers=BETO).get_json() == {"bank_account": None}
    r = client.post("/api/provider/bank-account", headers=BETO, json={
        "alias": "Cuenta Beto", "name": "Roberto Pérez López", "clabe": TEST_CLABE,
        "entity": "PERSON", "taxId": "PELR800101AB1"})
    assert r.status_code == 200, r.get_json()
    assert pey.registered == [{"alias": "Cuenta Beto", "name": "Roberto Pérez López", "clabe": TEST_CLABE,
                               "entity": "PERSON", "taxId": "PELR800101AB1"}]
    assert r.get_json()["bank_account"] == {
        "id": "01BANKACCOUNTULID", "codi_status": "PENDING", "clabe_last4": "0015",
        "alias": "Cuenta Beto", "name": "Roberto Pérez López", "entity": "PERSON", "error_message": None}
    with _db(db_url) as conn:                           # la CLABE completa no se guarda
        row = conn.execute("SELECT * FROM providers WHERE clerk_user_id = 'demo_beto'").fetchone()
        assert TEST_CLABE not in json.dumps(row, default=str)
    # GET refresca mientras no esté ACTIVE
    pey.bank_info = {"codiStatus": "ACTIVE"}
    got = client.get("/api/provider/bank-account", headers=BETO).get_json()["bank_account"]
    assert got["codi_status"] == "ACTIVE" and pey.bank_gets == ["01BANKACCOUNTULID"]
    client.get("/api/provider/bank-account", headers=BETO)
    assert len(pey.bank_gets) == 1                      # ACTIVE ya no se consulta
    # error de registro
    with _db(db_url) as conn:
        conn.execute("UPDATE providers SET codi_status = 'PROCESSING' WHERE clerk_user_id = 'demo_beto'")
    pey.bank_info = {"codiStatus": "ERROR", "errorMessage": "CLABE no habilitada"}
    got = client.get("/api/provider/bank-account", headers=BETO).get_json()["bank_account"]
    assert got["codi_status"] == "ERROR" and got["error_message"] == "CLABE no habilitada"


def test_bank_account_updated_webhook_sets_status(client, pey, db_url):
    _accepted(client)
    client.post("/api/provider/bank-account", headers=BETO, json={
        "alias": "A", "name": "N", "clabe": TEST_CLABE, "entity": "BUSINESS"})
    ev = {"type": "bank.account.updated", "bankAccountId": "01BANKACCOUNTULID", "codiStatus": "ACTIVE",
          "ownerType": "API_KEY"}
    r = _post_webhook(client, ev, "bank1")
    assert r.status_code == 200 and r.get_json()["handled"] is True
    assert client.get("/api/provider/bank-account", headers=BETO).get_json()["bank_account"]["codi_status"] == "ACTIVE"
    assert pey.bank_gets == []


# ---------------------------------------------------------------- pago simulado y cliente
def test_simulated_pay_is_disabled_by_default(client, monkeypatch):
    oid = _accepted(client)
    monkeypatch.setenv("ALLOW_SIMULATED_PAYMENTS", "0")
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "k"}, headers=LUPITA)
    assert r.status_code == 403 and r.get_json()["error"] == "simulated_payments_disabled"
    monkeypatch.delenv("ALLOW_SIMULATED_PAYMENTS")
    assert client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": "k"}, headers=LUPITA).status_code == 403
    # Tangem desapareció
    assert client.get(f"/api/orders/{oid}/payment-request", headers=LUPITA).status_code == 404


class _Resp:
    def __init__(self, status, body=None):
        self.status_code, self._body = status, body

    def json(self):
        if self._body is None:
            raise ValueError("no json")
        return self._body


@pytest.mark.parametrize("status,body,http,code", [
    (400, {"message": "monto inválido"}, 502, "pey_rejected"),
    (429, None, 503, "pey_rate_limited"),
    (500, None, 503, "pey_unavailable"),
    (503, None, 503, "pey_unavailable"),
    (404, None, 502, "pey_error"),
])
def test_pey_client_error_mapping_and_headers(monkeypatch, status, body, http, code):
    seen = {}

    def fake(method, url, **kw):
        seen.update(method=method, url=url, **kw)
        return _Resp(status, body)

    monkeypatch.setattr(requests, "request", fake)
    with pytest.raises(pey_client.PeyError) as ei:
        pey_client.create_qr({"amount": 1})
    assert (ei.value.status, ei.value.code) == (http, code)
    if status == 400:
        assert "monto inválido" in ei.value.message
    assert seen["url"] == "https://api.pey.mx/codi/qr" and seen["timeout"] == 30
    assert seen["headers"]["Authorization"] == "Bearer test-key-not-real"
    assert "test-key-not-real" not in str(ei.value)


def test_pey_client_timeout_and_no_retry(monkeypatch):
    calls = []

    def fake(method, url, **kw):
        calls.append(1)
        raise requests.Timeout("lento")

    monkeypatch.setattr(requests, "request", fake)
    with pytest.raises(pey_client.PeyError) as ei:
        pey_client.create_qr({"amount": 1})
    assert ei.value.code == "pey_unavailable" and len(calls) == 1     # sin reintentos


def test_pey_client_paginates_and_requires_key(monkeypatch):
    pages = [{"items": [{"a": 1}], "nextToken": "tok/1"}, {"items": [{"a": 2}], "nextToken": None}]
    seen = []

    def fake(method, url, **kw):
        seen.append(kw.get("params"))
        return _Resp(200, pages[len(seen) - 1])

    monkeypatch.setattr(requests, "request", fake)
    assert pey_client.qr_transactions("abc") == [{"a": 1}, {"a": 2}]
    assert seen == [None, {"nextToken": "tok/1"}]
    monkeypatch.delenv("PEY_API_KEY")
    with pytest.raises(pey_client.PeyError) as ei:
        pey_client.get_bank_account("x")
    assert ei.value.code == "pey_not_configured"
