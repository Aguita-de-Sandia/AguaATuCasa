"""Política de amonestaciones sin cuenta concentradora (API_V3.md §2.1).

A) contrato firmado y pedido sin pago completo: $0, sin strike y sin contar para el bloqueo (cualquier lado).
B) pedido pagado completo: cliente -> la amonestación sale del reembolso; pipa -> reembolso total y
   la amonestación va a su corte semanal.
"""

import pytest

from test_flow import _setup_roles
from test_v3 import (ARIANA, BETO, LUPITA, DAY, _beto_id, _cancel, _funded, _pct, _signed, _sql, clock)  # noqa: F401


def _group_signed(client, liters_b=1500):
    """Lupita (2500 L) y Ariana (`liters_b`) con contrato firmado y aún sin pagos."""
    _setup_roles(client)
    r = client.post("/api/orders", json={"text": "Necesito 2500 litros hoy en Iztapalapa, máximo 1000 pesos entre las dos"},
                    headers=LUPITA)
    assert r.status_code == 201, r.get_json()
    oid, code = r.get_json()["order_id"], r.get_json()["invite_code"]
    assert client.post("/api/orders/join", json={"invite_code": code, "liters": liters_b},
                       headers=ARIANA).status_code == 200
    o = client.post(f"/api/orders/{oid}/negotiate", headers=LUPITA).get_json()
    v = o["version"]
    # la pipa que elige la negociación depende de los litros: se fija a Don Beto para poder operar como él
    _sql("UPDATE orders SET provider_id = (SELECT id FROM providers WHERE clerk_user_id = 'demo_beto') "
         "WHERE id = %s", (oid,))
    for h in (LUPITA, ARIANA):
        assert client.post(f"/api/orders/{oid}/accept", json={"version": v, "accept_contract": True},
                           headers=h).status_code == 200
    assert client.post(f"/api/provider/orders/{oid}/accept", json={"version": v, "accept_contract": True},
                       headers=BETO).status_code == 200
    o = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert o["status"] == "accepted" and o["contract_signed"]
    return o


def _pay(client, oid, headers, key):
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": key}, headers=headers)
    assert r.status_code == 200, r.get_json()


# ------------------------------------------------------------ A) firmado, sin pago completo
def test_a_client_cancel_unpaid_is_free_and_never_counts_or_blocks(client, clock):
    for _ in range(3):
        o = _signed(client, clock)
        q = client.get(f"/api/orders/{o['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
        assert q["penalty"] == 0 and q["collected_via"] == "none" and q["kept_by"] is None
        assert q["counts_toward_block"] is False and q["cancel_count"] == 0
        assert "Sin costo y sin sanción" in q["explanation"]
        c = _cancel(client, o["id"])["cancellation"]
        assert c["penalty"] == 0 and c["penalty_status"] == "condonada" and c["counts_toward_block"] is False
    me = client.get("/api/me", headers=LUPITA).get_json()["penalties"]
    assert me["pending_count"] == 0 and me["blocked_until"] is None
    assert _sql("SELECT bool_or(after_payment) FROM cancellations")[0][0] is False
    r = client.post("/api/orders/direct", json={"provider_id": _beto_id(client), "liters": 1000,
                                                "lat": 19.35, "lng": -99.08}, headers=LUPITA)
    assert r.status_code == 201


def test_a_client_two_paid_cancellations_block(client, clock):
    for _ in range(2):
        j = _funded(client, clock, hours=3)
        q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
        assert q["counts_toward_block"] is True
        c = _cancel(client, j["id"])["cancellation"]
        assert c["counts_toward_block"] is True and c["penalty_status"] == "aplicada"
        clock.t += 60
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["blocked_until"]
    r = client.post("/api/orders/direct", json={"provider_id": 1, "liters": 1000, "lat": 19.35, "lng": -99.08},
                    headers=LUPITA)
    assert r.status_code == 403 and r.get_json()["error"]["code"] == "client_blocked"


def test_a_client_cancel_partially_paid_refunds_everything(client, clock):
    o = _group_signed(client)
    _pay(client, o["id"], LUPITA, "a1")           # solo paga Lupita: el pedido no está fondeado
    assert client.get(f"/api/orders/{o['id']}", headers=LUPITA).get_json()["status"] == "accepted"
    paid = next(m for m in client.get(f"/api/orders/{o['id']}", headers=LUPITA).get_json()["members"]
                if m["household_id"] == o["members"][0]["household_id"])["share"]
    out = _cancel(client, o["id"])
    c = out["cancellation"]
    assert c["penalty"] == 0 and c["refund_total"] == pytest.approx(paid) and c["collected_via"] == "none"
    due = [m["refund_due"] for m in out["order"]["members"] if m["refund_due"]]
    assert due == [pytest.approx(paid)]
    assert _sql("SELECT penalty_status FROM cancellations")[0][0] == "condonada"


def test_a_provider_cancel_unpaid_zero_money_no_strike_full_refund(client, clock):
    o = _group_signed(client)
    _pay(client, o["id"], ARIANA, "a2")
    q = client.get(f"/api/orders/{o['id']}/contract", headers=BETO).get_json()["cancel_quote"]["provider"]
    assert q["penalty"] == 0 and q["strike"] is False and q["collected_via"] == "none"
    assert "Sin costo y sin sanción" in q["explanation"]
    r = client.post(f"/api/provider/orders/{o['id']}/cancel", json={"reason": "No puedo salir hoy"}, headers=BETO)
    assert r.status_code == 200, r.get_json()
    c = r.get_json()["cancellation"]
    assert c["penalty"] == 0 and c["penalty_status"] == "condonada" and c["refund_total"] > 0
    assert sum(m["refund_due"] or 0 for m in r.get_json()["order"]["members"]) == pytest.approx(c["refund_total"])
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 0
    assert client.get("/api/provider/reputation", headers=BETO).get_json()["penalized"] is False
    # sin amonestación pendiente ni en el corte
    assert client.get("/api/me", headers=BETO).get_json()["penalties"]["pending_count"] == 0
    assert client.get("/api/provider/earnings?period=week", headers=BETO).get_json()["penalties"] == 0


# ------------------------------------------------------------ B) pagado completo
def test_b_client_cancel_funded_deducts_and_is_settled_immediately(client, clock):
    j = _funded(client, clock, hours=3)
    total = j["offer"]["total"]
    pen = _pct(total, 0.10, 50)
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["penalty"] == pen and q["refund"] == pytest.approx(total - pen)
    assert q["kept_by"] == "provider" and q["collected_via"] == "refund_deduction"
    assert "Te devolvemos" in q["explanation"] and "la pipa se queda" in q["explanation"]
    out = _cancel(client, j["id"])
    c = out["cancellation"]
    assert c["penalty"] == pen and c["penalty_status"] == "aplicada" and c["collected_via"] == "refund_deduction"
    assert c["refund_total"] == pytest.approx(total - pen)
    assert client.get("/api/me", headers=LUPITA).get_json()["penalties"]["pending_total"] == 0
    # la pipa no suma amonestación en su corte (se la quedó del reembolso)
    assert client.get("/api/provider/earnings?period=week", headers=BETO).get_json()["penalties"] == 0
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 0


def test_b_multi_member_deduction_is_proportional(client, clock):
    o = _group_signed(client, liters_b=1500)
    _pay(client, o["id"], LUPITA, "b1")
    _pay(client, o["id"], ARIANA, "b2")
    cur = client.get(f"/api/orders/{o['id']}", headers=LUPITA).get_json()
    assert cur["status"] == "funded"
    total = cur["offer"]["total"]
    shares = {m["id"]: m["share"] for m in cur["members"]}
    assert len(set(shares.values())) == 2          # reparto desigual
    out = _cancel(client, o["id"])
    c = out["cancellation"]
    pen = c["penalty"]
    assert pen > 0 and c["penalty_status"] == "aplicada"
    assert c["refund_total"] == pytest.approx(total - pen)
    for m in out["order"]["members"]:
        assert m["refund_due"] == pytest.approx(shares[m["id"]] * (1 - pen / total), abs=0.02)
    assert sum(m["refund_due"] for m in out["order"]["members"]) == pytest.approx(total - pen, abs=0.011)


def test_b_provider_cancel_funded_full_refund_penalty_in_weekly_settlement(client, clock):
    j = _funded(client, clock, hours=3)
    total = j["offer"]["total"]
    q = client.get(f"/api/orders/{j['id']}/contract", headers=BETO).get_json()["cancel_quote"]["provider"]
    assert q["collected_via"] == "weekly_settlement" and q["kept_by"] == "platform"
    assert "Amonestaciones" in q["explanation"]
    r = client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Se descompuso la pipa"}, headers=BETO)
    out = r.get_json()
    c = out["cancellation"]
    pen = _pct(total, 0.20, 150)
    assert c["penalty"] == pen and c["penalty_status"] == "pendiente" and c["collected_via"] == "weekly_settlement"
    assert out["order"]["members"][0]["refund_due"] == pytest.approx(total)      # 100 % a los hogares
    assert _sql("SELECT strikes FROM providers WHERE clerk_user_id = 'demo_beto'")[0][0] == 1
    e = client.get("/api/provider/earnings?period=week", headers=BETO).get_json()
    assert e["penalties"] == pen
    assert e["net_estimate"] == pytest.approx(
        e["subtotal"] - e["commission"] - e["commission_iva"] - e["isr_estimate"] - pen, abs=0.02)


def test_b_provider_penalty_goes_into_a_settlement_and_overdue_is_exposed(client, clock):
    j = _funded(client, clock, hours=3)
    client.post(f"/api/provider/orders/{j['id']}/cancel", json={"reason": "Se descompuso la pipa"}, headers=BETO)
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["pending_count"] == 1 and me["overdue_count"] == 0 and me["suspended"] is False
    clock.t += 8 * DAY       # la semana cerró: la amonestación quedó en la liquidación
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["pending_count"] == 1 and me["pending_total"] > 0 and me["overdue_count"] == 0
    assert me["next_due_at"] and me["suspended"] is False
    clock.t += 8 * DAY       # vencida sin pagar
    me = client.get("/api/me", headers=BETO).get_json()["penalties"]
    assert me["overdue_count"] == 1 and me["overdue_total"] == me["pending_total"] > 0
    assert me["suspended"] is True


def test_late_cancel_by_client_is_still_free_and_does_not_count(client, clock):
    j = _funded(client, clock, hours=2)
    clock.t += 2 * 3600 + 61 * 60
    out = _cancel(client, j["id"])
    assert out["cancellation"]["phase"] == "retraso" and out["cancellation"]["penalty"] == 0
    assert out["cancellation"]["counts_toward_block"] is False
    assert out["cancellation"]["refund_total"] == pytest.approx(j["offer"]["total"])
