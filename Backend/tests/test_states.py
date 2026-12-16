"""Pipas y clientes demo de otras ciudades (Monterrey, Guadalajara...), catálogo de zonas fuera de la
CDMX, cotizaciones por distancia, geocodificación y scripts/add_state_demos.py."""

import importlib.util
import os
import pathlib
from datetime import datetime

import psycopg
import pytest
from psycopg.rows import dict_row

from conftest import as_user
from services import fleet_logic as fleet
from services import geocode_search_service, geocode_service
from test_v2 import Clock, IZTA, LUPITA  # noqa: F401

ROOT = pathlib.Path(__file__).resolve().parents[1]


def _load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


state_demos = _load("state_demos")
add_state_demos = _load("add_state_demos")

MTY = (25.6866, -100.3161)
GDL = (20.6597, -103.3496)
T0 = datetime(2026, 12, 8, 12, 0, tzinfo=fleet.MX_TZ).timestamp()     # martes, mediodía
T_SUN = datetime(2026, 12, 13, 12, 0, tzinfo=fleet.MX_TZ).timestamp()  # domingo, mediodía


def _conn():
    return psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=True)


@pytest.fixture()
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(fleet, "now", c)
    return c


@pytest.fixture()
def states(client):
    """Base de pruebas + database/seed_states.sql (el conftest solo aplica el seed de la CDMX)."""
    with _conn() as c:
        c.execute((ROOT / "database" / "seed_states.sql").read_text(encoding="utf-8"))
    return client


def _ids(prefix):
    return {p["name"] for p in state_demos.PROVIDERS if p["clerk_user_id"].startswith(prefix)}


def _quotes(client, loc, liters=2500, **q):
    extra = "".join(f"&{k}={v}" for k, v in q.items())
    r = client.get(f"/api/quotes?lat={loc[0]}&lng={loc[1]}&liters={liters}{extra}", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    return r.get_json()["quotes"]


# ------------------------------------------------------------------ datos
def test_seed_sql_matches_the_data_module():
    assert (ROOT / "database" / "seed_states.sql").read_text(encoding="utf-8") == state_demos.sql_text()


def test_state_demo_data_is_sane():
    ps_all, cs = state_demos.PROVIDERS, state_demos.CLIENTS
    ps = [p for p in ps_all if not p["clerk_user_id"].startswith("demo_noche_")]
    assert len(ps) >= 24 and len(cs) >= 8
    cities = {p["clerk_user_id"].split("_")[1] for p in ps}
    assert cities == set(state_demos.CITY_OF) and len(cities) == 8
    for key in cities:
        assert 3 <= sum(1 for p in ps if p["clerk_user_id"].startswith(f"demo_{key}_")) <= 4
    assert len({p["clerk_user_id"] for p in ps_all + [{"clerk_user_id": c[0]} for c in cs]}) == len(ps_all) + len(cs)
    assert not any(p["clerk_user_id"].startswith("user_") for p in ps)
    assert not any(c[0].startswith("user_") or "@" in c[1] for c in cs)
    assert len({p["plate"] for p in ps}) == len(ps) and len({p["phone"] for p in ps}) == len(ps)
    assert all(len(p["phone"]) == 10 and p["phone"].startswith("55000000") for p in ps)
    assert all(5000 <= p["capacity_l"] <= 20000 for p in ps)
    assert {p["water_type"] for p in ps} == {"potable", "tratada"}
    assert any(p["work_hours"] == "00:00–24:00" for p in ps)
    assert any(p["work_days"] == "Lun–Sáb" for p in ps)
    known = set(fleet.ZONE_CENTERS)
    assert all(fleet.strip_accents(z) in known for p in ps for z in p["zones"] + [p["zone"]])


def test_seeded_state_pipas_are_complete_and_near_their_city(states):
    with _conn() as c:
        rows = c.execute("SELECT * FROM providers WHERE clerk_user_id = ANY(%s)",
                        ([p["clerk_user_id"] for p in state_demos.PROVIDERS],)).fetchall()
        assert len(rows) == len(state_demos.PROVIDERS)
        for p in rows:
            assert p["onboarding_completed_at"] and p["tariff_confirmed_at"] and p["rules_accepted_at"]
            assert p["active"] and p["water_type"] and p["work_days"] and p["work_hours"] and p["phone"]
            assert len(p["route"]) >= 16 and p["period_s"] and p["phase"] is not None
            # la ruta da vueltas alrededor de su propia base (no de la CDMX)
            assert all(fleet.haversine_km(p["base_lat"], p["base_lng"], a, b) < 5 for a, b in p["route"])
        clients = c.execute("SELECT * FROM households WHERE clerk_user_id LIKE 'demo\\_cliente\\_%'").fetchall()
        assert len(clients) == len(state_demos.CLIENTS) and all(h["client_at"] for h in clients)


def test_seed_is_idempotent(states):
    with _conn() as c:
        before = c.execute("SELECT COUNT(*) AS n FROM providers").fetchone()["n"]
        c.execute((ROOT / "database" / "seed_states.sql").read_text(encoding="utf-8"))
        assert c.execute("SELECT COUNT(*) AS n FROM providers").fetchone()["n"] == before


# ------------------------------------------------------------------ cotizaciones por distancia
def test_quotes_in_monterrey_only_return_monterrey_pipas(states, clock):
    qs = _quotes(states, MTY)
    names = {q["name"] for q in qs}
    assert names and names <= _ids("demo_mty_")
    assert {"Pipas Sierra Madre Express", "Pipas Cerro de la Silla"} <= names
    assert all(q["distance_km"] < 40 for q in qs)


def test_quotes_in_guadalajara_and_tijuana(states, clock):
    gdl = {q["name"] for q in _quotes(states, GDL)}
    assert gdl and gdl <= _ids("demo_gdl_")
    tij = {q["name"] for q in _quotes(states, (32.5149, -117.0382))}
    assert tij and tij <= _ids("demo_tij_")


def test_cdmx_quotes_do_not_include_state_pipas(states, clock):
    qs = _quotes(states, IZTA)
    names = {q["name"] for q in qs}
    assert "Pipas Don Beto" in names
    assert not names & {p["name"] for p in state_demos.PROVIDERS}


def test_far_from_every_pipa_returns_no_quotes(states, clock):
    assert _quotes(states, (16.8531, -99.8237)) == []       # Acapulco


def test_water_type_filter_in_state(states, clock):
    tratada = {q["name"] for q in _quotes(states, MTY, water_type="tratada")}
    assert tratada == {"Aguas La Huasteca Norte"}


def test_sunday_shows_other_day_pipas_in_monterrey(states, clock):
    clock.t = T_SUN
    open_now = {q["name"] for q in _quotes(states, MTY)}
    assert open_now == {"Pipas Sierra Madre Express"}             # solo la 24/7 abre en domingo
    later = {q["name"]: q for q in _quotes(states, MTY, include_later=1)}
    cerro = later["Pipas Cerro de la Silla"]                      # Lun–Sáb 06:00–20:00
    assert cerro["open_now"] is False and cerro["available_today"] is False
    assert datetime.fromisoformat(cerro["next_open_at"]).timestamp() == T_SUN + 18 * 3600   # lunes 06:00


def test_too_small_respects_distance(states, clock):
    r = states.get(f"/api/quotes?lat={MTY[0]}&lng={MTY[1]}&liters=30000&include_too_small=1", headers=LUPITA)
    small = {s["name"] for s in r.get_json()["too_small"]}
    assert small and small <= _ids("demo_mty_")


# ------------------------------------------------------------------ pedidos en otras ciudades
def test_client_in_guadalajara_can_create_a_bid_and_gets_local_answers(states, clock):
    r = states.post("/api/orders/bid", json={"liters": 4000, "lat": GDL[0], "lng": GDL[1], "offer_total": 1500,
                                             "address": "Av. Chapultepec 100, Guadalajara"}, headers=LUPITA)
    assert r.status_code == 201, r.get_json()
    oid = r.get_json()["id"]
    clock.t += 60
    b = states.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert b["bids"] and {x["provider"]["name"] for x in b["bids"]} <= _ids("demo_gdl_")
    assert all(x["distance_km"] < 25 for x in b["bids"])


def test_direct_order_with_a_monterrey_pipa(states, clock):
    pid = _pipa_id("demo_mty_1")
    r = states.post("/api/orders/direct", json={"provider_id": pid, "liters": 3000, "lat": MTY[0], "lng": MTY[1],
                                                "address": "Av. Constitución 500, Monterrey"}, headers=LUPITA)
    assert r.status_code == 201, r.get_json()
    assert r.get_json()["offer"]["provider"]["id"] == pid


def _pipa_id(cid):
    with _conn() as c:
        return c.execute("SELECT id FROM providers WHERE clerk_user_id = %s", (cid,)).fetchone()["id"]


# ------------------------------------------------------------------ alta de pipero y zonas
NEW = as_user("t_pipero_mty")


def _register(client, zone="Monterrey"):
    r = client.post("/api/me/role", json={"role": "proveedor", "name": "Nico",
                                          "provider": {"name": "Pipas Nico", "zone": zone}}, headers=NEW)
    assert r.status_code == 200, r.get_json()
    r = client.put("/api/provider/onboarding/persona", json={
        "owner_full_name": "Nico Garza", "phone": "55 1234 5678", "work_mode": "independiente",
        "years_active": 4}, headers=NEW)
    assert r.status_code == 200, r.get_json()


def test_zone_catalog_has_states_and_every_zone_has_a_center(client):
    _register(client)
    cat = client.get("/api/provider/onboarding", headers=NEW).get_json()["catalog"]["zones"]
    assert "Iztapalapa" in cat["cdmx"] and "Texcoco" in cat["edomex"]
    assert {"Nuevo León", "Jalisco", "Puebla", "Querétaro", "Yucatán", "Baja California", "Guanajuato",
            "Sonora"} <= set(cat["estados"])
    assert "Monterrey" in cat["estados"]["Nuevo León"] and "Zapopan" in cat["estados"]["Jalisco"]
    every = list(cat["cdmx"]) + list(cat["edomex"]) + [m for ms in cat["estados"].values() for m in ms]
    for z in every:
        assert fleet.strip_accents(z) in fleet.ZONE_CENTERS, z
    profile = client.get("/api/provider/profile", headers=NEW)
    if profile.status_code == 200:
        assert "estados" in profile.get_json()["catalog"]["zones"]


def test_pipero_in_monterrey_gets_a_map_position_in_monterrey(client):
    _register(client)
    body = {"name": "Pipas Nico", "capacity_l": 8000, "plate": "NL-100", "water_type": "potable",
            "zones": ["san pedro garza garcia", "Monterrey"], "work_days": [0, 1, 2, 3, 4, 5],
            "work_hours": {"from": "07:00", "to": "19:00"}}
    r = client.put("/api/provider/onboarding/pipa", json=body, headers=NEW)
    assert r.status_code == 200, r.get_json()
    with _conn() as c:
        p = c.execute("SELECT * FROM providers WHERE clerk_user_id = 't_pipero_mty'").fetchone()
    assert p["zones"] == ["San Pedro Garza García", "Monterrey"] and p["zone"] == "San Pedro Garza García"
    assert fleet.haversine_km(p["base_lat"], p["base_lng"], 25.6573, -100.4021) < 5
    assert all(fleet.haversine_km(a, b, 25.6573, -100.4021) < 10 for a, b in p["route"])


def test_unknown_zone_is_still_rejected(client):
    _register(client)
    r = client.put("/api/provider/onboarding/pipa", json={
        "name": "Pipas Nico", "capacity_l": 8000, "plate": "NL-100", "water_type": "potable", "zones": ["Narnia"],
        "work_days": [0], "work_hours": {"from": "07:00", "to": "19:00"}}, headers=NEW)
    assert r.status_code == 400


def test_zone_center_for_other_cities():
    assert fleet.haversine_km(*fleet.zone_center("Mérida"), 20.9674, -89.5926) < 1
    assert fleet.haversine_km(*fleet.zone_center("león"), 21.125, -101.686) < 1


def test_interview_recognizes_other_cities():
    from services import agent_service

    out = agent_service.extract_answers("Mi pipa es de 8 mil litros y trabajo en Zapopan", "capacity_l")
    assert out["zone"] == "Zapopan" and out["capacity_l"] == 8000


# ------------------------------------------------------------------ geocodificación
def test_reverse_geocode_formats_a_monterrey_address():
    raw = {"address": {"road": "Avenida Constitución", "house_number": "500", "suburb": "Centro",
                       "city": "Monterrey", "state": "Nuevo León", "postcode": "64000", "country": "México"}}
    out = geocode_service.format_address(raw)
    assert out["address"] == "Avenida Constitución 500, Col. Centro, Monterrey"
    assert out["borough"] == "Monterrey"


def test_address_search_accepts_other_states_and_biases_to_the_user():
    seen = []

    def fake(q, lat, lng):
        seen.append((q, lat, lng))
        return [{"geometry": {"coordinates": [-103.39, 20.72]},
                 "properties": {"countrycode": "MX", "street": "Avenida Patria",
                                "county": "Zapopan", "state": "Jalisco", "locality": "Jardines Vallarta"}}]

    geocode_search_service.reset_cache()
    out = geocode_search_service.search("Avenida Patria 1500", 20.72, -103.39, fetch=fake)
    assert out and out[0]["state"] == "Jalisco" and out[0]["borough"] == "Zapopan"
    assert out[0]["number"] == "1500" and seen[0][1:] == (20.72, -103.39)
    geocode_search_service.reset_cache()


# ------------------------------------------------------------------ add_state_demos.py
def _counts():
    with _conn() as c:
        return {t: c.execute(f"SELECT COUNT(*) AS n FROM {t}").fetchone()["n"]
                for t in ("providers", "households", "orders", "order_members")}


def test_add_state_demos_is_additive_and_idempotent(client, capsys):
    url = os.environ["DATABASE_URL"]
    before = _counts()
    assert add_state_demos.main(["--database-url", url]) == 0
    out = capsys.readouterr().out
    assert url not in out and f"Pipas: {len(state_demos.PROVIDERS)} nuevas" in out
    after = _counts()
    assert after["providers"] == before["providers"] + len(state_demos.PROVIDERS)
    assert after["households"] == before["households"] + len(state_demos.CLIENTS)
    assert after["orders"] == before["orders"] + len(state_demos.CLIENTS)
    with _conn() as c:
        o = c.execute("""SELECT COUNT(*) AS n FROM orders WHERE status = 'draft' AND mode = 'bid'
                           AND max_budget IS NOT NULL AND organizer_id IN
                           (SELECT id FROM households WHERE clerk_user_id LIKE 'demo\\_cliente\\_%')""").fetchone()
        assert o["n"] == len(state_demos.CLIENTS)
        assert c.execute("SELECT COUNT(*) AS n FROM households WHERE name LIKE '%@%'").fetchone()["n"] == 0
    # segunda corrida: no cambia nada
    assert add_state_demos.main(["--database-url", url]) == 0
    out2 = capsys.readouterr().out
    assert "Pipas: 0 nuevas" in out2 and "Solicitudes abiertas: 0 creadas" in out2
    assert _counts() == after


def test_add_state_demos_dry_run_rolls_back_and_touches_nothing_else(client, capsys):
    url = os.environ["DATABASE_URL"]
    with _conn() as c:
        c.execute("INSERT INTO households (clerk_user_id, name, role, client_at, role_locked_at) "
                  "VALUES ('user_real_1', 'Cliente Real', 'solicitante', now(), now())")
    before = _counts()
    assert add_state_demos.main(["--database-url", url, "--dry-run"]) == 0
    out = capsys.readouterr().out
    assert "DRY-RUN" in out and url not in out
    assert _counts() == before
    with _conn() as c:
        assert c.execute("SELECT 1 FROM households WHERE clerk_user_id = 'user_real_1'").fetchone()


def test_add_state_demos_prints_only_the_error_class(capsys):
    bad = "postgresql://nadie:secreto@host-que-no-existe.invalid:5432/db"
    assert add_state_demos.main(["--database-url", bad]) == 1
    err = capsys.readouterr().err
    assert "OperationalError" in err and "secreto" not in err and "host-que-no-existe" not in err


def test_requests_for_state_clients_are_visible_to_a_local_pipero(client):
    add_state_demos.main(["--database-url", os.environ["DATABASE_URL"]])
    def seen(cid):
        r = client.get("/api/provider/requests", headers=as_user(cid))
        assert r.status_code == 200, r.get_json()
        return {q["organizer_name"] for q in r.get_json()["requests"]}

    assert "Ximena" in seen("demo_mty_1")                # potable, 5,000 L, en Monterrey
    assert "Gerardo" in seen("demo_mty_2")               # agua tratada
    assert not seen("demo_mty_1") & {"Carmen", "Luis", "Paola", "Emilio"}


def test_night_pipas_open_across_midnight():
    from services import fleet_logic as f
    from datetime import datetime
    from zoneinfo import ZoneInfo
    tz = ZoneInfo("America/Mexico_City")
    night = [p for p in state_demos.PROVIDERS if p["clerk_user_id"].startswith("demo_noche_")]
    assert len(night) >= 4
    wed_23 = datetime(2026, 12, 16, 23, 0, tzinfo=tz).timestamp()
    thu_03 = datetime(2026, 12, 17, 3, 0, tzinfo=tz).timestamp()
    noon = datetime(2026, 12, 16, 12, 0, tzinfo=tz).timestamp()
    for p in night:
        assert f.is_open(p["work_days"], p["work_hours"], wed_23)
        assert f.is_open(p["work_days"], p["work_hours"], thu_03)
        assert not f.is_open(p["work_days"], p["work_hours"], noon)
