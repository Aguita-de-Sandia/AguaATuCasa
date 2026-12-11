"""Capacidad de las pipas: se muestra en cotizaciones, las muy chicas salen aparte y los 409 traen números."""

from datetime import datetime, timedelta

import pytest

from conftest import as_user
from services import fleet_logic as fleet

LUPITA = as_user("t_lupita")
IZTA = (19.3562, -99.0881)
T0 = datetime(2026, 12, 8, 12, 0, tzinfo=fleet.MX_TZ).timestamp()  # martes, mediodía CDMX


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


def _q(client, liters, extra="", headers=LUPITA):
    r = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters={liters}{extra}", headers=headers)
    assert r.status_code == 200, r.get_json()
    return r.get_json()


def _beto_id(client):
    return next(t["id"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
                if t["name"] == "Pipas Don Beto")


def test_every_quote_has_capacity(client, clock):
    out = _q(client, 2500)
    assert out["quotes"]
    assert all(isinstance(q["capacity_l"], int) and q["capacity_l"] >= 2500 for q in out["quotes"])
    assert "too_small" not in out


def test_too_small_is_opt_in_and_keeps_quotes(client, clock):
    base = _q(client, 15000)
    full = _q(client, 15000, "&include_too_small=1")
    assert base["quotes"] == full["quotes"]
    assert all(q["capacity_l"] >= 15000 for q in full["quotes"])
    small = full["too_small"]
    assert small and all(s["capacity_l"] < 15000 for s in small)
    assert {s["name"] for s in small} >= {"Pipas Don Beto", "Agua La Esperanza"}
    for s in small:
        assert set(s) == {"provider_id", "name", "capacity_l", "tier", "rating", "rating_count",
                          "eta_min", "quote_for_capacity", "water_type"}
    # El precio por capacidad coincide con cotizar exactamente esos litros.
    beto = next(s for s in small if s["name"] == "Pipas Don Beto")
    exact = _q(client, beto["capacity_l"])["quotes"]
    assert next(q for q in exact if q["provider_id"] == beto["provider_id"])["total"] == beto["quote_for_capacity"]


def test_too_small_empty_when_all_fit(client, clock):
    out = _q(client, 1000, "&include_too_small=true")
    assert out["too_small"] == []


def test_too_small_skips_out_of_hours(client, clock):
    clock.t = datetime(2026, 12, 8, 3, 0, tzinfo=fleet.MX_TZ).timestamp()  # madrugada
    night = _q(client, 15000, "&include_too_small=1")
    assert "Pipas Don Beto" not in {s["name"] for s in night["too_small"]}


def test_too_small_excludes_own_pipa(client, clock):
    h = as_user("fresh_dual")
    client.post("/api/me/role", json={"role": "solicitante", "name": "Dani"}, headers=h)
    client.post("/api/me/role", json={"role": "proveedor", "name": "Dani", "add_side": True,
                                     "provider": {"name": "Pipa Dani", "zone": "Iztapalapa"}}, headers=h)
    cli = {**h, "X-Agua-Side": "cliente"}
    own = client.get("/api/me", headers={**h, "X-Agua-Side": "proveedor"}).get_json()["provider"]["id"]
    # Sin la exclusión, la pipa propia saldría en too_small con litros enormes.
    out = _q(client, 50000, "&include_too_small=1", headers=cli)
    assert own not in [s["provider_id"] for s in out["too_small"]]
    assert own not in [q["provider_id"] for q in out["quotes"]]


def test_direct_capacity_exceeded_has_numbers(client, clock):
    r = client.post("/api/orders/direct", headers=LUPITA, json={
        "provider_id": _beto_id(client), "liters": 15000, "lat": IZTA[0], "lng": IZTA[1],
        "address": "Calle Cedro 12", "max_budget": 9000})
    assert r.status_code == 409
    body = r.get_json()
    assert body["error"]["code"] == "capacity_exceeded"
    assert body["message"] == "Pipas Don Beto carga máximo 10,000 L y pediste 15,000 L."
    assert body["error"]["details"] == {"capacity_l": 10000, "liters": 15000}
