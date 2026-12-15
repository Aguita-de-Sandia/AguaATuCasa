"""Verificación de huecos: QR vencido y regenerado, privacidad del teléfono del cobro push, cierre de
un pedido en grupo, lado de la pipa (solicitud, contraoferta, pago visible), reporte y calificación.
pey siempre simulado."""

import logging

import pytest

import test_codi_push as tcp
from test_codi import (ARIANA, LUPITA, _accepted, _charge, _db, _order, _payment_event, _post_webhook)
from test_codi_push import FakePush, _push
from test_penalties_policy import _group_signed, _pay
from test_v2 import BETO, IZTA, _bid, _sql
from test_v3 import _direct, _funded, clock  # noqa: F401

FULL_PHONE = "5512345678"


@pytest.fixture()
def pey(monkeypatch):
    monkeypatch.setenv("DEMO_CHARGE_CAP", "0.01")
    return FakePush(monkeypatch)


def _expire_all(db_url):
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 minute', "
                     "created_at = now() - interval '16 minutes' WHERE status = 'pending'")


# ================================================================== 1. QR vencido
def test_expired_qr_regenerates_with_single_pending_and_order_intact(client, pey, db_url):
    oid = _accepted(client)
    first = _charge(client, oid)["charge"]
    _expire_all(db_url)
    # sin leer nada antes: generar uno nuevo vence el viejo y deja uno solo pendiente
    new = _charge(client, oid)["charge"]
    assert new["id"] != first["id"] and new["qr_id"] != first["qr_id"] and new["status"] == "pending"
    with _db(db_url) as conn:
        rows = conn.execute("SELECT id, status FROM codi_charges ORDER BY id").fetchall()
    assert [r["status"] for r in rows] == ["expired", "pending"]
    o = _order(client, oid)
    assert o["status"] == "accepted" and o["funding"] == {"confirmed": 0, "total": 950}
    # el GET devuelve el vigente, no el vencido
    got = client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json()["charge"]
    assert got["id"] == new["id"]
    # otro intento inmediato reusa el vigente (200) y no crea un tercero
    assert _charge(client, oid, expect=200)["charge"]["id"] == new["id"] and len(pey.created) == 2
    # pagar el nuevo confirma la parte una sola vez
    assert _post_webhook(client, _payment_event(new["qr_id"], 0.01, "N1"), "n1").status_code == 200
    assert next(m for m in _order(client, oid)["members"] if m["is_me"])["payment_status"] == "confirmed"
    assert "already_paid" in str(_charge(client, oid, expect=409))


def test_expired_qr_does_not_touch_other_household_charge(client, pey, db_url):
    oid = _accepted(client)
    _charge(client, oid, LUPITA)
    other = _charge(client, oid, ARIANA)["charge"]
    with _db(db_url) as conn:
        conn.execute("UPDATE codi_charges SET expires_at = now() - interval '1 minute', "
                     "created_at = now() - interval '16 minutes' WHERE id = (SELECT min(id) FROM codi_charges)")
    _charge(client, oid, LUPITA)
    with _db(db_url) as conn:
        st = conn.execute("SELECT status FROM codi_charges WHERE id = %s", (other["id"],)).fetchone()["status"]
    assert st == "pending"


# ================================================================== 2. privacidad del teléfono
def test_push_phone_never_stored_or_returned_in_full(client, pey, db_url, caplog):
    caplog.set_level(logging.DEBUG)
    oid = _accepted(client)
    bodies = [_push(client, oid, "+52 55-1234 5678")]
    bodies.append(client.get(f"/api/orders/{oid}/codi/charge", headers=LUPITA).get_json())
    bodies.append(client.get(f"/api/orders/{oid}", headers=LUPITA).get_json())
    bodies.append(_push(client, oid, "55 1234 5678", expect=200))
    bodies.append(client.get("/api/orders/mine", headers=LUPITA).get_json())
    for b in bodies:
        assert FULL_PHONE not in str(b) and "55 1234" not in str(b)
    assert bodies[0]["charge"]["phone_last4"] == "5678"
    assert bodies[1]["last_push_phone_last4"] == "5678"
    # base de datos: ninguna columna de ninguna tabla contiene el número completo
    with _db(db_url) as conn:
        cols = conn.execute("SELECT table_name, column_name FROM information_schema.columns "
                            "WHERE table_schema = 'public' AND data_type IN ('text','character varying','jsonb')").fetchall()
        for c in cols:
            n = conn.execute(f'SELECT count(*) AS n FROM "{c["table_name"]}" WHERE "{c["column_name"]}"::text LIKE %s',
                             (f"%{FULL_PHONE}%",)).fetchone()["n"]
            assert n == 0, (c["table_name"], c["column_name"])
        assert conn.execute("SELECT phone_last4 FROM codi_charges").fetchone()["phone_last4"] == "5678"
        assert not [c for c in cols if c["table_name"] == "codi_charges" and c["column_name"] in ("phone", "phone_number")]
    # logs: el teléfono solo viaja a pey, nunca a los registros
    assert FULL_PHONE not in caplog.text
    assert pey.pushes[0]["phoneNumber"] == FULL_PHONE      # (a pey sí, para poder cobrar)


def test_push_error_from_pey_does_not_leak_phone(client, pey, caplog, monkeypatch):
    from core.errors import ApiError
    caplog.set_level(logging.DEBUG)
    oid = _accepted(client)

    def boom(payload):
        raise ApiError(502, "pey_rejected", "pey rechazó la solicitud")

    monkeypatch.setattr(tcp.pey_client, "create_push", boom)
    r = client.post(f"/api/orders/{oid}/codi/push", json={"phone": FULL_PHONE}, headers=LUPITA)
    assert r.status_code == 502 and FULL_PHONE not in r.get_data(as_text=True) and FULL_PHONE not in caplog.text


# ================================================================== 3. cierre de pedido en grupo
def test_group_order_closes_only_when_both_confirm_and_each_rates_once(client, clock):
    o = _group_signed(client)
    oid = o["id"]
    for h, k in ((LUPITA, "a"), (ARIANA, "b")):
        _pay(client, oid, h, f"k-{k}")
    o = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert o["status"] == "funded" and all(m["payment_status"] == "confirmed" for m in o["members"])
    for m in o["members"]:
        r = client.post(f"/api/provider/orders/{oid}/deliveries",
                        json={"member_id": m["id"], "liters": m["liters"],
                              "evidence_url": "https://example.com/f.jpg"}, headers=BETO)
        assert r.status_code == 200, r.get_json()
    # nadie puede calificar antes de que se cierre
    assert client.post(f"/api/orders/{oid}/rate", json={"stars": 5}, headers=LUPITA).status_code == 409

    r = client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=LUPITA)
    assert r.status_code == 200 and r.get_json()["status"] == "funded"        # falta Ariana
    assert r.get_json()["can_rate"] is False
    assert client.post(f"/api/orders/{oid}/rate", json={"stars": 5}, headers=LUPITA).status_code == 409
    assert client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=LUPITA).status_code == 409

    r = client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=ARIANA)
    assert r.status_code == 200 and r.get_json()["status"] == "delivered"     # estado real del cierre
    assert r.get_json()["can_rate"] is True

    for h, stars in ((LUPITA, 5), (ARIANA, 4)):
        r = client.post(f"/api/orders/{oid}/rate", json={"stars": stars, "comment": "ok"}, headers=h)
        assert r.status_code == 200, r.get_json()
        assert r.get_json()["my_rating"] == stars and r.get_json()["can_rate"] is False
        again = client.post(f"/api/orders/{oid}/rate", json={"stars": 1}, headers=h)
        assert again.status_code == 409 and again.get_json()["error"] == "already_rated"
    assert _sql("SELECT count(*) FROM ratings WHERE order_id = %s", (oid,))[0][0] == 2
    assert _sql("SELECT rating_count FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] >= 2


# ================================================================== 4. lado de la pipa
def test_provider_sees_incoming_order_accepts_and_sees_payment(client, pey, clock):
    o = _direct(client, clock)
    oid = o["id"]
    lst = client.get("/api/provider/orders", headers=BETO).get_json()
    assert any(x["id"] == oid and x["status"] == "offered" for x in lst)
    assert client.post(f"/api/orders/{oid}/accept", json={"version": 1, "accept_contract": True},
                       headers=LUPITA).status_code == 200
    r = client.post(f"/api/provider/orders/{oid}/accept", json={"version": 1, "accept_contract": True}, headers=BETO)
    assert r.status_code == 200 and r.get_json()["status"] == "accepted"
    po = client.get(f"/api/provider/orders/{oid}", headers=BETO).get_json()
    assert po["members"][0]["payment_status"] == "none" and po["funding"]["confirmed"] == 0
    c = _charge(client, oid)["charge"]
    assert _post_webhook(client, _payment_event(c["qr_id"], 0.01, "P1"), "p1").status_code == 200
    po = client.get(f"/api/provider/orders/{oid}", headers=BETO).get_json()
    assert po["status"] == "funded"
    m = po["members"][0]
    assert m["payment_status"] == "confirmed" and po["funding"]["confirmed"] == po["funding"]["total"] > 0
    assert client.get(f"/api/provider/orders/{oid}", headers=ARIANA).status_code in (403, 404)
    assert [x["status"] for x in client.get("/api/provider/orders?status=funded", headers=BETO).get_json()] == ["funded"]


def test_provider_counter_offer_chosen_then_paid_shows_in_provider_view(client, pey, clock):
    pid = _sql("SELECT id FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0]
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    REAL = tcp.as_user("user_real_beto")
    oid = _bid(client, offer=1500)["id"]
    r = client.post(f"/api/provider/requests/{oid}/offer", json={"total": 1700}, headers=REAL)
    assert r.status_code == 200 and r.get_json()["bid"]["kind"] == "counter"
    assert client.get(f"/api/provider/orders/{oid}", headers=REAL).status_code == 404   # aún no es suya
    bid = next(b for b in client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()["bids"]
               if b["provider"]["id"] == pid)
    o = client.post(f"/api/orders/{oid}/bids/{bid['id']}/choose", headers=LUPITA).get_json()
    assert o["status"] == "offered" and o["offer"]["total"] == 1700
    assert any(x["id"] == oid for x in client.get("/api/provider/orders", headers=REAL).get_json())
    v = o["version"]
    assert client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True},
                       headers=LUPITA).status_code == 200
    r = client.post(f"/api/provider/orders/{oid}/accept", json={"version": v, "accept_contract": True}, headers=REAL)
    assert r.status_code == 200 and r.get_json()["status"] == "accepted"
    c = _charge(client, oid)["charge"]
    assert c["amount"] == 1700
    assert _post_webhook(client, _payment_event(c["qr_id"], 0.01, "B1"), "b1").status_code == 200
    po = client.get(f"/api/provider/orders/{oid}", headers=REAL).get_json()
    assert po["status"] == "funded" and po["funding"] == {"confirmed": 1700, "total": 1700}
    assert po["members"][0]["payment_status"] == "confirmed"


# ================================================================== 5. reporte y calificación
def test_report_validation_and_happy_path(client, clock):
    o = _funded(client, clock)
    oid = o["id"]
    bad = [{}, {"category": None}, {"category": "xx"}, {"category": ["otro"]}]
    for body in bad:
        r = client.post(f"/api/orders/{oid}/report", json=body, headers=LUPITA)
        assert r.status_code == 400 and "invalid_category" in str(r.get_json())
    assert client.post(f"/api/orders/{oid}/report", json={"category": "otro", "description": 5},
                       headers=LUPITA).status_code == 400
    assert client.post(f"/api/orders/{oid}/report", json={"category": "otro"}).status_code == 401
    assert client.post("/api/orders/99999/report", json={"category": "otro"}, headers=LUPITA).status_code == 404
    r = client.post(f"/api/orders/{oid}/report", json={"category": "litros_incompletos"}, headers=LUPITA)
    assert r.status_code == 201 and r.get_json()["report"]["status"] == "pendiente"
    assert _sql("SELECT description FROM reports")[0][0] is None
    assert client.post(f"/api/orders/{oid}/report", json={"category": "otro"}, headers=LUPITA).status_code == 409


@pytest.mark.parametrize("stars", [0, 6, -1, 2.5, "5", None, True, [5]])
def test_rate_rejects_invalid_stars(client, clock, stars):
    o = _funded(client, clock)
    oid = o["id"]
    client.post(f"/api/provider/orders/{oid}/deliveries",
                json={"member_id": o["members"][0]["id"], "liters": o["members"][0]["liters"],
                      "evidence_url": "https://example.com/f.jpg"}, headers=BETO)
    assert client.post(f"/api/orders/{oid}/confirm", json={"ok": True}, headers=LUPITA).get_json()["status"] == "delivered"
    r = client.post(f"/api/orders/{oid}/rate", json={"stars": stars}, headers=LUPITA)
    assert r.status_code == 400 and r.get_json()["error"] == "invalid_stars"
    assert _sql("SELECT count(*) FROM ratings")[0][0] == 0
    # ajena: un intruso no puede calificar; una calificación válida sí pasa y el comentario se recorta
    assert client.post(f"/api/orders/{oid}/rate", json={"stars": 5}, headers=ARIANA).status_code == 403
    r = client.post(f"/api/orders/{oid}/rate", json={"stars": 4, "comment": "x" * 900}, headers=LUPITA)
    assert r.status_code == 200 and len(_sql("SELECT comment FROM ratings")[0][0]) == 500
