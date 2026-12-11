"""Búsqueda de direcciones (Photon): formato, filtro MX, caché, límite y auth. Nunca toca la red."""

import pytest

from clients import photon_client
from conftest import as_user
from services import geocode_search_service as svc


def feat(country="MX", lon=-99.0583, lat=19.3467, **props):
    base = {"countrycode": country, "street": "Calle Cedro", "housenumber": "12", "district": "San Miguel",
            "county": "Iztapalapa", "state": "Ciudad de México", "postcode": "09360"}
    base.update(props)
    return {"geometry": {"coordinates": [lon, lat]}, "properties": base}


@pytest.fixture(autouse=True)
def _fresh():
    svc.reset_cache()
    photon_client.reset_limiter()
    yield
    svc.reset_cache()
    photon_client.reset_limiter()


@pytest.fixture
def calls(monkeypatch):
    log = []

    def fake(q, lat, lng):
        log.append((q, lat, lng))
        return [feat(), feat(country="US", street="Main St"), feat(),
                feat(street="Av. Tláhuac", housenumber="", district="", state="")]

    monkeypatch.setattr(svc, "fetcher", fake)
    return log


def test_format_feature():
    out = svc.format_feature(feat())
    assert out == {
        "label": "Calle Cedro 12, Col. San Miguel, Iztapalapa, Ciudad de México", "street": "Calle Cedro",
        "number": "12", "neighborhood": "San Miguel", "borough": "Iztapalapa", "state": "Ciudad de México",
        "postcode": "09360", "lat": 19.3467, "lng": -99.0583,
    }
    assert svc.format_feature(feat(country="US")) is None
    assert svc.format_feature({"properties": {"countrycode": "MX"}}) is None
    # calle sin número ni colonia: sin comas sobrantes
    assert svc.format_feature(feat(street="Av. Tláhuac", housenumber="", district="", state=""))["label"] == \
        "Av. Tláhuac, Iztapalapa"


def test_search_endpoint_filters_dedups_and_caches(client, calls):
    url = "/api/geocode/search?q=Cedro%2012&lat=19.31&lng=-99.02"
    r = client.get(url, headers=as_user("t_lupita"))
    assert r.status_code == 200, r.get_json()
    body = r.get_json()
    assert [b["label"] for b in body] == [
        "Calle Cedro 12, Col. San Miguel, Iztapalapa, Ciudad de México", "Av. Tláhuac, Iztapalapa"]
    # mismo texto y sesgo redondeado: sale de caché
    client.get("/api/geocode/search?q=cedro%2012&lat=19.34&lng=-98.98", headers=as_user("t_lupita"))
    assert len(calls) == 1
    # otro sesgo (>0.1°): consulta de nuevo
    client.get("/api/geocode/search?q=Cedro%2012&lat=20.5&lng=-103.3", headers=as_user("t_lupita"))
    assert len(calls) == 2


def test_short_query_and_bad_coords(client, calls):
    assert client.get("/api/geocode/search?q=ab", headers=as_user("t_lupita")).get_json() == []
    assert client.get("/api/geocode/search?q=", headers=as_user("t_lupita")).get_json() == []
    assert calls == []
    assert client.get("/api/geocode/search?q=cedro&lat=abc&lng=1", headers=as_user("t_lupita")).status_code == 400


def test_requires_auth(client):
    assert client.get("/api/geocode/search?q=cedro").status_code == 401


def test_failure_not_cached(client, monkeypatch):
    seq = iter([None, [feat()]])
    monkeypatch.setattr(svc, "fetcher", lambda q, lat, lng: next(seq))
    h = as_user("t_lupita")
    assert client.get("/api/geocode/search?q=cedro", headers=h).get_json() == []
    assert len(client.get("/api/geocode/search?q=cedro", headers=h).get_json()) == 1


def test_client_rate_limit_and_params(monkeypatch):
    seen = []

    class Resp:
        def raise_for_status(self): pass
        def json(self): return {"features": [feat()]}

    def fake_get(url, params, headers, timeout):
        seen.append((url, params, headers, timeout))
        return Resp()

    monkeypatch.setattr(photon_client.requests, "get", fake_get)
    outs = [photon_client.search("cedro", 19.3, -99.0) for _ in range(7)]
    assert [o is not None for o in outs] == [True] * 5 + [False] * 2
    url, params, headers, timeout = seen[0]
    assert url == photon_client.URL and headers == {"User-Agent": "AguaEnTuCasa/1.0"} and timeout == 4
    assert params["bbox"] == "-118.6,14.3,-86.5,32.8" and params["limit"] == 6
    assert params["lat"] == "19.3000" and params["lon"] == "-99.0000"


def test_client_never_raises(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("sin red")

    monkeypatch.setattr(photon_client.requests, "get", boom)
    assert photon_client.search("cedro") is None
