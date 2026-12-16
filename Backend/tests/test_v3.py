"""API v3: roles separados, contrato, cancelaciones con amonestación, chat del pipero y reset_users."""

import os
from datetime import datetime, timedelta
from decimal import Decimal

import psycopg
import pytest

from clients import gemini_client
from conftest import as_user
from services import fleet_logic as fleet
from services import provider_agent_service as agent_svc

LUPITA = as_user("t_lupita")
ARIANA = as_user("t_ariana")
BETO = as_user("demo_beto")
IZTA = (19.3562, -99.0881)
T0 = datetime(2026, 12, 8, 12, 0, tzinfo=fleet.MX_TZ).timestamp()  # martes, mediodía CDMX
DAY = 86400


class Clock:
    def __init__(self):
        self.t = T0

    def __call__(self):
        return self.t


@pytest.fixture()
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(fleet, "now", c)
    return c


def _sql(sql, params=()):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        cur = conn.execute(sql, params or None)
        return cur.fetchall() if cur.description else None


def _beto_id(client):
    return next(t["id"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
                if t["name"] == "Pipas Don Beto")


def _direct(client, clock, hours=None, headers=LUPITA, liters=2500):
    body = {"provider_id": _beto_id(client), "liters": liters, "lat": IZTA[0], "lng": IZTA[1],
            "address": "Calle Cedro 12", "max_budget": 5000}
    if hours is not None:
        body["scheduled_at"] = (datetime.fromtimestamp(clock.t, fleet.MX_TZ) + timedelta(hours=hours)).isoformat()
    r = client.post("/api/orders/direct", json=body, headers=headers)
    assert r.status_code == 201, r.get_json()
    return r.get_json()


def _accept(client, oid, headers=LUPITA, version=1):
    r = client.post(f"/api/orders/{oid}/accept", json={"version": version, "accept_contract": True},
                    headers=headers)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def _signed(client, clock, hours=None, headers=LUPITA):
    o = _direct(client, clock, hours, headers)
    j = _accept(client, o["id"], headers)
    assert j["status"] == "accepted" and j["contract_signed"] is True
    return j


def _funded(client, clock, hours=None, headers=LUPITA):
    j = _signed(client, clock, hours, headers)
    r = client.post(f"/api/orders/{j['id']}/pay", json={"idempotency_key": f"k-{j['id']}"}, headers=headers)
    assert r.get_json()["status"] == "funded", r.get_json()
    return r.get_json()


def _cancel(client, oid, headers=LUPITA, reason=None):
    r = client.post(f"/api/orders/{oid}/cancel", json={"reason": reason} if reason else {}, headers=headers)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def _pct(total, pct, minimum):
    return min(total, max(round(total * pct, 2), minimum))


# ------------------------------------------------------------------ §1 roles
def test_role_is_locked_on_first_choice(client):
    h = as_user("fresh_a")
    me = client.get("/api/me", headers=h).get_json()
    assert me["role_locked"] is False and me["side"] is None
    assert me["penalties"] == {"pending_count": 0, "pending_total": 0, "blocked_until": None,
                             "overdue_count": 0, "overdue_total": 0, "suspended": False, "next_due_at": None}

    r = client.post("/api/me/role", json={"role": "solicitante", "name": "Ana"}, headers=h)
    assert r.status_code == 200
    me = client.get("/api/me", headers=h).get_json()
    assert me["role_locked"] is True and me["side"] == "cliente"

    # el mismo lado se permite (datos), y vecino cuenta como cliente
    r = client.post("/api/me/role", json={"role": "vecino", "name": "Ana B", "address": "Calle 1"}, headers=h)
    assert r.status_code == 200 and r.get_json()["name"] == "Ana B"
    # el otro lado sin confirmar: 409
    r = client.post("/api/me/role", json={"role": "proveedor", "name": "Ana"}, headers=h)
    assert r.status_code == 409
    j = r.get_json()
    assert j["error"] == "role_locked"
    assert "registrada como cliente" in j["message"] and "add_side" in j["message"]
    assert client.get("/api/me", headers=h).get_json()["sides"] == ["cliente"]   # no cambió


def test_provider_role_is_locked_too(client):
    h = as_user("fresh_b")
    r = client.post("/api/me/role", json={"role": "proveedor", "name": "Chuy"}, headers=h)
    assert r.status_code == 200 and r.get_json()["provider"]
    assert client.get("/api/me", headers=h).get_json()["side"] == "proveedor"
    r = client.post("/api/me/role", json={"role": "solicitante"}, headers=h)
    assert r.status_code == 409 and r.get_json()["error"] == "role_locked"
    assert "registrada como pipero" in r.get_json()["message"] and "como cliente" in r.get_json()["message"]
    assert client.post("/api/me/role", json={"role": "proveedor", "name": "Chuy 2"}, headers=h).status_code == 200


def test_legacy_role_without_lock_can_still_choose(client):
    h = as_user("fresh_legacy")
    client.get("/api/me", headers=h)
    _sql("UPDATE households SET role = 'proveedor' WHERE clerk_user_id = 'fresh_legacy'")  # default viejo
    assert client.get("/api/me", headers=h).get_json()["side"] is None
    assert client.post("/api/me/role", json={"role": "solicitante"}, headers=h).status_code == 200


def test_require_client_and_require_provider(client, clock):
    body = {"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos"}
    # sin rol fijado: no puede pedir
    r = client.post("/api/orders", json=body, headers=as_user("fresh_c"))
    assert r.status_code == 403 and r.get_json()["error"] == "role_mismatch"
    # una cuenta de pipero tampoco
    r = client.post("/api/orders", json=body, headers=BETO)
    assert r.status_code == 403 and r.get_json()["error"] == "role_mismatch"
    assert "no está registrada como cliente" in r.get_json()["message"]
    q = f"lat={IZTA[0]}&lng={IZTA[1]}&liters=2500"
    for path in (f"/api/quotes?{q}", f"/api/fleet/quotes?{q}"):
        assert client.get(path, headers=BETO).status_code == 403
        assert client.get(path, headers=LUPITA).status_code == 200
    for method, path, payload in (
        ("post", "/api/orders/direct", {"provider_id": 1, "liters": 100, "lat": 19.3, "lng": -99.0}),
        ("post", "/api/orders/bid", {"liters": 100, "lat": 19.3, "lng": -99.0, "offer_total": 500}),
        ("post", "/api/orders/join", {"invite_code": "ABC123", "liters": 100}),
        ("post", "/api/orders/1/negotiate", {}),
        ("post", "/api/orders/1/accept", {"version": 1, "accept_contract": True}),
        ("post", "/api/orders/1/pay", {"idempotency_key": "x"}),
        ("post", "/api/orders/1/codi/charge", {}),
        ("post", "/api/orders/1/rate", {"stars": 5}),
        ("post", "/api/orders/1/report", {"category": "otro"}),
        ("post", "/api/orders/1/cancel", {}),
        ("patch", "/api/orders/1", {"liters": 100}),
        ("patch", "/api/orders/1/members/me", {"liters": 100}),
        ("post", "/api/orders/1/leave", {}),
        ("post", "/api/orders/1/offer", {"offer_total": 500}),
        ("post", "/api/orders/1/bids/1/choose", {}),
        ("post", "/api/orders/1/confirm", {"ok": True}),
    ):
        r = getattr(client, method)(path, json=payload, headers=BETO)
        assert r.status_code == 403 and r.get_json()["error"] == "role_mismatch", (path, r.get_json())
        r = getattr(client, method)(path, json=payload, headers=as_user("fresh_c"))
        assert r.status_code == 403 and r.get_json()["error"] == "role_mismatch", (path, r.get_json())
    # abiertos a cualquier sesión
    assert client.get("/api/fleet", headers=BETO).status_code == 200
    assert client.get("/api/fleet", headers=as_user("fresh_c")).status_code == 200
    assert client.get("/api/weather", headers=BETO).status_code == 200

    # require_provider: un cliente no entra, ni una cuenta con pipa pero del lado cliente
    assert client.get("/api/provider/tariff", headers=LUPITA).get_json()["error"] == "not_a_provider"
    _sql("""INSERT INTO households (clerk_user_id, role, role_locked_at) VALUES ('fresh_mix', 'solicitante', now())""")
    _sql("""INSERT INTO providers (name, zone, capacity_l, price_per_1000, min_total, clerk_user_id)
            VALUES ('Pipa Mixta', 'Iztapalapa', 5000, 200, 500, 'fresh_mix')""")
    r = client.get("/api/provider/tariff", headers=as_user("fresh_mix"))
    assert r.status_code == 403 and r.get_json()["error"] == "not_a_provider"
    assert client.get("/api/provider/tariff", headers=BETO).status_code == 200


# ------------------------------------------------------------------ v4 perfil doble
def test_dual_profile_one_side_per_request(client, clock):
    h = as_user("fresh_dual")
    assert client.post("/api/me/role", json={"role": "solicitante", "name": "Dani"}, headers=h).status_code == 200
    r = client.post("/api/me/role", json={"role": "proveedor", "name": "Dani", "add_side": True,
                                         "provider": {"name": "Pipa Dani", "zone": "Iztapalapa"}}, headers=h)
    assert r.status_code == 200 and r.get_json()["sides"] == ["cliente", "proveedor"]
    me = client.get("/api/me", headers=h).get_json()
    assert me["sides"] == ["cliente", "proveedor"] and me["side"] is None and me["role"] == "solicitante"
    cli = {**h, "X-Agua-Side": "cliente"}
    pro = {**h, "X-Agua-Side": "proveedor"}
    assert client.get("/api/me", headers=cli).get_json()["side"] == "cliente"
    assert client.get("/api/me", headers=pro).get_json()["side"] == "proveedor"

    # sin header no se adivina; con el lado equivocado tampoco
    assert client.get("/api/provider/tariff", headers=h).get_json()["error"] == "side_required"
    r = client.get("/api/provider/tariff", headers=cli)
    assert r.status_code == 403 and "modo pipero" in r.get_json()["message"]
    assert client.get("/api/provider/tariff", headers=pro).status_code == 200
    q = f"lat={IZTA[0]}&lng={IZTA[1]}&liters=2500"
    assert client.get(f"/api/quotes?{q}", headers=pro).status_code == 403

    # el cliente no ve ni contrata su propia pipa
    own = client.get("/api/me", headers=pro).get_json()["provider"]["id"]
    quotes = client.get(f"/api/quotes?{q}", headers=cli).get_json()["quotes"]
    assert own not in [x["provider_id"] for x in quotes]
    r = client.post("/api/orders/direct", json={"provider_id": own, "liters": 1000, "lat": IZTA[0],
                                                "lng": IZTA[1]}, headers=cli)
    assert r.status_code == 403 and r.get_json()["error"] == "own_provider"

    # su pipa no ve ni oferta en el pedido de su propio hogar (con el alta de pipero ya completa)
    _sql("UPDATE providers SET onboarding_completed_at = now() WHERE id = %s", (own,))
    r = client.post("/api/orders/bid", json={"liters": 1000, "lat": IZTA[0], "lng": IZTA[1],
                                             "offer_total": 300}, headers=cli)
    assert r.status_code in (200, 201), r.get_json()
    oid = r.get_json()["id"]
    reqs = client.get("/api/provider/requests", headers=pro).get_json()["requests"]
    assert oid not in [x["id"] for x in reqs]
    r = client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=pro)
    assert r.status_code == 403 and r.get_json()["error"] == "own_order"


# ------------------------------------------------------------------ §2 contrato
def test_accept_requires_contract_acceptance(client, clock):
    o = _direct(client, clock)
    for body in ({"version": 1}, {"version": 1, "accept_contract": False}, {"version": 1, "accept_contract": "true"}):
        r = client.post(f"/api/orders/{o['id']}/accept", json=body, headers=LUPITA)
        assert r.status_code == 400 and r.get_json()["error"] == "contract_not_accepted"
    # la pipa demo acepta sola: sin contrato explícito
    assert client.get(f"/api/orders/{o['id']}", headers=LUPITA).get_json()["offer"]["provider_accepted_version"] == 1
    # una pipa real sí debe aceptar el contrato
    _sql("UPDATE providers SET clerk_user_id = 'user_beto_real' WHERE clerk_user_id = 'demo_beto'")
    _sql("UPDATE households SET role = 'proveedor', role_locked_at = now() WHERE clerk_user_id = 'demo_beto'")
    _sql("UPDATE households SET clerk_user_id = 'user_beto_real' WHERE clerk_user_id = 'demo_beto'")
    real = as_user("user_beto_real")
    _sql("UPDATE orders SET provider_accepted_version = NULL")
    r = client.post(f"/api/provider/orders/{o['id']}/accept", json={"version": 1}, headers=real)
    assert r.status_code == 400 and r.get_json()["error"] == "contract_not_accepted"
    r = client.post(f"/api/provider/orders/{o['id']}/accept", json={"version": 1, "accept_contract": True},
                    headers=real)
    assert r.status_code == 200 and r.get_json()["contract_signed"] is False   # falta el cliente
    j = _accept(client, o["id"])
    assert j["status"] == "accepted" and j["contract_signed"] is True


def test_contract_snapshot_view_and_lock(client, clock):
    o = _direct(client, clock)
    assert client.get(f"/api/orders/{o['id']}/contract", headers=LUPITA).get_json() == {
        **client.get(f"/api/orders/{o['id']}/contract", headers=LUPITA).get_json(),
        "contract": None, "signed": False, "phase": "sin_contrato"}
    j = _accept(client, o["id"])
    assert j["contract_folio"] == f"CT-{o['id']}"
    c = client.get(f"/api/orders/{o['id']}/contract", headers=LUPITA).get_json()
    assert c["signed"] is True and c["phase"] == "firmado"
    k = c["contract"]
    assert k["folio"] == f"CT-{o['id']}" and k["version"] == 1 and k["total"] == j["offer"]["total"]
    assert k["liters_total"] == 2500 and k["address"] == "Calle Cedro 12" and k["signed_at"]
    assert k["provider"]["name"] == "Pipas Don Beto" and k["provider"]["plate"] == "AGF-102"
    assert k["members"] == [{"household_id": j["members"][0]["household_id"], "name": None,
                             "liters": 2500, "share": k["total"]}]
    assert set(k["cancel_policy"]) >= {"client", "provider", "late_minutes"}
    text = " ".join(c["terms"])
    assert len(c["terms"]) >= 7 and "holahihola5@gmail.com" in text and "CoDi" in text
    assert "60 minutos" in text and "reembols" in text and "precio" in text.lower()
    assert set(c["cancel_quote"]) == {"client", "provider"}
    for side in c["cancel_quote"].values():
        assert {"allowed", "penalty", "refund", "explanation", "phase", "funded", "kept_by",
                "collected_via", "counts_toward_block", "cancel_count", "block_limit"} <= set(side)
        assert side["allowed"] is True
    # también la pipa la ve; un tercero no
    assert client.get(f"/api/orders/{o['id']}/contract", headers=BETO).status_code == 200
    assert client.get(f"/api/orders/{o['id']}/contract", headers=ARIANA).status_code == 403
    assert client.get("/api/orders/99999/contract", headers=LUPITA).status_code == 404

    # la foto no cambia aunque cambie la pipa
    _sql("UPDATE providers SET name = 'Otro nombre' WHERE clerk_user_id = 'demo_beto'")
    again = client.get(f"/api/orders/{o['id']}/contract", headers=LUPITA).get_json()["contract"]
    assert again["provider"]["name"] == "Pipas Don Beto"

    # candado
    code = j["invite_code"]
    attempts = [
        client.patch(f"/api/orders/{o['id']}", json={"liters": 1000}, headers=LUPITA),
        client.patch(f"/api/orders/{o['id']}/members/me", json={"liters": 1000}, headers=LUPITA),
        client.post("/api/orders/join", json={"invite_code": code, "liters": 500}, headers=ARIANA),
        client.post(f"/api/orders/{o['id']}/negotiate", headers=LUPITA),
        client.post(f"/api/orders/{o['id']}/offer", json={"offer_total": 900}, headers=LUPITA),
        client.post(f"/api/orders/{o['id']}/bids/1/choose", headers=LUPITA),
    ]
    for r in attempts:
        assert r.status_code == 409 and r.get_json()["error"] == "contract_locked", r.get_json()
    assert attempts[0].get_json()["message"] == ("Ya hay un contrato firmado: el precio y los litros no se "
                                                 "pueden cambiar.")
    # Ariana no pudo entrar
    after = client.get(f"/api/orders/{o['id']}", headers=LUPITA).get_json()
    assert after["liters_total"] == 2500 and len(after["members"]) == 1


def test_contract_not_signed_while_pending_acceptance(client, clock):
    o = _direct(client, clock)
    assert o["contract_signed"] is False and o["contract_folio"] is None and o["cancellation"] is None
    assert o["members"][0]["refund_due"] is None and o["members"][0]["refund_status"] is None


# ------------------------------------------------------------------ §2.1 cancelación del cliente
def test_client_cancel_without_contract_is_free(client, clock):
    o = _direct(client, clock)
    q = client.get(f"/api/orders/{o['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["allowed"] is True and q["penalty"] == 0 and q["refund"] == 0 and q["counts_toward_block"] is False
    # solo el organizador
    assert client.post(f"/api/orders/{o['id']}/cancel", headers=ARIANA).status_code == 403
    j = _cancel(client, o["id"], reason="Ya no lo necesito")
    assert j["order"]["status"] == "cancelled"
    c = j["cancellation"]
    assert c["by"] == "client" and c["phase"] == "sin_contrato" and c["penalty"] == 0
    assert c["refund_total"] == 0 and c["reason"] == "Ya no lo necesito" and c["id"] and c["created_at"]
    assert j["order"]["cancellation"]["id"] == c["id"]
    # repetir es idempotente
    assert _cancel(client, o["id"])["cancellation"]["id"] == c["id"]
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["pending_count"] == 0


def test_client_cancel_signed_unpaid_is_free_and_does_not_count(client, clock):
    j = _signed(client, clock)
    total = j["offer"]["total"]
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]
    assert q["client"]["penalty"] == 0 and q["client"]["refund"] == 0
    assert q["client"]["counts_toward_block"] is False and q["client"]["cancel_count"] == 0
    assert "Sin costo y sin sanción" in q["client"]["explanation"]
    assert q["provider"]["penalty"] == 0 and q["provider"]["strike"] is False
    out = _cancel(client, j["id"])
    assert out["cancellation"]["phase"] == "firmado" and out["cancellation"]["penalty"] == 0
    assert out["cancellation"]["counts_toward_block"] is False
    # sin deuda pendiente
    me = client.get("/api/me", headers=LUPITA).get_json()["penalties"]
    assert me["pending_count"] == 0 and me["pending_total"] == 0 and me["blocked_until"] is None
    assert total > 0
    # ya cancelado: ya no se puede volver a cancelar con otra regla
    q2 = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()
    assert q2["phase"] == "cancelado" and q2["cancel_quote"]["client"]["allowed"] is False


def test_client_cancel_signed_paid_deducts_penalty_from_refund(client, clock):
    j = _funded(client, clock, hours=3)   # citada en 3 h: la pipa aún no sale
    assert j["status"] == "funded"
    total = j["offer"]["total"]
    expected = _pct(total, 0.10, 50)
    out = _cancel(client, j["id"], reason="Cambio de planes")
    c, o = out["cancellation"], out["order"]
    assert c["phase"] == "firmado" and c["penalty"] == expected
    assert c["refund_total"] == pytest.approx(total - expected)
    m = o["members"][0]
    assert m["payment_status"] == "refunded" and m["refund_status"] == "pendiente"
    assert m["refund_due"] == pytest.approx(total - expected)
    # descontada del reembolso: no queda pendiente en la cuenta
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["pending_count"] == 0
    assert _sql("SELECT penalty_status FROM cancellations")[0][0] == "aplicada"
    # la pipa marca el reembolso como hecho
    r = client.post(f"/api/provider/orders/{j['id']}/refunds/{m['id']}/done", headers=BETO)
    assert r.status_code == 200 and r.get_json()["members"][0]["refund_status"] == "hecho"
    assert client.post(f"/api/provider/orders/{j['id']}/refunds/{m['id']}/done", headers=BETO).status_code == 200
    assert client.post(f"/api/provider/orders/{j['id']}/refunds/99999/done", headers=BETO).status_code == 404
    assert client.post(f"/api/provider/orders/{j['id']}/refunds/{m['id']}/done", headers=LUPITA).status_code == 403


def test_client_cancel_in_transit_pays_transfer_fee(client, clock):
    j = _funded(client, clock)   # sin cita: sale de inmediato
    assert _sql("SELECT dispatched_at IS NOT NULL FROM orders WHERE id = %s", (j["id"],))[0][0] is True
    total = j["offer"]["total"]
    row = _sql("""SELECT o.dispatched_from, o.lat, o.lng, p.fixed_fee, p.price_per_km
                    FROM orders o JOIN providers p ON p.id = o.provider_id WHERE o.id = %s""", (j["id"],))[0]
    frm = row[0]
    km = fleet.haversine_km(frm["lat"], frm["lng"], row[1], row[2])
    transfer = round(float(row[3]) + km * float(row[4] or 0), 2)
    expected = min(total, max(transfer, round(total * 0.25, 2)))
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()
    assert q["phase"] == "en_camino"
    assert q["cancel_quote"]["client"]["penalty"] == pytest.approx(expected, abs=0.011)
    assert q["cancel_quote"]["provider"]["penalty"] == _pct(total, 0.30, 250)
    out = _cancel(client, j["id"])
    assert out["cancellation"]["phase"] == "en_camino"
    assert out["cancellation"]["penalty"] == pytest.approx(expected, abs=0.011)
    assert out["cancellation"]["penalty"] >= round(total * 0.25, 2) - 0.01
    assert out["order"]["members"][0]["refund_due"] == pytest.approx(total - expected, abs=0.011)


def test_cannot_cancel_after_delivery(client, clock):
    j = _funded(client, clock)
    _sql("UPDATE order_members SET delivery_status = 'delivered' WHERE order_id = %s", (j["id"],))
    r = client.post(f"/api/orders/{j['id']}/cancel", headers=LUPITA)
    assert r.status_code == 409 and r.get_json()["error"] == "cannot_cancel"
    assert client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["phase"] == "entregado"
    _sql("UPDATE orders SET status = 'delivered' WHERE id = %s", (j["id"],))
    assert client.post(f"/api/orders/{j['id']}/cancel", headers=LUPITA).status_code == 409
    r = client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "ya no puedo"}, headers=BETO)
    assert r.status_code == 409 and r.get_json()["error"] == "cannot_cancel"


# ------------------------------------------------------------------ retraso
def test_late_by_scheduled_time_is_free_and_charges_the_provider(client, clock):
    j = _funded(client, clock, hours=2)
    total = j["offer"]["total"]
    sched = clock.t + 2 * 3600
    # 59 minutos después de la cita todavía no es retraso
    clock.t = sched + 59 * 60
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["penalty"] == _pct(total, 0.10, 50)
    # 61 minutos: gratis para el cliente
    clock.t = sched + 61 * 60
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["penalty"] == 0 and q["refund"] == pytest.approx(total) and "retraso" in q["explanation"]
    out = _cancel(client, j["id"], reason="No llegó")
    assert out["cancellation"]["phase"] == "retraso" and out["cancellation"]["penalty"] == 0
    assert out["cancellation"]["refund_total"] == pytest.approx(total)
    assert out["order"]["members"][0]["refund_due"] == pytest.approx(total)
    # la amonestación va a la pipa con la tarifa de "en camino" (30 %, mínimo $250), sin strike
    rows = _sql("SELECT by_party, penalty, penalty_status FROM cancellations ORDER BY id")
    assert rows[0][0] == "client" and float(rows[0][1]) == 0
    assert rows[1][0] == "provider" and float(rows[1][1]) == _pct(total, 0.30, 250) and rows[1][2] == "pendiente"
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 0
    # y no cuenta para el bloqueo del cliente
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"] is None
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["pending_count"] == 1 and me["pending_total"] == _pct(total, 0.30, 250)


def test_late_by_eta_after_dispatch(client, clock):
    j = _funded(client, clock)   # sale de inmediato
    total = j["offer"]["total"]
    clock.t += fleet.TRIP_S + 59 * 60
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["penalty"] > 0
    clock.t += 2 * 60
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["penalty"] == 0 and q["refund"] == pytest.approx(total)
    out = _cancel(client, j["id"])
    assert out["cancellation"]["phase"] == "retraso"


# ------------------------------------------------------------------ cancelación de la pipa
def test_provider_cancel_without_contract_is_free(client, clock):
    o = _direct(client, clock)
    r = client.post(f"/api/provider/orders/{o['id']}/cancel", json={"reason": "no me da tiempo"}, headers=BETO)
    assert r.status_code == 200, r.get_json()
    j = r.get_json()
    assert j["order"]["status"] == "cancelled" and j["order"]["cancel_reason"] == "provider_rejected"
    assert j["order"]["cancellation"]["reason"] == "no me da tiempo"
    assert j["cancellation"]["by"] == "provider" and j["cancellation"]["phase"] == "sin_contrato"
    assert j["cancellation"]["penalty"] == 0
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 0


def test_provider_cancel_validates_reason_and_ownership(client, clock):
    j = _signed(client, clock)
    for body in ({}, {"reason": "no"}, {"reason": "    "}):
        r = client.post(f"/api/provider/orders/{j['id']}/cancel", json=body, headers=BETO)
        assert r.status_code == 400 and r.get_json()["error"] == "invalid_reason"
    assert client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "porque sí"},
                       headers=LUPITA).status_code == 403
    assert client.post("/api/provider/orders/99999/cancel", json={"reason": "porque sí"},
                       headers=BETO).status_code == 404


def test_provider_cancel_signed_adds_strike_penalty_and_refunds(client, clock):
    j = _funded(client, clock, hours=3)   # firmado, pagado y sin salir
    total = j["offer"]["total"]
    r = client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Se descompuso la pipa"},
                    headers=BETO)
    assert r.status_code == 200, r.get_json()
    out = r.get_json()
    c = out["cancellation"]
    assert c["by"] == "provider" and c["phase"] == "firmado" and c["penalty"] == _pct(total, 0.20, 150)
    assert c["refund_total"] == pytest.approx(total) and c["reason"] == "Se descompuso la pipa"
    o = out["order"]
    assert o["status"] == "cancelled" and o["cancellation"]["id"] == c["id"]
    m = o["members"][0]
    assert m["refund_due"] == pytest.approx(total) and m["refund_status"] == "pendiente"
    # strike con la duración de 7 días (primer strike)
    strikes, until = _sql("SELECT strikes, penalty_until FROM providers WHERE clerk_user_id = 'demo_beto'")[0]
    assert strikes == 1 and until.timestamp() == pytest.approx(clock.t + 7 * DAY, abs=2)
    rep = client.get("/api/provider/reputation", headers=BETO).get_json()
    assert rep["strikes"] == 1 and rep["penalized"] is True
    # cancelar de nuevo es idempotente: no suma otro strike
    assert client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "otra vez"},
                       headers=BETO).get_json()["cancellation"]["id"] == c["id"]
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 1

    # ganancias: la amonestación se resta del neto
    e = client.get("/api/provider/earnings?period=week", headers=BETO).get_json()
    assert e["penalties"] == c["penalty"]
    assert e["net_estimate"] == pytest.approx(
        e["subtotal"] - e["commission"] - e["commission_iva"] - e["isr_estimate"] - e["penalties"], abs=0.02)
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["pending_count"] == 1 and me["pending_total"] == c["penalty"]
    # el cliente no recibe amonestación
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["pending_total"] == 0


def test_provider_cancel_in_transit_and_second_strike_lasts_15_days(client, clock):
    j = _funded(client, clock)
    total = j["offer"]["total"]
    out = client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Tuve una emergencia"},
                      headers=BETO).get_json()
    assert out["cancellation"]["phase"] == "en_camino"
    assert out["cancellation"]["penalty"] == _pct(total, 0.30, 250)
    clock.t += 10 * DAY   # el primer castigo ya terminó
    j2 = _funded(client, clock, hours=3)
    client.post(f"/api/provider/orders/{j2['id']}/cancel", json={"reason": "Otra emergencia"}, headers=BETO)
    strikes, until = _sql("SELECT strikes, penalty_until FROM providers WHERE clerk_user_id = 'demo_beto'")[0]
    assert strikes == 2 and until.timestamp() == pytest.approx(clock.t + 15 * DAY, abs=2)


def test_earnings_penalties_default_to_zero_and_only_pending_in_period(client, clock):
    e = client.get("/api/provider/earnings?period=week", headers=BETO).get_json()
    assert e["penalties"] == 0
    j = _funded(client, clock, hours=3)
    client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Cancelo por falla"}, headers=BETO)
    total = j["offer"]["total"]
    assert client.get("/api/provider/earnings?period=month", headers=BETO).get_json()["penalties"] \
        == _pct(total, 0.20, 150)
    # una amonestación ya aplicada o de otro periodo no resta
    _sql("UPDATE cancellations SET penalty_status = 'aplicada'")
    assert client.get("/api/provider/earnings?period=week", headers=BETO).get_json()["penalties"] == 0
    _sql("UPDATE cancellations SET penalty_status = 'pendiente'")
    clock.t += 40 * DAY
    assert client.get("/api/provider/earnings?period=week", headers=BETO).get_json()["penalties"] == 0


# ------------------------------------------------------------------ bloqueo del cliente
def test_client_blocked_after_two_paid_cancellations(client, clock):
    for _ in range(2):
        _cancel(client, _funded(client, clock, hours=3)["id"])
        clock.t += 60
    me = client.get("/api/me", headers=LUPITA).get_json()["penalties"]
    assert me["pending_count"] == 0 and me["blocked_until"]
    for path, body in (
        ("/api/orders", {"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos"}),
        ("/api/orders/direct", {"provider_id": _beto_id(client), "liters": 2500, "lat": IZTA[0], "lng": IZTA[1]}),
        ("/api/orders/bid", {"liters": 2500, "lat": IZTA[0], "lng": IZTA[1], "offer_total": 1500}),
    ):
        r = client.post(path, json=body, headers=LUPITA)
        assert r.status_code == 403, (path, r.get_json())
        j = r.get_json()
        assert j["error"]["code"] == "client_blocked" and j["error"]["details"]["blocked_until"] == me["blocked_until"]
    # otra cuenta no se afecta; y pasados 7 días puede volver a pedir
    assert client.post("/api/orders/direct", json={"provider_id": _beto_id(client), "liters": 2500,
                                                   "lat": IZTA[0], "lng": IZTA[1]},
                       headers=ARIANA).status_code == 201
    clock.t += 8 * DAY
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"] is None
    assert client.post("/api/orders", json={"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos"},
                       headers=LUPITA).status_code == 201


def test_one_paid_cancellation_does_not_block(client, clock):
    _cancel(client, _funded(client, clock, hours=3)["id"])
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"] is None
    assert client.post("/api/orders/direct", json={"provider_id": _beto_id(client), "liters": 2500,
                                                   "lat": IZTA[0], "lng": IZTA[1]},
                       headers=LUPITA).status_code == 201


def test_free_cancellations_never_block(client, clock):
    for _ in range(3):
        _cancel(client, _direct(client, clock)["id"])     # sin contrato
    for _ in range(3):
        _cancel(client, _signed(client, clock)["id"])     # firmado pero sin pagar: tampoco cuenta
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"] is None


# ------------------------------------------------------------------ §3 chat del pipero
CHAT = "/api/provider/agent/chat"


def _chat(client, message, headers=BETO, **extra):
    return client.post(CHAT, json={"message": message, **extra}, headers=headers)


@pytest.mark.parametrize("message,needles", [
    ("¿Cómo está mi precio?", ["$200 por mil litros", "mediana"]),
    ("¿Cuánto cobro por kilómetro?", ["por km"]),
    ("¿Qué clima hay hoy?", ["Clima normal"]),
    ("Explícame el IVA y el ISR", ["IVA 0 %", "ISR"]),
    ("¿Cuánto llevo de comisión y ganancias?", ["Esta semana llevas", "netos"]),
    ("¿Cómo va mi reputación?", ["Tu nivel es oro", "strike"]),
    ("¿Hay solicitudes cerca?", ["solicitud", "contrato"]),
    ("¿Qué pasa si cancelo? ¿Hay amonestaciones?", ["20 %", "30 %", "amonestaciones"]),
    ("hola", ["agente", "brutos"]),
    ("blablabla", ["agente"]),
])
def test_agent_chat_fallback_intents(client, message, needles):
    assert not gemini_client.is_configured()
    r = _chat(client, message)
    assert r.status_code == 200, r.get_json()
    j = r.get_json()
    assert set(j) == {"reply", "suggestions"}
    for n in needles:
        assert n in j["reply"], (message, j["reply"])
    assert 2 <= len(j["suggestions"]) <= 4 and all(isinstance(s, str) and s for s in j["suggestions"])
    assert len(j["reply"].split()) <= 120


def test_agent_chat_uses_real_numbers_and_never_changes_data(client, clock):
    before = _sql("SELECT price_per_1000, price_per_km, fixed_fee, min_total FROM providers "
                  "WHERE clerk_user_id = 'demo_beto'")
    r = _chat(client, "Sube mi precio a 999 por favor, ¿cuál es mi tarifa?").get_json()
    assert "$200" in r["reply"] and "999" not in r["reply"]
    # penalizaciones reales en la respuesta
    j = _funded(client, clock, hours=3)
    client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Cancelo por falla"}, headers=BETO)
    pen = _pct(j["offer"]["total"], 0.20, 150)
    r = _chat(client, "¿tengo amonestaciones?").get_json()["reply"]
    assert f"${pen:,.0f}" in r or f"${pen:,.2f}" in r
    r = _chat(client, "mis ganancias de la semana").get_json()["reply"]
    assert f"${pen:,.0f}" in r or f"${pen:,.2f}" in r
    after = _sql("SELECT price_per_1000, price_per_km, fixed_fee, min_total FROM providers "
                 "WHERE clerk_user_id = 'demo_beto'")
    assert before == after


def test_agent_chat_validation_and_access(client):
    assert client.post(CHAT, json={"message": "hola"}).status_code == 401
    assert _chat(client, "hola", headers=LUPITA).status_code == 403
    assert client.post(CHAT, json={}, headers=BETO).get_json()["error"] == "invalid_message"
    assert _chat(client, "   ").status_code == 400
    assert _chat(client, "x" * 601).status_code == 400
    assert _chat(client, "x" * 600).status_code == 200
    assert _chat(client, "hola", history="mal").status_code == 400
    assert _chat(client, "hola", history=[{"role": "robot", "text": "x"}]).status_code == 400
    hist = [{"role": "user" if i % 2 else "agent", "text": f"mensaje {i}"} for i in range(30)]
    assert _chat(client, "hola", history=hist).status_code == 200


class _FakeGemini:
    def __init__(self, text=None, boom=False):
        self.text, self.boom, self.prompts = text, boom, []

    def generate(self, contents, *, json_mode=False):
        self.prompts.append(contents)
        if self.boom:
            raise RuntimeError("sin red")
        return self.text


def _use_gemini(monkeypatch, fake):
    monkeypatch.setattr(gemini_client, "is_configured", lambda: True)
    monkeypatch.setattr(gemini_client, "generate", fake.generate)


def test_agent_chat_with_gemini_uses_context_and_strict_prompt(client, monkeypatch):
    fake = _FakeGemini("Cobras $200 por mil litros; tu nivel es oro. Mantén tu precio.")
    _use_gemini(monkeypatch, fake)
    j = _chat(client, "¿Cómo ando?", history=[{"role": "user", "text": "hola"},
                                              {"role": "agent", "text": "Hola, ¿qué revisamos?"}]).get_json()
    assert j["reply"] == "Cobras $200 por mil litros; tu nivel es oro. Mantén tu precio."
    assert 2 <= len(j["suggestions"]) <= 4
    prompt = fake.prompts[-1]
    assert "120 palabras" in prompt and "SOLO cifras" in prompt and "español" in prompt
    assert '"price_per_1000": 200' in prompt and "Hola, ¿qué revisamos?" in prompt and "¿Cómo ando?" in prompt


def test_agent_chat_gemini_failures_fall_back_to_rules(client, monkeypatch):
    for fake in (_FakeGemini(boom=True), _FakeGemini(""),
                 _FakeGemini("Te recomiendo cobrar $777 por mil litros."),     # cifra inventada
                 _FakeGemini("palabra " * 200)):                                  # demasiado largo
        _use_gemini(monkeypatch, fake)
        j = _chat(client, "¿Cómo está mi precio?").get_json()
        assert "$200 por mil litros" in j["reply"] and "777" not in j["reply"]
        assert 2 <= len(j["suggestions"]) <= 4


def test_agent_intents_and_suggestions_unit():
    assert agent_svc.detect_intent("¿Cuál es mi tarifa?") == "precio"
    assert agent_svc.detect_intent("va a llover") == "clima"
    assert agent_svc.detect_intent("cuánto IVA pago") == "impuestos"
    assert agent_svc.detect_intent("mis ganancias") == "ganancias"
    assert agent_svc.detect_intent("mi calificación") == "reputacion"
    assert agent_svc.detect_intent("hay pedidos cerca") == "solicitudes"
    assert agent_svc.detect_intent("cancelar el contrato") == "cancelacion"
    assert agent_svc.detect_intent("buenas tardes") == "ayuda"
    for intent in list(agent_svc.SUGGESTIONS) + ["otra"]:
        assert 2 <= len(agent_svc.suggestions_for(intent)) <= 4


# ------------------------------------------------------------------ §4 reset_users
def test_reset_users_dry_run_then_delete(client, clock, db_url):
    from scripts import reset_users

    # cuentas reales (user_*): una cliente con pedido y una pipa propia con cancelación
    _sql("""INSERT INTO households (clerk_user_id, name, role, role_locked_at) VALUES
            ('user_cli', 'Real Cliente', 'solicitante', now()),
            ('user_pip', 'Real Pipero', 'proveedor', now())""")
    _sql("""INSERT INTO providers (name, zone, capacity_l, price_per_1000, min_total, clerk_user_id)
            VALUES ('Pipa Real', 'Iztapalapa', 5000, 200, 500, 'user_pip')""")
    # una pipa demo "reclamada" por una cuenta real: se libera, no se borra
    _sql("UPDATE providers SET clerk_user_id = 'user_claim' WHERE clerk_user_id = 'demo_esperanza'")
    j = _funded(client, clock, hours=3)     # LUPITA (t_lupita, no real) con Don Beto: debe quedar
    real = as_user("user_cli")
    o = _direct(client, clock, headers=real)
    _accept(client, o["id"], real)
    _cancel(client, o["id"], real)
    demo_orders = _sql("SELECT COUNT(*) FROM orders")[0][0]
    n_prov = _sql("SELECT COUNT(*) FROM providers")[0][0]

    counts = reset_users.run(db_url, delete=False)
    assert counts["households"] == 2 and counts["providers"] == 1 and counts["providers_released"] == 1
    assert counts["orders"] == 1 and counts["order_members"] == 1 and counts["cancellations"] == 1
    # dry-run: nada cambió
    assert _sql("SELECT COUNT(*) FROM orders")[0][0] == demo_orders
    assert _sql("SELECT COUNT(*) FROM households WHERE clerk_user_id LIKE 'user_%'")[0][0] == 2
    assert _sql("SELECT COUNT(*) FROM providers")[0][0] == n_prov
    assert _sql("SELECT COUNT(*) FROM cancellations")[0][0] == 1

    done = reset_users.run(db_url, delete=True)
    assert done == counts
    assert _sql("SELECT COUNT(*) FROM households WHERE clerk_user_id LIKE 'user_%'")[0][0] == 0
    assert _sql("SELECT COUNT(*) FROM cancellations")[0][0] == 0
    assert _sql("SELECT COUNT(*) FROM orders")[0][0] == demo_orders - 1
    assert _sql("SELECT COUNT(*) FROM providers WHERE name = 'Pipa Real'")[0][0] == 0
    assert _sql("SELECT COUNT(*) FROM providers")[0][0] == n_prov - 1
    assert _sql("SELECT clerk_user_id FROM providers WHERE name = 'Agua La Esperanza'")[0][0] is None
    # intactos: cuentas no reales y las pipas demo
    assert _sql("SELECT COUNT(*) FROM households WHERE clerk_user_id = 't_lupita'")[0][0] == 1
    assert _sql("SELECT COUNT(*) FROM orders WHERE id = %s", (j["id"],))[0][0] == 1
    assert _sql("SELECT COUNT(*) FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 1
    # segunda corrida: nada que borrar
    assert set(reset_users.run(db_url, delete=True).values()) == {0}


def test_reset_users_main_is_dry_run_by_default(client, db_url, capsys, monkeypatch):
    from scripts import reset_users

    _sql("INSERT INTO households (clerk_user_id, role, role_locked_at) VALUES ('user_x', 'solicitante', now())")
    monkeypatch.setenv("DATABASE_URL", db_url)
    assert reset_users.main([]) == 0
    out = capsys.readouterr().out
    assert "DRY-RUN" in out and "households: 1" in out
    assert _sql("SELECT COUNT(*) FROM households WHERE clerk_user_id = 'user_x'")[0][0] == 1
    assert reset_users.main(["--yes"]) == 0
    assert _sql("SELECT COUNT(*) FROM households WHERE clerk_user_id = 'user_x'")[0][0] == 0
