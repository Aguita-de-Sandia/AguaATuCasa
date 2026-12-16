"""Tipo de agua: potable | tratada. Filtros, pedidos y migración."""

import os
import pathlib

import psycopg

from conftest import as_user
from test_v3 import clock  # noqa: F401  reloj fijo en horario laboral

LUPITA = as_user("t_lupita")
IZTA = (19.3562, -99.0881)
SCHEMA = pathlib.Path(__file__).resolve().parents[1] / "database" / "schema.sql"


def _sql(sql, params=None):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else None


def _trucks(client, q=""):
    r = client.get(f"/api/fleet{q}", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    return r.get_json()["trucks"]


def _quotes(client, q=""):
    r = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500{q}", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    return r.get_json()["quotes"]


def test_demo_backfill_mostly_potable_four_tratada(client):
    rows = _sql("SELECT water_type FROM providers WHERE clerk_user_id LIKE 'demo\\_%'")
    kinds = [r[0] for r in rows]
    assert set(kinds) == {"potable", "tratada"} and kinds.count("tratada") == 4


def test_every_fleet_item_and_quote_has_water_type(client):
    assert all(t["water_type"] in ("potable", "tratada") for t in _trucks(client))
    assert all(q["water_type"] in ("potable", "tratada") for q in _quotes(client))


def test_fleet_and_quotes_filter(client):
    allt = _trucks(client)
    pot, tra = _trucks(client, "?water_type=potable"), _trucks(client, "?water_type=tratada")
    assert tra and pot and len(pot) + len(tra) == len(allt)
    assert {t["water_type"] for t in tra} == {"tratada"}
    q = _quotes(client, "&water_type=tratada")
    assert all(x["water_type"] == "tratada" for x in q)
    assert client.get("/api/fleet?water_type=salada", headers=LUPITA).status_code == 400
    assert client.get(f"/api/quotes?lat=19.3&lng=-99&liters=100&water_type=x", headers=LUPITA).status_code == 400


def test_null_is_potable_for_display_and_excluded_from_tratada(client):
    _sql("UPDATE providers SET water_type = NULL WHERE clerk_user_id = 'demo_beto'")
    beto = next(t for t in _trucks(client) if t["name"] == "Pipas Don Beto")
    assert beto["water_type"] == "potable"
    assert "Pipas Don Beto" not in {t["name"] for t in _trucks(client, "?water_type=tratada")}
    assert "Pipas Don Beto" in {t["name"] for t in _trucks(client, "?water_type=potable")}


def _direct(client, provider_name, water=None):
    pid = next(t["id"] for t in _trucks(client) if t["name"] == provider_name)
    body = {"provider_id": pid, "liters": 2500, "lat": IZTA[0], "lng": IZTA[1], "address": "Calle 1"}
    if water:
        body["water_type"] = water
    return client.post("/api/orders/direct", json=body, headers=LUPITA)


def test_direct_order_stores_and_checks_water_type(client, clock):
    r = _direct(client, "Pipas Don Beto", "potable")
    assert r.status_code == 201 and r.get_json()["water_type"] == "potable"
    r = _direct(client, "Pipas Don Beto", "tratada")
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "water_type_mismatch"
    clock.t += 3 * 3600                          # la pipa ya no está apartada por el primer pedido
    assert _direct(client, "Pipas Don Beto").get_json()["water_type"] is None
    assert _direct(client, "Pipas Don Beto", "xx").status_code == 400


def test_create_order_water_type_and_negotiation_filters(client):
    for w in ("tratada", None):
        body = {"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos"}
        if w:
            body["water_type"] = w
        r = client.post("/api/orders", json=body, headers=LUPITA)
        assert r.status_code == 201, r.get_json()
        assert r.get_json()["order"]["water_type"] == w
    oid = r.get_json()["order_id"]
    # pedido de agua tratada: Don Beto (potable) no entra a la negociación
    r = client.post("/api/orders", json={"text": "Necesito 2500 litros en Iztapalapa, máximo 1000 pesos",
                                         "water_type": "tratada"}, headers=LUPITA)
    n = client.post(f"/api/orders/{r.get_json()['order_id']}/negotiate", headers=LUPITA).get_json()
    assert all(l["provider"] != "Pipas Don Beto" for l in n["negotiation_log"])
    assert client.post("/api/orders", json={"text": "2500 litros en Iztapalapa", "water_type": "x"},
                       headers=LUPITA).status_code == 400
    assert oid


def test_onboarding_accepts_tratada_and_no_potable_alias(client):
    from test_provider_onboarding import NEW, PERSONA, PIPA, _put, alta  # noqa: F401

    client.post("/api/me/role", json={"role": "proveedor", "name": "Chuy",
                                      "provider": {"name": "Pipas Chuy", "zone": "Iztapalapa"}}, headers=NEW)
    assert _put(client, "persona", PERSONA).status_code == 200
    s = _put(client, "pipa", {**PIPA, "water_type": "no_potable"}).get_json()
    assert s["answers"]["pipa"]["water_type"] == "tratada"
    s = _put(client, "pipa", {**PIPA, "water_type": "tratada"}).get_json()
    assert s["answers"]["pipa"]["water_type"] == "tratada" and s["catalog"]["water_types"] == ["potable", "tratada"]
    assert _put(client, "pipa", {**PIPA, "water_type": "salada"}).status_code == 400


def test_schema_migrates_no_potable_idempotently(client):
    _sql("INSERT INTO providers (name, zone, capacity_l, price_per_1000, fixed_fee, min_total, clerk_user_id, "
         "water_type) VALUES ('Vieja', 'Tlalpan', 5000, 200, 100, 500, 'user_old', 'no_potable')")
    _sql("INSERT INTO providers (name, zone, capacity_l, price_per_1000, fixed_fee, min_total, clerk_user_id) "
         "VALUES ('Real sin tipo', 'Tlalpan', 5000, 200, 100, 500, 'user_null')")
    sql = SCHEMA.read_text(encoding="utf-8")
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        conn.execute(sql)
        conn.execute(sql)
        got = dict(conn.execute("SELECT clerk_user_id, water_type FROM providers").fetchall())
    assert got["user_old"] == "tratada" and got["user_null"] is None
