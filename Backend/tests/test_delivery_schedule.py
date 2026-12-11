"""API v8: cuándo se entrega (se elige al pagar), cambio a asap y referencia de retraso."""

from datetime import datetime, timedelta

import pytest

from services import fleet_logic as fleet
from test_v3 import (ARIANA, BETO, LUPITA, _accept, _beto_id, _direct, _funded, _pct, _signed, _sql,  # noqa: F401
                     clock)

H = 3600


def _iso(clock, seconds):
    return datetime.fromtimestamp(clock.t + seconds, fleet.MX_TZ).isoformat()


def _put(client, oid, body, headers=LUPITA):
    return client.put(f"/api/orders/{oid}/schedule", json=body, headers=headers)


def _pay(client, oid, key="k"):
    r = client.post(f"/api/orders/{oid}/pay", json={"idempotency_key": f"{key}-{oid}"}, headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def test_default_is_asap_and_funding_sets_funded_at(client, clock):
    o = _direct(client, clock)
    assert o["delivery_mode"] == "asap" and o["scheduled_at"] is None and o["funded_at"] is None
    _accept(client, o["id"])
    clock.t += 60
    j = _pay(client, o["id"])
    assert j["status"] == "funded" and j["delivery_mode"] == "asap"
    assert datetime.fromisoformat(j["funded_at"]).timestamp() == pytest.approx(clock.t)
    assert _sql("SELECT dispatched_at IS NOT NULL FROM orders WHERE id = %s", (o["id"],))[0][0] is True


def test_schedule_while_pending_funding_then_pay(client, clock):
    j = _signed(client, clock)
    r = _put(client, j["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, 3 * H)})
    assert r.status_code == 200, r.get_json()
    o = r.get_json()
    assert o["delivery_mode"] == "scheduled" and o["status"] == "accepted"
    assert datetime.fromisoformat(o["scheduled_at"]).timestamp() == pytest.approx(clock.t + 3 * H)
    f = _pay(client, j["id"])
    assert f["status"] == "funded" and f["delivery_mode"] == "scheduled" and f["scheduled_at"]
    # cita lejana: la pipa no sale todavía
    assert _sql("SELECT dispatched_at FROM orders WHERE id = %s", (j["id"],))[0][0] is None
    # volver a lo antes posible estando pagado y sin salir: despacha ya
    o = _put(client, j["id"], {"mode": "asap"}).get_json()
    assert o["delivery_mode"] == "asap" and o["scheduled_at"] is None
    assert _sql("SELECT dispatched_at IS NOT NULL FROM orders WHERE id = %s", (j["id"],))[0][0] is True
    # ya salió: no se puede cambiar
    r = _put(client, j["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, 3 * H)})
    assert r.status_code == 409 and r.get_json()["error"] == "already_dispatched"


def test_schedule_validation_and_permissions(client, clock):
    d = _direct(client, clock)
    ok = {"mode": "scheduled", "scheduled_at": _iso(clock, 2 * H)}
    # aún ofrecido: no se puede
    r = _put(client, d["id"], ok)
    assert r.status_code == 409 and r.get_json()["error"] == "order_not_schedulable"
    _accept(client, d["id"])
    assert _put(client, d["id"], ok).status_code == 200
    assert _put(client, d["id"], ok, ARIANA).status_code == 403
    assert _put(client, d["id"], ok, ARIANA).get_json()["error"] == "not_organizer"
    for body in ({"mode": "scheduled", "scheduled_at": _iso(clock, 59 * 60)},       # < 1 h
                 {"mode": "scheduled", "scheduled_at": _iso(clock, 7 * 24 * H + 60)},  # > 7 días
                 {"mode": "scheduled", "scheduled_at": _iso(clock, -H)},
                 {"mode": "scheduled"}, {"mode": "scheduled", "scheduled_at": "mañana"}):
        r = _put(client, d["id"], body)
        assert r.status_code == 400 and r.get_json()["error"] == "invalid_scheduled_at", body
    assert _put(client, d["id"], {"mode": "luego"}).get_json()["error"] == "invalid_mode"
    assert _put(client, d["id"], {}).status_code == 400
    # límites incluidos
    assert _put(client, d["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, H)}).status_code == 200
    assert _put(client, d["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, 7 * 24 * H)}).status_code == 200
    # cancelada: no
    client.post(f"/api/orders/{d['id']}/cancel", json={}, headers=LUPITA)
    assert _put(client, d["id"], {"mode": "asap"}).status_code == 409


def test_scheduled_switches_to_asap_when_funded_late(client, clock):
    j = _signed(client, clock)
    _put(client, j["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, H)})
    clock.t += 45 * 60                 # faltan 15 min (< 30) cuando termina de pagarse
    f = _pay(client, j["id"])
    assert f["status"] == "funded" and f["delivery_mode"] == "asap" and f["scheduled_at"] is None
    assert _sql("SELECT dispatched_at IS NOT NULL FROM orders WHERE id = %s", (j["id"],))[0][0] is True


def test_scheduled_kept_when_funded_with_margin(client, clock):
    j = _signed(client, clock)
    _put(client, j["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, 2 * H)})
    clock.t += 60 * 60                 # faltan 60 min (>= 30): se conserva
    f = _pay(client, j["id"])
    assert f["delivery_mode"] == "scheduled" and f["scheduled_at"]


def test_lateness_reference_is_schedule_when_scheduled(client, clock):
    j = _signed(client, clock)
    total = j["offer"]["total"]
    _put(client, j["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, 3 * H)})
    t_sched = clock.t + 3 * H
    _pay(client, j["id"])
    # 61 min después de pagar NO es retraso (la referencia es la cita, no el pago)
    clock.t += 61 * 60
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["late"] is False and q["penalty"] == _pct(total, 0.10, 50)
    clock.t = t_sched + 59 * 60
    assert client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]["late"] is False
    clock.t = t_sched + 61 * 60
    q = client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]
    assert q["late"] is True and q["penalty"] == 0


def test_lateness_reference_is_funded_at_when_asap(client, clock):
    j = _signed(client, clock)
    clock.t += 30 * 60
    _pay(client, j["id"])
    # pagado sin que la pipa haya salido (caso excepcional): cuenta 60 min desde funded_at
    _sql("UPDATE orders SET dispatched_at = NULL, dispatched_from = NULL WHERE id = %s", (j["id"],))
    clock.t += 59 * 60
    assert client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]["late"] is False
    clock.t += 2 * 60
    assert client.get(f"/api/orders/{j['id']}/contract", headers=LUPITA).get_json()["cancel_quote"]["client"]["late"] is True


def test_legacy_scheduled_at_on_creation_still_works(client, clock):
    o = _direct(client, clock, hours=3)
    assert o["delivery_mode"] == "scheduled"
    assert datetime.fromisoformat(o["scheduled_at"]).timestamp() == pytest.approx(clock.t + 3 * H)
    r = client.post("/api/orders/direct", json={"provider_id": _beto_id(client), "liters": 1000, "lat": 19.35,
                                                "lng": -99.08, "scheduled_at": _iso(clock, -H)}, headers=LUPITA)
    assert r.status_code == 400 and r.get_json()["error"] == "invalid_scheduled_at"
    b = client.post("/api/orders/bid", json={"liters": 1000, "lat": 19.35, "lng": -99.08, "offer_total": 1500,
                                             "scheduled_at": _iso(clock, 2 * H)}, headers=LUPITA)
    assert b.status_code == 201 and b.get_json()["delivery_mode"] == "scheduled"


def test_provider_views_show_schedule_and_deadline(client, clock):
    j = _signed(client, clock)
    _put(client, j["id"], {"mode": "scheduled", "scheduled_at": _iso(clock, 4 * H)})
    lst = client.get("/api/provider/orders", headers=BETO).get_json()
    o = next(x for x in lst if x["id"] == j["id"])
    assert o["delivery_mode"] == "scheduled" and o["scheduled_at"] and o["funding_deadline"]
    assert o["seconds_to_deadline"] == 2 * H and o["contract_status"] == "firmado_pendiente_pago"
    d = client.get(f"/api/provider/orders/{j['id']}", headers=BETO).get_json()
    assert d["delivery_mode"] == "scheduled" and d["funding_hours"] == 2
    # solicitudes abiertas
    b = client.post("/api/orders/bid", json={"liters": 1000, "lat": 19.35, "lng": -99.08, "offer_total": 1500,
                                             "funding_hours": 6}, headers=ARIANA).get_json()
    reqs = client.get("/api/provider/requests", headers=BETO).get_json()["requests"]
    item = next(i for i in reqs if i["id"] == b["id"])
    assert item["delivery_mode"] == "asap" and item["scheduled_at"] is None
    assert item["funding_hours"] == 6 and item["funding_deadline"] is None
