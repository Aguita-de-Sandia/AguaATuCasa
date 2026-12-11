"""Geocodificación inversa: formato de la dirección, caché, 404 y auth. Nunca toca la red."""

import pytest

from clients import geocode_client
from conftest import as_user
from services import geocode_service

RAW = {
    "display_name": "ignorado",
    "address": {
        "house_number": "12", "road": "Calle Cedro", "neighbourhood": "San Miguel",
        "suburb": "Otra", "city_district": "Iztapalapa", "city": "Ciudad de México",
        "postcode": "09360", "state": "Ciudad de México", "country": "México",
    },
}
URL = "/api/geocode/reverse?lat=19.3467&lng=-99.0583"


@pytest.fixture(autouse=True)
def _fresh_cache():
    geocode_service.reset_cache()
    yield
    geocode_service.reset_cache()


@pytest.fixture
def calls(monkeypatch):
    log = []

    def fake(lat, lng):
        log.append((lat, lng))
        return RAW

    monkeypatch.setattr(geocode_service, "fetcher", fake)
    return log


def test_format_address_pure():
    out = geocode_service.format_address(RAW)
    assert out == {
        "address": "Calle Cedro 12, Col. San Miguel, Iztapalapa", "street": "Calle Cedro",
        "number": "12", "neighborhood": "San Miguel", "borough": "Iztapalapa", "postcode": "09360",
    }
    # sin número ni alcaldía: no deja comas sobrantes
    out = geocode_service.format_address({"address": {"road": "Av. Tláhuac", "suburb": "Del Mar"}})
    assert out["address"] == "Av. Tláhuac, Col. Del Mar" and out["number"] == ""
    assert geocode_service.format_address({"address": {"state": "CDMX"}}) is None
    assert geocode_service.format_address(None) is None


def test_reverse_endpoint_returns_address(client, calls):
    r = client.get(URL, headers=as_user("t_lupita"))
    assert r.status_code == 200, r.get_json()
    body = r.get_json()
    assert body["address"] == "Calle Cedro 12, Col. San Miguel, Iztapalapa"
    assert body["street"] == "Calle Cedro" and body["borough"] == "Iztapalapa"
    assert calls == [(19.3467, -99.0583)]


def test_reverse_caches_by_rounded_coords(client, calls):
    h = as_user("t_lupita")
    client.get("/api/geocode/reverse?lat=19.34671&lng=-99.05832", headers=h)
    client.get("/api/geocode/reverse?lat=19.34674&lng=-99.05828", headers=h)  # mismo ~11 m
    assert len(calls) == 1
    client.get("/api/geocode/reverse?lat=19.3500&lng=-99.0583", headers=h)
    assert len(calls) == 2


def test_cache_expires_after_24h():
    n = []

    def fetch(lat, lng):
        n.append(1)
        return RAW

    geocode_service.reverse(19.3, -99.0, fetch=fetch, now=1000.0)
    geocode_service.reverse(19.3, -99.0, fetch=fetch, now=1000.0 + 3600)
    assert len(n) == 1
    geocode_service.reverse(19.3, -99.0, fetch=fetch, now=1000.0 + 24 * 3600 + 1)
    assert len(n) == 2


def test_not_found_and_failures_are_404_and_not_cached(client, monkeypatch):
    seen = []

    def failing(lat, lng):
        seen.append(1)
        return None

    monkeypatch.setattr(geocode_service, "fetcher", failing)
    h = as_user("t_lupita")
    assert client.get(URL, headers=h).status_code == 404
    assert client.get(URL, headers=h).get_json()["error"] == "not_found"
    assert len(seen) == 2  # el fallo no se cachea

    def boom(lat, lng):
        raise RuntimeError("red caída")

    monkeypatch.setattr(geocode_service, "fetcher", boom)
    assert client.get(URL, headers=h).status_code == 404


def test_validates_coords_and_requires_auth(client, calls):
    h = as_user("t_lupita")
    assert client.get("/api/geocode/reverse?lat=abc&lng=1", headers=h).status_code == 400
    assert client.get("/api/geocode/reverse?lat=95&lng=1", headers=h).status_code == 400
    assert client.get("/api/geocode/reverse", headers=h).status_code == 400
    assert client.get(URL).status_code == 401
    assert calls == []


def test_client_sends_generic_ua_and_survives_errors(monkeypatch):
    import requests

    sent = {}

    class Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return RAW

    def fake_get(url, params=None, headers=None, timeout=None):
        sent.update(url=url, params=params, headers=headers, timeout=timeout)
        return Resp()

    monkeypatch.setattr(requests, "get", fake_get)
    monkeypatch.setattr(geocode_client, "MIN_INTERVAL_S", 0)
    assert geocode_client.reverse(19.3467, -99.0583) == RAW
    assert sent["headers"] == {"User-Agent": "AguaEnTuCasa/1.0"}
    assert sent["timeout"] == 4
    assert sent["params"]["accept-language"] == "es" and sent["params"]["format"] == "jsonv2"

    def broken(*a, **k):
        raise requests.Timeout("lento")

    monkeypatch.setattr(requests, "get", broken)
    assert geocode_client.reverse(19.3, -99.0) is None


def test_client_throttles_to_one_request_per_second(monkeypatch):
    sleeps = []
    clock = {"t": 100.0}
    monkeypatch.setattr(geocode_client.time, "monotonic", lambda: clock["t"])
    monkeypatch.setattr(geocode_client.time, "sleep", lambda s: sleeps.append(s))
    monkeypatch.setattr(geocode_client, "_last_call", 99.7)
    geocode_client._throttle()
    assert sleeps and sleeps[0] == pytest.approx(0.7)
