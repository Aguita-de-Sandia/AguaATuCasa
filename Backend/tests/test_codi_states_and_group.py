"""Estados del cobro CoDi (pagado, vencido, rechazado), receipt, límite de ráfaga y flujo de grupo
de punta a punta con pey simulado (webhooks firmados). Nunca se llama a pey de verdad."""

import time

import pytest

from conftest import WEBHOOK_SECRET
from test_codi import (ARIANA, BETO, LUPITA, _accepted, _charge, _db, _order, _payment_event,  # noqa: F401
                       _post_webhook, pey)
from test_penalties_policy import _group_signed
from test_v3 import _sql, clock  # noqa: F401

H = 3600


def _me(order):
    return next(m for m in order["members"] if m["is_me"])


# ------------------------------------------------------------ estados del cobro
def test_invalid_signature_changes_nothing(client, pey, db_url):
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    r = _post_webhook(client, _payment_event(c["qr_id"], 475, "BAD"), "bad1", sign=False)
    assert r.status_code == 400
    r = _post_webhook(client, _payment_event(c["qr_id"], 475, "BAD"), "bad2",
                      secret="whsec_" + "b3RybyBzZWNyZXRvIGRpc3RpbnRvIDEyMw==")
    assert r.status_code == 400
    assert _me(_order(client, oid))["payment_status"] == "none"
    with _db(db_url) as conn:
        assert conn.execute("SELECT count(*) AS n FROM codi_payments").fetchone()["n"] == 0
        assert conn.execute("SELECT count(*) AS n FROM webhook_events").fetchone()["n"] == 0


def test_paid_webhook_gives_receipt_data_and_is_idempotent(client, pey):
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    assert c["paid_at"] is None and c["folio"] == f"CD-{c['id']}"
    ev = _payment_event(c["qr_id"], 475, "TX-R")
    for wid in ("r1", "r1", "r2"):                       # repetido y reenviado con otro webhook-id
        assert _post_webhook(client, ev, wid).status_code == 200
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()["charge"]
    assert got["status"] == "paid" and got["paid_amount"] == 475 and got["paid_at"]
    assert got["charged_amount"] == 475 and got["folio"] == f"CD-{c['id']}"
    assert _me(_order(client, oid))["payment_status"] == "confirmed"


def test_expired_qr_is_marked_lazily_and_a_new_one_can_be_generated(client, pey, db_url):
    oid = _accepted(client)
    first = _charge(client, oid)["charge"]
    with _db(db_url) as conn:      # el QR de 15 min ya venció y nadie tenía la pantalla abierta
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 minute', "
                     "created_at = now() - interval '16 minutes'")
    assert client.get(f"/api/orders/{oid}", headers=LUPITA).status_code == 200   # leer el pedido basta
    with _db(db_url) as conn:
        assert conn.execute("SELECT status FROM codi_charges").fetchone()["status"] == "expired"
    assert _order(client, oid)["status"] == "accepted"                           # no se pierde el pedido
    new = _charge(client, oid)["charge"]                                         # 201: QR nuevo
    assert new["id"] != first["id"] and new["status"] == "pending" and len(pey.created) == 2


def test_stale_pending_charge_is_not_reused_even_if_never_read(client, pey, db_url):
    oid = _accepted(client)
    first = _charge(client, oid)["charge"]
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 second', "
                     "created_at = now() - interval '16 minutes'")
    assert _charge(client, oid)["charge"]["id"] != first["id"]
    with _db(db_url) as conn:
        st = [r["status"] for r in conn.execute("SELECT status FROM codi_charges ORDER BY id").fetchall()]
    assert st == ["expired", "pending"]


def test_late_payment_on_expired_qr_still_confirms(client, pey, db_url):
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 second'")
    client.get(f"/api/orders/{oid}", headers=LUPITA)
    assert _post_webhook(client, _payment_event(c["qr_id"], 475, "LATE"), "late").status_code == 200
    assert _me(_order(client, oid))["payment_status"] == "confirmed"


def test_rejected_or_cancelled_events_do_not_pay_and_user_can_retry(client, pey, db_url):
    """pey solo documenta webhooks de pago recibido: un evento de rechazo/cancelación (o cualquier
    tipo desconocido) se ignora, el cobro no se da por pagado y se puede generar otro."""
    oid = _accepted(client)
    c = _charge(client, oid)["charge"]
    for i, t in enumerate(("codi.qr.payment_rejected", "codi.qr.cancelled", "codi.pn.rejected")):
        r = _post_webhook(client, {"type": t, "codiQrId": c["qr_id"], "transactionId": f"X{i}"}, f"rej{i}")
        assert r.status_code == 200 and r.get_json()["handled"] is False
    assert _me(_order(client, oid))["payment_status"] == "none"
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()["charge"]
    assert got["status"] == "pending" and got["paid_amount"] == 0
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 second', "
                     "created_at = now() - interval '16 minutes'")
    assert _charge(client, oid)["charge"]["id"] != c["id"]


# ------------------------------------------------------------ límite de ráfaga
def test_burst_of_new_charges_is_rate_limited(client, pey, db_url):
    oid = _accepted(client)
    first = _charge(client, oid)["charge"]
    assert _charge(client, oid, expect=200)["charge"]["id"] == first["id"]       # reusa el vigente
    with _db(db_url) as conn:      # vence en menos de 30 s desde su creación: no se puede crear otro ya
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 second'")
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=LUPITA)
    assert r.status_code == 429
    body = r.get_json()
    assert body["error"]["code"] == "charge_rate_limited" and body["error"]["details"]["retry_after"] >= 1
    assert "Espera" in body["message"] and len(pey.created) == 1
    # otro hogar no se ve afectado
    assert _charge(client, oid, who=ARIANA)["charge"]["qr_id"] != first["qr_id"]
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET created_at = now() - interval '31 seconds'")
    assert _charge(client, oid)["charge"]["id"] != first["id"]


# ------------------------------------------------------------ grupo de punta a punta
def test_group_two_households_pay_via_webhook_and_order_funds_at_100(client, pey, monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.01")           # cobro real = $0.01, parte registrada completa
    oid = _accepted(client)    # Lupita crea; Ariana entra con el código de invitación (/unirse/<código>)
    o = _order(client, oid)
    assert len(o["members"]) == 2 and o["funding"] == {"confirmed": 0, "total": 950}
    c1 = _charge(client, oid, LUPITA)["charge"]
    c2 = _charge(client, oid, ARIANA)["charge"]
    assert c1["charged_amount"] == 0.01 and c2["charged_amount"] == 0.01

    assert _post_webhook(client, _payment_event(c1["qr_id"], 0.01, "G1"), "g1").status_code == 200
    o = _order(client, oid)
    assert o["status"] == "accepted" and o["funding"] == {"confirmed": 475, "total": 950}   # 50 %
    assert _me(o)["payment_status"] == "confirmed"

    assert _post_webhook(client, _payment_event(c2["qr_id"], 0.01, "G2"), "g2").status_code == 200
    o = _order(client, oid)                                                                  # 100 %
    assert o["status"] == "funded" and o["funding"] == {"confirmed": 950, "total": 950}
    assert o["funded_at"]
    # Ariana ve el mismo estado
    assert client.get(f"/api/orders/{oid}", headers=ARIANA).get_json()["status"] == "funded"
    # repetir el webhook no cambia nada
    assert _post_webhook(client, _payment_event(c2["qr_id"], 0.01, "G2"), "g2").get_json()["duplicate"] is True


def test_group_unpaid_member_cancels_order_without_penalty_and_refunds_payer(client, pey, clock, monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.01")
    o = _group_signed(client)                       # Ariana entra con el código; todos firman
    oid = o["id"]
    c1 = _charge(client, oid, LUPITA)["charge"]
    assert _post_webhook(client, _payment_event(c1["qr_id"], 0.01, "U1"), "u1").status_code == 200
    cur = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert cur["status"] == "accepted" and 0 < cur["funding"]["confirmed"] < cur["funding"]["total"]

    clock.t += 24 * H + 1                           # Ariana nunca paga: vence el plazo
    c = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert c["status"] == "cancelled" and c["cancel_reason"] == "funding_expired"
    assert c["cancellation"]["by"] == "system" and c["cancellation"]["penalty"] == 0
    assert c["cancellation"]["counts_toward_block"] is False
    assert c["cancellation"]["refund_total"] == _me(c)["refund_due"] > 0
    assert _me(c)["payment_status"] == "refunded" and _me(c)["refund_status"] == "pendiente"
    ari = client.get(f"/api/orders/{oid}", headers=ARIANA).get_json()
    assert _me(ari)["payment_status"] == "none" and _me(ari)["refund_due"] in (None, 0)
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 0
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"] is None
    # ya no se puede generar un cobro para una orden cancelada
    r = client.post(f"/api/orders/{oid}/codi/charge", headers=ARIANA)
    assert r.status_code == 409
