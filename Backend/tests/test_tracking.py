"""Seguimiento del cliente (pasos, origen, distancia) y punto de entrega confirmado."""

from datetime import datetime

import pytest

from conftest import as_user
from services import fleet_logic as fleet
from services import tracking_service
from test_pipas import BETO, IZTA, LUPITA, T0, _direct, _fund  # noqa: F401
from test_pipas import clock  # noqa: F401


def test_steps_pure():
    s = tracking_service.steps("accepted", "esperando_fondeo")
    assert [x["state"] for x in s] == ["current", "todo", "todo", "todo"]
    s = tracking_service.steps("funded", "en_camino")
    assert [x["state"] for x in s] == ["done", "current", "todo", "todo"]
    s = tracking_service.steps("funded", "llego")
    assert [x["state"] for x in s] == ["done", "done", "current", "todo"]
    s = tracking_service.steps("delivered", "entregada")
    assert all(x["done"] for x in s)
    assert tracking_service.trip_metrics(None, (1, 2), 0.5) == {"distance_km": None, "remaining_km": None}


def test_tracking_has_steps_origin_and_distance(client, clock):
    oid = _direct(client, clock).get_json()["id"]
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["origin"] is None and trk["distance_km"] is None
    assert trk["steps"][0]["state"] == "current"

    _fund(client, oid)
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["origin"]["lat"] == pytest.approx(trk["route"][0][0])
    assert trk["distance_km"] > 0 and trk["remaining_km"] == pytest.approx(trk["distance_km"], abs=0.01)
    assert [x["state"] for x in trk["steps"]] == ["done", "current", "todo", "todo"]
    assert trk["contract_signed"] is True

    clock.t += 90
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["remaining_km"] == pytest.approx(trk["distance_km"] / 2, abs=0.02)

    clock.t += 200
    trk = client.get(f"/api/orders/{oid}/tracking", headers=LUPITA).get_json()
    assert trk["phase"] == "llego"
    assert [x["state"] for x in trk["steps"]] == ["done", "done", "current", "todo"]


def test_tracking_requires_membership(client, clock):
    oid = _direct(client, clock).get_json()["id"]
    r = client.get(f"/api/orders/{oid}/tracking", headers=as_user("t_ariana"))
    assert r.status_code == 403


def test_agent_order_keeps_confirmed_location_and_invite_shows_it(client, clock):
    r = client.post("/api/orders", headers=LUPITA, json={
        "text": "Necesito 2,500 litros hoy en Iztapalapa", "lat": IZTA[0], "lng": IZTA[1],
        "address": "  Calle Cedro 12 · portón verde  ",
    })
    assert r.status_code == 201, r.get_json()
    o = r.get_json()["order"]
    assert (o["lat"], o["lng"]) == IZTA and o["address"] == "Calle Cedro 12 · portón verde"
    prev = client.get(f"/api/orders/invite/{o['invite_code']}", headers=as_user("t_ariana")).get_json()
    assert prev["lat"] == IZTA[0] and prev["address"].startswith("Calle Cedro")


def test_agent_order_without_location_still_works_and_bad_coords_fail(client):
    ok = client.post("/api/orders", headers=LUPITA, json={"text": "Necesito 2,500 litros en Iztapalapa"})
    assert ok.status_code == 201 and ok.get_json()["order"]["lat"] is None
    bad = client.post("/api/orders", headers=LUPITA, json={"text": "Necesito 2,500 litros", "lat": 19.3})
    assert bad.status_code == 400
    bad = client.post("/api/orders", headers=LUPITA, json={"text": "Necesito 2,500 litros", "lat": 999, "lng": 1})
    assert bad.status_code == 400
