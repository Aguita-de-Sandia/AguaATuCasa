"""Tope demo de cobros CoDi: nunca se le pide a pey más de DEMO_CHARGE_CAP."""

import pytest

from conftest import as_user
from test_codi import ARIANA, LUPITA, _accepted, _charge, _order, _payment_event, _post_webhook, pey  # noqa: F401


@pytest.fixture()
def cap(monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.01")


def test_config_endpoint_public(client, monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.01")
    r = client.get("/api/config/payments")      # sin autenticación
    assert r.status_code == 200
    assert r.get_json() == {
        "demo": True, "cap": 0.01, "receiver_label": "Cuenta demo de pey (titular: Ramón)",
        "message": "En producción, cada pipa tiene su propia cuenta de pey y el pago de cada hogar llega directo a ella. Por ahora, solo con fines demostrativos, los cobros de $0.01 llegan a una única cuenta demo de pey (titular: Ramón)."}
    for off in ("", "0"):
        monkeypatch.setenv("DEMO_CHARGE_CAP", off)
        assert client.get("/api/config/payments").get_json() == {"demo": False, "cap": None, "receiver_label": None,
                                                                    "message": None}
    monkeypatch.delenv("DEMO_CHARGE_CAP")           # sin definir = default 0.01
    assert client.get("/api/config/payments").get_json()["cap"] == 0.01


def test_qr_charge_is_capped_and_json_shows_both(client, pey, cap):
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    assert pey.created[0]["amount"] == 0.01
    assert c["amount"] == 475 and c["charged_amount"] == 0.01
    assert c["demo"] == {
        "cap": 0.01, "receiver": "Cuenta demo de pey (titular: Ramón)",
        "message": "En producción, cada pipa tiene su propia cuenta de pey y el pago de cada hogar llega directo a ella. Por ahora, solo con fines demostrativos, los cobros de $0.01 llegan a una única cuenta demo de pey (titular: Ramón)."}


def test_no_cap_sends_full_share(client, pey, monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "")
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    assert pey.created[0]["amount"] == 475.0 and c["charged_amount"] == 475 and c["demo"] is None


def test_share_below_cap_is_not_inflated(client, pey, monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "1000")
    oid = _accepted(client)
    assert _charge(client, oid)["charge"]["charged_amount"] == 475


def test_capped_payment_confirms_member_and_funds_order(client, pey, cap):
    oid = _accepted(client)
    qr1 = _charge(client, oid, LUPITA)["charge"]["qr_id"]
    qr2 = _charge(client, oid, ARIANA)["charge"]["qr_id"]
    assert _post_webhook(client, _payment_event(qr1, 0.01, "tx1"), "w1").status_code == 200
    o = _order(client, oid)
    me = next(m for m in o["members"] if m["is_me"])
    assert me["payment_status"] == "confirmed" and me["payment_mode"] == "codi"
    assert o["status"] == "accepted" and o["funding"]["confirmed"] == 475   # parte real registrada
    assert _post_webhook(client, _payment_event(qr2, 0.01, "tx2"), "w2").status_code == 200
    o = _order(client, oid)
    assert o["status"] == "funded" and o["funding"] == {"confirmed": 950, "total": 950}


def test_capped_charge_not_confirmed_below_requested(client, pey, monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.50")
    oid = _accepted(client)
    qr = _charge(client, oid)["charge"]["qr_id"]
    _post_webhook(client, _payment_event(qr, 0.25, "tx1"), "w1")
    me = next(m for m in _order(client, oid)["members"] if m["is_me"])
    assert me["payment_status"] != "confirmed"
    _post_webhook(client, _payment_event(qr, 0.25, "tx2"), "w2")
    me = next(m for m in _order(client, oid)["members"] if m["is_me"])
    assert me["payment_status"] == "confirmed"


def test_reconcile_applies_capped_payment(client, pey, cap):
    oid = _accepted(client)
    _charge(client, oid)
    pey.items = [{"status": "PAID", "transactionId": "txr", "amount": 0.01, "datePaid": 1790724818}]
    r = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()
    assert r["charge"]["status"] == "paid"
    assert next(m for m in r["order"]["members"] if m["is_me"])["payment_status"] == "confirmed"
