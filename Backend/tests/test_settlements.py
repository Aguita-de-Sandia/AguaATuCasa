"""Liquidación semanal pagable y bloqueo por adeudo (API_V5.md)."""

import pathlib

import pytest

from conftest import as_user
from test_penalties_policy import _pay  # noqa: F401
from test_v3 import ARIANA, BETO, DAY, IZTA, LUPITA, _accept, _beto_id, _cancel, _direct, _funded, _sql, clock  # noqa: F401

ROOT = pathlib.Path(__file__).resolve().parents[1]
ADMIN = {"X-Admin-Token": "s3cret"}
SETTLEMENTS = "/api/provider/settlements"


@pytest.fixture(autouse=True)
def _admin(monkeypatch):
    monkeypatch.setenv("ADMIN_TOKEN", "s3cret")
    monkeypatch.delenv("PLATFORM_CLABE", raising=False)


def _reopen():
    """La prueba reescribe fechas a mano: se vuelve a abrir el cierre de semanas."""
    _sql("UPDATE providers SET settlements_closed_until = NULL")


def _provider_penalty(order_id, provider_id, ts, penalty=150):
    _sql("""INSERT INTO cancellations (order_id, by_party, provider_id, phase, penalty, refund_total,
                                       penalty_status, after_payment, created_at)
            VALUES (%s, 'provider', %s, 'firmado', %s, 0, 'pendiente', true, to_timestamp(%s))""",
         (order_id, provider_id, penalty, ts))


def _paid_last_week(client, clock, total=None, old_provider=True, penalty=150):
    """Un pedido de Don Beto pagado el viernes pasado (semana ya cerrada) y, si `penalty`, una
    amonestación de la pipa de esa semana: sin comisión, solo las amonestaciones generan liquidación."""
    j = _funded(client, clock, hours=3)
    if penalty:
        _provider_penalty(j["id"], _beto_id(client), clock.t - 4 * DAY, penalty)
    _sql("UPDATE order_members SET paid_at = to_timestamp(%s) WHERE order_id = %s", (clock.t - 4 * DAY, j["id"]))
    if total is not None:
        _sql("UPDATE orders SET total_price = %s WHERE id = %s", (total, j["id"]))
    _sql("UPDATE providers SET created_at = to_timestamp(%s) WHERE clerk_user_id = 'demo_beto'",
         (clock.t - (120 if old_provider else 3) * DAY,))
    _reopen()
    return j


def _funded_real(client, clock, real):
    """Pedido firmado y pagado con una pipa real (firma explícita, no automática)."""
    o = _direct(client, clock, hours=3)
    assert client.post(f"/api/provider/orders/{o['id']}/accept",      # primero acepta la pipa real
                       json={"version": 1, "accept_contract": True}, headers=real).status_code == 200
    _accept(client, o["id"])
    r = client.post(f"/api/orders/{o['id']}/pay", json={"idempotency_key": f"k-{o['id']}"}, headers=LUPITA)
    assert r.get_json()["status"] == "funded", r.get_json()
    return r.get_json()


def _list(client, headers=BETO):
    r = client.get(SETTLEMENTS, headers=headers)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def _make_overdue(client, clock):
    _paid_last_week(client, clock)
    s = _list(client)["settlements"][0]
    clock.t += 14 * DAY            # pasa el plazo
    return s["id"]


# ------------------------------------------------------------ cierre perezoso
def test_weekly_close_is_lazy_idempotent_and_has_due_date(client, clock):
    assert _list(client)["settlements"] == []
    _paid_last_week(client, clock)
    data = _list(client)
    assert len(data["settlements"]) == 1
    s = data["settlements"][0]
    # pagado el viernes 4/dic -> semana lun 30/nov a dom 6/dic
    assert s["period_start"] == "2026-11-30" and s["period_end"] == "2026-12-06"
    assert s["status"] == "pendiente" and s["commission"] == 0 and s["commission_iva"] == 0
    assert s["penalties"] == 150 and s["total"] == 150
    assert s["total"] == pytest.approx(s["commission"] + s["commission_iva"] + s["penalties"], abs=0.011)
    assert s["due_at"].startswith("2026-12-13T23:59:59") and s["overdue"] is False
    assert data["suspended"] is False and data["pending_total"] == s["total"]
    assert data["payment"]["clabe"] is None and "holahihola5@gmail.com" in data["payment"]["instructions"]
    assert len(_list(client)["settlements"]) == 1          # idempotente
    assert _sql("SELECT COUNT(*) FROM settlements")[0][0] == 1
    # la semana en curso no se cierra
    assert all(x["period_start"] < "2026-12-07" for x in _list(client)["settlements"])


def test_earnings_call_also_closes_weeks(client, clock):
    _paid_last_week(client, clock)
    assert _sql("SELECT COUNT(*) FROM settlements")[0][0] == 0
    client.get("/api/provider/earnings?period=week", headers=BETO)
    assert _sql("SELECT COUNT(*) FROM settlements")[0][0] == 1


def test_no_commission_and_weeks_without_penalties_create_no_settlement(client, clock):
    """Sin comisión: una semana con pedidos pagados pero sin amonestaciones no genera liquidación."""
    _paid_last_week(client, clock, total=100000, penalty=0)
    assert _list(client)["settlements"] == []
    e = client.get("/api/provider/earnings?period=month", headers=BETO).get_json()
    assert e["commission_rate"] == 0 and e["commission"] == 0
    assert _sql("SELECT COUNT(*) FROM settlements")[0][0] == 0


def test_settlement_only_charges_penalties(client, clock):
    _paid_last_week(client, clock, total=100000, penalty=200)
    s = _list(client)["settlements"][0]
    assert s["commission"] == 0 and s["commission_iva"] == 0
    assert s["penalties"] == 200 and s["total"] == 200


def test_penalties_are_linked_and_paid_with_the_settlement(client, clock):
    j = _funded(client, clock, hours=3)
    client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Se descompuso la pipa"}, headers=BETO)
    pen = _sql("SELECT penalty FROM cancellations WHERE by_party = 'provider'")[0][0]
    assert _list(client)["settlements"] == []              # semana en curso
    clock.t += 8 * DAY
    s = _list(client)["settlements"][0]
    assert s["penalties"] == float(pen) and s["commission"] == 0 and s["total"] == float(pen)
    assert s["penalty_items"][0]["order_id"] == j["id"] and s["penalty_items"][0]["penalty_status"] == "pendiente"
    assert _sql("SELECT settlement_id FROM cancellations WHERE by_party = 'provider'")[0][0] == s["id"]
    r = client.post(f"/api/admin/settlements/{s['id']}/verify", json={"paid": True}, headers=ADMIN)
    assert r.status_code == 200 and r.get_json()["status"] == "pagada" and r.get_json()["verified_by"] == "admin"
    assert _sql("SELECT penalty_status FROM cancellations WHERE by_party = 'provider'")[0][0] == "aplicada"
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["pending_count"] == 0 and me["pending_total"] == 0


# ------------------------------------------------------------ reportar, verificar, condonar
def test_report_validates_and_does_not_block(client, clock):
    sid = _make_overdue(client, clock)
    url = f"{SETTLEMENTS}/{sid}/report"
    assert client.post(url, json={}, headers=BETO).status_code == 400
    assert client.post(url, json={"reference": "ab"}, headers=BETO).status_code == 400
    assert client.post(url, json={"reference": "SPEI123"}, headers=LUPITA).status_code == 403
    assert client.post(f"{SETTLEMENTS}/9999/report", json={"reference": "SPEI123"}, headers=BETO).status_code == 404
    # ya vencida y sin reportar: suspendida
    assert _list(client)["suspended"] is True
    r = client.post(url, json={"reference": "  SPEI 123456  "}, headers=BETO)
    assert r.status_code == 200, r.get_json()
    j = r.get_json()
    assert j["status"] == "reportada" and j["reference"] == "SPEI 123456" and j["reported_at"]
    data = _list(client)
    assert data["suspended"] is False and data["suspension"] is None
    assert client.get("/api/me", headers=BETO).get_json()["penalties"]["suspended"] is False
    names = [q["name"] for q in client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500",
                                           headers=LUPITA).get_json()["quotes"]]
    assert "Pipas Don Beto" in names


def test_admin_verify_reject_and_waive(client, clock):
    sid = _make_overdue(client, clock)
    assert client.post(f"/api/admin/settlements/{sid}/verify", json={"paid": True}).status_code == 401
    assert client.post(f"/api/admin/settlements/{sid}/verify", json={"paid": "si"}, headers=ADMIN).status_code == 400
    assert client.post("/api/admin/settlements/9999/verify", json={"paid": True}, headers=ADMIN).status_code == 404
    client.post(f"{SETTLEMENTS}/{sid}/report", json={"reference": "CLAVE-9988"}, headers=BETO)
    lst = client.get("/api/admin/settlements?status=reportada", headers=ADMIN).get_json()["settlements"]
    assert [x["id"] for x in lst] == [sid] and lst[0]["provider_name"] == "Pipas Don Beto"
    # el admin rechaza: vuelve a 'pendiente' y, como ya venció, vuelve a bloquear
    r = client.post(f"/api/admin/settlements/{sid}/verify", json={"paid": False}, headers=ADMIN)
    assert r.get_json()["status"] == "pendiente" and r.get_json()["reported_at"] is None
    assert _list(client)["suspended"] is True
    # lo marca pagada: libera
    r = client.post(f"/api/admin/settlements/{sid}/verify", json={"paid": True}, headers=ADMIN)
    assert r.get_json()["status"] == "pagada" and r.get_json()["paid_at"]
    assert _list(client)["suspended"] is False
    assert client.post(f"{SETTLEMENTS}/{sid}/report", json={"reference": "OTRA-REF"}, headers=BETO).status_code == 409
    assert client.post(f"/api/admin/settlements/{sid}/waive", headers=ADMIN).status_code == 409


def test_waive_clears_debt_and_penalties(client, clock):
    j = _funded(client, clock, hours=3)
    client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Se descompuso la pipa"}, headers=BETO)
    clock.t += 8 * DAY
    s = _list(client)["settlements"][0]
    clock.t += 14 * DAY
    assert _list(client)["suspended"] is True
    r = client.post(f"/api/admin/settlements/{s['id']}/waive", headers=ADMIN)
    assert r.status_code == 200 and r.get_json()["status"] == "condonada"
    assert _sql("SELECT penalty_status FROM cancellations WHERE by_party = 'provider'")[0][0] == "condonada"
    assert _list(client)["suspended"] is False


def test_admin_settlements_are_404_without_token(client, clock, monkeypatch):
    monkeypatch.delenv("ADMIN_TOKEN", raising=False)
    assert client.post("/api/admin/settlements/1/verify", json={"paid": True}).status_code == 404
    assert client.post("/api/admin/settlements/1/waive").status_code == 404
    assert client.get("/api/admin/settlements").status_code == 404


def test_platform_clabe_is_shown_when_set(client, clock, monkeypatch):
    monkeypatch.setenv("PLATFORM_CLABE", "012345678901234567")
    pay = _list(client)["payment"]
    assert pay["clabe"] == "012345678901234567" and "012345678901234567" in pay["instructions"]


# ------------------------------------------------------------ suspensión por adeudo
def test_overdue_pendiente_suspends_from_quotes_requests_and_offers(client, clock):
    pid = _beto_id(client)
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (pid,))
    REAL = as_user("user_real_beto")
    bid = client.post("/api/orders/bid", json={"liters": 2500, "lat": IZTA[0], "lng": IZTA[1],
                                               "offer_total": 1500}, headers=ARIANA)
    assert bid.status_code == 201, bid.get_json()
    oid = bid.get_json()["id"]
    # sin deuda: aparece y puede ofertar
    assert any(i["id"] == oid for i in client.get("/api/provider/requests", headers=REAL).get_json()["requests"])

    # deuda vencida
    j = _funded_real(client, clock, REAL)
    _provider_penalty(j["id"], pid, clock.t - 4 * DAY)
    _sql("UPDATE order_members SET paid_at = to_timestamp(%s) WHERE order_id = %s", (clock.t - 4 * DAY, j["id"]))
    _sql("UPDATE providers SET created_at = to_timestamp(%s) WHERE id = %s", (clock.t - 120 * DAY, pid))
    _reopen()
    sid = _list(client, REAL)["settlements"][0]["id"]
    assert _list(client, REAL)["suspended"] is False       # aún dentro del plazo
    clock.t += 14 * DAY
    data = _list(client, REAL)
    assert data["suspended"] is True and data["suspension"]["overdue_total"] == data["settlements"][0]["total"]
    assert "suspendida por adeudo" in data["suspension"]["message"]

    qs = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500", headers=LUPITA).get_json()
    assert "Pipas Don Beto" not in [q["name"] for q in qs["quotes"]]
    rq = client.get("/api/provider/requests", headers=REAL).get_json()
    assert rq["requests"] == [] and rq["suspended"] is True and rq["suspension"]["overdue_count"] == 1
    r = client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=REAL)
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "provider_suspended"
    assert "suspendida" in r.get_json()["message"] and r.get_json()["error"]["details"]["overdue_total"] > 0
    d = client.post("/api/orders/direct", json={"provider_id": pid, "liters": 1000, "lat": IZTA[0],
                                                "lng": IZTA[1]}, headers=LUPITA)
    assert d.status_code == 409 and d.get_json()["error"] == "provider_unavailable"
    assert "deuda" not in d.get_json()["message"].lower() and "adeudo" not in d.get_json()["message"].lower()

    # al pagar (admin verifica) vuelve a todo
    client.post(f"/api/admin/settlements/{sid}/verify", json={"paid": True}, headers=ADMIN)
    qs = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500", headers=LUPITA).get_json()
    assert "Pipas Don Beto" in [q["name"] for q in qs["quotes"]]
    assert client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=REAL).status_code == 200


def test_suspended_provider_cannot_accept_new_orders_but_keeps_accepted_ones(client, clock):
    _sql("UPDATE providers SET clerk_user_id = 'user_real_beto' WHERE id = %s", (_beto_id(client),))
    REAL = as_user("user_real_beto")
    accepted = _funded_real(client, clock, REAL)           # ya aceptado y pagado
    _provider_penalty(accepted["id"], _beto_id(client), clock.t - 4 * DAY)
    new = _direct(client, clock, headers=ARIANA)            # ofrecido, la pipa aún no firma
    _sql("UPDATE order_members SET paid_at = to_timestamp(%s) WHERE order_id = %s", (clock.t - 4 * DAY, accepted["id"]))
    _sql("UPDATE providers SET created_at = to_timestamp(%s) WHERE id = %s", (clock.t - 120 * DAY, _beto_id(client)))
    _reopen()
    _list(client, REAL)
    clock.t += 14 * DAY
    r = client.post(f"/api/provider/orders/{new['id']}/accept",
                    json={"version": new["version"], "accept_contract": True}, headers=REAL)
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "provider_suspended"
    # el pedido que ya tenía sigue su curso (la pipa puede entregar)
    assert client.get(f"/api/provider/orders/{accepted['id']}", headers=REAL).status_code == 200
    assert client.get(f"/api/orders/{accepted['id']}", headers=LUPITA).get_json()["status"] == "funded"


def test_suspension_applies_without_the_provider_opening_the_app(client, clock):
    _paid_last_week(client, clock)           # nadie llama a /api/provider/*
    clock.t += 30 * DAY      # se cierra tarde: la liquidación nace con 3 días de gracia
    qs = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500", headers=LUPITA).get_json()
    assert "Pipas Don Beto" in [q["name"] for q in qs["quotes"]]
    clock.t += 4 * DAY
    qs = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500", headers=LUPITA).get_json()
    assert "Pipas Don Beto" not in [q["name"] for q in qs["quotes"]]
    assert _sql("SELECT COUNT(*) FROM settlements WHERE status = 'pendiente'")[0][0] == 1


def test_me_penalties_are_settlement_based(client, clock):
    _paid_last_week(client, clock)
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["pending_count"] == 1 and me["pending_total"] > 0 and me["overdue_total"] == 0
    assert me["suspended"] is False and me["next_due_at"].startswith("2026-12-13")
    clock.t += 14 * DAY
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["suspended"] is True and me["overdue_total"] == me["pending_total"]


# ------------------------------------------------------------ limpieza de datos legados
def _legacy_rows(client, clock):
    """Tres pedidos cancelados con la política anterior, insertados a mano."""
    o = [_funded(client, clock, hours=3)["id"] for _ in range(1)]
    hid = _sql("SELECT id FROM households WHERE clerk_user_id = 't_lupita'")[0][0]
    pid = _beto_id(client)
    _sql("DELETE FROM cancellations")
    rows = [
        # (by_party, phase, penalty, status)
        ("client", "firmado", 50, "pendiente"),         # cliente: nunca se descontó
        ("client", "en_camino", 300, "pendiente"),
        ("client", "firmado", 80, "aplicada"),          # cliente: sí se descontó (pagado)
        ("provider", "firmado", 0, "condonada"),        # pipa antes del pago
        ("provider", "firmado", 150, "pendiente"),      # pipa con pedido pagado
        ("provider", "firmado", 90, "pendiente"),       # pipa: monto sin pago (política vieja)
    ]
    for by, phase, pen, st in rows:
        _sql("""INSERT INTO cancellations (order_id, by_party, household_id, provider_id, phase, penalty,
                                           refund_total, penalty_status, after_payment)
                VALUES (%s, %s, %s, %s, %s, %s, 0, %s, false)""",
             (o[0], by, hid if by == "client" else None, pid if by == "provider" else None, phase, pen, st))
    return rows


def test_legacy_migration_is_idempotent_and_safe(client, clock, db_url):
    import psycopg
    _legacy_rows(client, clock)
    schema = (ROOT / "database" / "schema.sql").read_text(encoding="utf-8")

    def snapshot():
        return _sql("SELECT id, by_party, penalty, penalty_status, after_payment FROM cancellations ORDER BY id")

    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(schema)
    first = snapshot()
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(schema)
        conn.execute(schema)
    assert snapshot() == first
    # ningún monto se borra; los del cliente nunca descontados quedan condonados
    assert [r[2] for r in first] == [50, 300, 80, 0, 150, 90]
    assert [r[3] for r in first] == ["condonada", "condonada", "aplicada", "condonada", "pendiente", "pendiente"]
    assert [r[4] for r in first] == [False, False, True, False, True, True]
