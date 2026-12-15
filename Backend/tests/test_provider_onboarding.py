"""Alta de pipero (onboarding obligatorio): pasos, retomar, finalizar, candado y respaldo SQL."""

import os
import pathlib
from datetime import datetime

import psycopg
import pytest

from clients import pey_client
from conftest import as_user
from services import fleet_logic as fleet

NEW = as_user("t_pipero_alta")
LUPITA = as_user("t_lupita")
BETO = as_user("demo_beto")
IZTA = (19.3562, -99.0881)
T0 = datetime(2026, 12, 8, 12, 0, tzinfo=fleet.MX_TZ).timestamp()
SCHEMA = pathlib.Path(__file__).resolve().parents[1] / "database" / "schema.sql"

PERSONA = {"owner_full_name": "Chuy Hernández", "phone": "55 1234 5678", "work_mode": "independiente",
           "years_active": 6}
PIPA = {"name": "Pipas Chuy", "capacity_l": 8000, "plate": "abc-123", "water_type": "potable",
        "zones": ["Iztapalapa", "Nezahualcóyotl"], "work_days": [0, 1, 2, 3, 4, 5],
        "work_hours": {"from": "07:00", "to": "19:00"}}


def _clabe():
    base = "01218000000000012"
    w = (3, 7, 1)
    total = sum((int(d) * w[i % 3]) % 10 for i, d in enumerate(base))
    return base + str((10 - total % 10) % 10)


def _sql(sql, params=()):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        cur = conn.execute(sql, params or None)
        return cur.fetchall() if cur.description else None


@pytest.fixture()
def clock(monkeypatch):
    monkeypatch.setattr(fleet, "now", lambda: T0)


@pytest.fixture()
def alta(client):
    r = client.post("/api/me/role", json={"role": "proveedor", "name": "Chuy",
                                          "provider": {"name": "Pipas Chuy", "zone": "Iztapalapa"}}, headers=NEW)
    assert r.status_code == 200, r.get_json()
    return client


def _put(client, step, body, headers=NEW):
    return client.put(f"/api/provider/onboarding/{step}", json=body, headers=headers)


def _state(client, headers=NEW):
    return client.get("/api/provider/onboarding", headers=headers).get_json()


def _fake_bank(monkeypatch):
    monkeypatch.setattr(pey_client, "register_bank_account",
                        lambda payload: {"id": "BANK-1", "codiStatus": "PENDING"})
    monkeypatch.setattr(pey_client, "get_bank_account", lambda i: {"codiStatus": "PENDING"})


def _complete_until(client, monkeypatch, last):
    steps = ["persona", "pipa", "tarifa", "cobros", "reglas"]
    for s in steps[:steps.index(last) + 1]:
        if s == "persona":
            assert _put(client, s, PERSONA).status_code == 200
        elif s == "pipa":
            assert _put(client, s, PIPA).status_code == 200
        elif s == "tarifa":
            assert _put(client, s, {"price_per_1000": 190, "price_per_km": 12, "fixed_fee": 90,
                                    "min_total": 600}).status_code == 200
        elif s == "cobros":
            _fake_bank(monkeypatch)
            r = client.post("/api/provider/bank-account", json={
                "alias": "Mi cuenta", "name": "Chuy Hernández", "clabe": _clabe(), "entity": "PERSON"}, headers=NEW)
            assert r.status_code == 200, r.get_json()
            assert _put(client, s, {}).status_code == 200
        else:
            assert _put(client, s, {"accepted": True}).status_code == 200


# ------------------------------------------------------------------ estado y validación
def test_initial_state_prefilled_and_requires_auth(alta, client):
    s = _state(alta)
    assert s["completed"] is False and s["current_step"] == "persona"
    assert [x["done"] for x in s["steps"]] == [False] * 5
    assert s["answers"]["pipa"]["name"] == "Pipas Chuy"
    assert "Iztapalapa" in s["catalog"]["zones"]["cdmx"] and "Texcoco" in s["catalog"]["zones"]["edomex"]
    assert client.get("/api/provider/onboarding").status_code == 401
    assert client.get("/api/provider/onboarding", headers=LUPITA).status_code == 403


@pytest.mark.parametrize("patch,field", [
    ({"phone": "123"}, "phone"),
    ({"phone": "55123abc78"}, "phone"),
    ({"owner_full_name": "Chuy"}, "owner_full_name"),
    ({"work_mode": "otro"}, "work_mode"),
    ({"years_active": -1}, "years_active"),
    ({"years_active": "mucho"}, "years_active"),
    ({"work_mode": "empresa"}, "company_name"),
    ({"work_mode": "empresa", "company_name": "Aguas SA", "company_role": "jefe", "fleet_size": 3}, "company_role"),
    ({"work_mode": "cooperativa", "company_name": "Coop", "company_role": "chofer", "fleet_size": 0}, "fleet_size"),
])
def test_persona_validation(alta, patch, field):
    r = _put(alta, "persona", {**PERSONA, **patch})
    assert r.status_code == 400, r.get_json()
    assert field in r.get_json()["fields"]
    assert _state(alta)["steps"][0]["done"] is False


def test_persona_saves_company_and_independent_clears_it(alta):
    body = {**PERSONA, "work_mode": "empresa", "company_name": "Aguas del Valle", "company_role": "chofer",
            "fleet_size": 4}
    s = _put(alta, "persona", body).get_json()
    p = s["answers"]["persona"]
    assert s["steps"][0]["done"] and p["phone"] == "5512345678" and p["company_name"] == "Aguas del Valle"
    assert p["fleet_size"] == 4 and s["current_step"] == "pipa"
    s = _put(alta, "persona", PERSONA).get_json()
    assert s["answers"]["persona"]["company_name"] == "" and s["answers"]["persona"]["fleet_size"] is None


@pytest.mark.parametrize("patch,field", [
    ({"plate": "A"}, "plate"),
    ({"water_type": "salada"}, "water_type"),
    ({"zones": []}, "zones"),
    ({"zones": ["Narnia"]}, "zones"),
    ({"capacity_l": 100}, "capacity_l"),
    ({"capacity_l": 99999}, "capacity_l"),
    ({"work_days": []}, "work_days"),
    ({"work_days": [9]}, "work_days"),
    ({"work_hours": {"from": "19:00", "to": "07:00"}}, "work_hours"),
    ({"work_hours": {"from": "7am", "to": "19:00"}}, "work_hours"),
    ({"name": " "}, "name"),
])
def test_pipa_validation(alta, patch, field):
    assert _put(alta, "persona", PERSONA).status_code == 200
    r = _put(alta, "pipa", {**PIPA, **patch})
    assert r.status_code == 400, r.get_json()
    assert field in r.get_json()["fields"]


def test_pipa_saves_zones_and_schedule(alta):
    _put(alta, "persona", PERSONA)
    s = _put(alta, "pipa", {**PIPA, "zones": ["nezahualcoyotl", "Iztapalapa"]}).get_json()
    a = s["answers"]["pipa"]
    assert a["zones"] == ["Nezahualcóyotl", "Iztapalapa"] and a["plate"] == "ABC-123"
    assert a["work_days"] == [0, 1, 2, 3, 4, 5] and a["work_hours"] == {"from": "07:00", "to": "19:00"}
    row = _sql("SELECT zone, work_days, work_hours, route IS NOT NULL FROM providers "
               "WHERE clerk_user_id = 't_pipero_alta'")[0]
    assert row == ("Nezahualcóyotl", "Lun–Sáb", "07:00–19:00", True)


def test_steps_are_ordered(alta):
    r = _put(alta, "pipa", PIPA)
    assert r.status_code == 409 and r.get_json()["error"] == "step_locked"
    assert r.get_json()["required_step"] == "persona"
    assert _put(alta, "tarifa", {"price_per_1000": 200}).status_code == 409
    assert _put(alta, "nada", {}).status_code == 404


# ------------------------------------------------------------------ tarifa, cobros, reglas
def test_recommendation_and_simulator(alta, clock):
    assert alta.post("/api/provider/onboarding/tariff-recommendation", json={}, headers=NEW).status_code == 409
    _put(alta, "persona", PERSONA)
    _put(alta, "pipa", PIPA)
    r = alta.post("/api/provider/onboarding/tariff-recommendation", json={"goal": "competitivo",
                                                                         "current_price": 400}, headers=NEW)
    assert r.status_code == 200, r.get_json()
    j = r.get_json()
    t = j["tariff"]
    assert t["price_per_1000"] > 0 and t["fixed_fee"] >= 50 and t["min_total"] >= 300
    assert j["advice"]["example"]["net"] > 0 and j["reasons"] and j["your_price"]["verdict"] in ("alto", "muy_alto")
    cheap = alta.post("/api/provider/onboarding/tariff-recommendation", json={"goal": "margen"}, headers=NEW).get_json()
    assert cheap["tariff"]["price_per_1000"] >= t["price_per_1000"]
    assert alta.post("/api/provider/onboarding/tariff-recommendation", json={"goal": "x"}, headers=NEW).status_code == 400
    # nada se guardó: el pipero decide
    assert _state(alta)["answers"]["tarifa"]["confirmed"] is False

    r = alta.post("/api/provider/tariff/simulate", json={"liters": 5000, "distance_km": 5, "price_per_1000": 200,
                                                         "price_per_km": 10, "fixed_fee": 100, "min_total": 500},
                  headers=NEW)
    assert r.status_code == 200, r.get_json()
    sim = r.get_json()
    assert sim["total"] == 1150 and sim["breakdown"]["water"] == 1000
    assert sim["commission"] == 0 and sim["commission_iva"] == 0 and sim["commission_rate"] == 0
    assert sim["isr_estimate"] > 0 and 0 < sim["net"] < sim["total"]
    assert "promo_days" not in sim and "monthly_cap" not in sim
    assert alta.post("/api/provider/tariff/simulate", json={"liters": 5}, headers=NEW).status_code == 400


def test_tariff_step_requires_price_and_confirms(alta):
    _put(alta, "persona", PERSONA)
    _put(alta, "pipa", PIPA)
    assert _put(alta, "tarifa", {}).status_code == 400
    assert _put(alta, "tarifa", {"price_per_1000": -5}).status_code == 400
    s = _put(alta, "tarifa", {"price_per_1000": 210, "price_per_km": 11, "fixed_fee": 90, "min_total": 650}).get_json()
    assert s["answers"]["tarifa"]["confirmed"] is True and s["answers"]["tarifa"]["price_per_1000"] == 210
    assert s["current_step"] == "cobros"


def test_cobros_requires_bank_account(alta, monkeypatch):
    _complete_until(alta, monkeypatch, "tarifa")
    r = _put(alta, "cobros", {})
    assert r.status_code == 409 and r.get_json()["error"] == "bank_required"
    assert _put(alta, "reglas", {"accepted": True}).status_code == 409   # aún no
    _complete_until(alta, monkeypatch, "cobros")
    bank = _state(alta)["answers"]["cobros"]["bank_account"]
    assert bank["clabe_last4"] == _clabe()[-4:] and "clabe" not in bank


def test_rules_need_acceptance_and_resume(alta, monkeypatch):
    _complete_until(alta, monkeypatch, "cobros")
    assert _put(alta, "reglas", {}).status_code == 400
    assert _put(alta, "reglas", {"accepted": False}).status_code == 400
    # "salir y retomar": el estado guardado se recupera en otra petición
    s = _state(alta)
    assert s["current_step"] == "reglas" and [x["done"] for x in s["steps"]] == [True] * 4 + [False]
    assert _sql("SELECT onboarding_step FROM providers WHERE clerk_user_id = 't_pipero_alta'")[0][0] == 4


# ------------------------------------------------------------------ finalizar
def test_finish_requires_everything(alta, monkeypatch):
    r = alta.post("/api/provider/onboarding/finish", headers=NEW)
    assert r.status_code == 409 and r.get_json()["error"] == "onboarding_incomplete"
    assert r.get_json()["missing"] == ["persona", "pipa", "tarifa", "cobros", "reglas"]
    _complete_until(alta, monkeypatch, "cobros")
    r = alta.post("/api/provider/onboarding/finish", headers=NEW)
    assert r.status_code == 409 and r.get_json()["missing"] == ["reglas"]
    _put(alta, "reglas", {"accepted": True})
    assert _state(alta)["completed"] is False   # aceptar no completa: lo decide /finish
    r = alta.post("/api/provider/onboarding/finish", headers=NEW)
    assert r.status_code == 200 and r.get_json()["completed"] is True and r.get_json()["current_step"] is None
    me = alta.get("/api/me", headers=NEW).get_json()["provider"]
    assert me["onboarding_completed"] is True and me["interview_done"] is True
    # idempotente; y ya no se reescribe por pasos
    assert alta.post("/api/provider/onboarding/finish", headers=NEW).status_code == 200
    assert _put(alta, "persona", PERSONA).status_code == 409


# ------------------------------------------------------------------ candado
def _open_order(client):
    r = client.post("/api/orders/bid", json={"liters": 1000, "lat": IZTA[0], "lng": IZTA[1],
                                             "offer_total": 500}, headers=LUPITA)
    assert r.status_code in (200, 201), r.get_json()
    return r.get_json()["id"]


def test_gate_blocks_actions_hides_pipa_and_unblocks(alta, client, clock, monkeypatch):
    _complete_until(alta, monkeypatch, "pipa")
    oid = _open_order(client)
    for r in (client.get("/api/provider/requests", headers=NEW),
              client.post(f"/api/provider/requests/{oid}/offer", json={}, headers=NEW),
              client.post(f"/api/provider/orders/{oid}/accept", json={"version": 1}, headers=NEW),
              client.post(f"/api/provider/orders/{oid}/reject", json={}, headers=NEW),
              client.post(f"/api/provider/orders/{oid}/deliveries", json={"member_id": 1, "liters": 1}, headers=NEW)):
        assert r.status_code == 409 and r.get_json()["error"] == "onboarding_required", r.get_json()
    # lo que necesita el asistente sigue funcionando
    for url in ("/api/me", "/api/provider/onboarding", "/api/provider/tariff", "/api/provider/bank-account",
                "/api/provider/earnings", "/api/provider/reputation", "/api/provider/orders"):
        assert client.get(url, headers=NEW).status_code == 200, url
    assert client.post("/api/provider/agent/chat", json={"message": "hola"}, headers=NEW).status_code == 200

    # invisible para clientes: flota, cotizaciones y catálogo
    q = f"lat={IZTA[0]}&lng={IZTA[1]}&liters=1000"
    assert "Pipas Chuy" not in [t["name"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]]
    assert "Pipas Chuy" not in [x["name"] for x in client.get(f"/api/quotes?{q}", headers=LUPITA).get_json()["quotes"]]

    _complete_until(alta, monkeypatch, "reglas")
    assert alta.post("/api/provider/onboarding/finish", headers=NEW).status_code == 200
    assert client.get("/api/provider/requests", headers=NEW).status_code == 200
    assert "Pipas Chuy" in [t["name"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]]
    assert "Pipas Chuy" in [x["name"] for x in client.get(f"/api/quotes?{q}", headers=LUPITA).get_json()["quotes"]]


def test_demo_pipas_are_unaffected(client, clock):
    assert client.get("/api/provider/requests", headers=BETO).status_code == 200
    s = client.get("/api/provider/onboarding", headers=BETO).get_json()
    assert s["completed"] is True and all(x["done"] for x in s["steps"])
    names = [t["name"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]]
    assert "Pipas Don Beto" in names and len(names) >= 12


def test_agent_chat_knows_onboarding_profile(alta, monkeypatch):
    from services import provider_agent_service as svc
    from core.db import get_conn

    _put(alta, "persona", {**PERSONA, "work_mode": "empresa", "company_name": "Aguas del Valle",
                           "company_role": "dueno", "fleet_size": 3})
    _put(alta, "pipa", PIPA)
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE clerk_user_id = 't_pipero_alta'").fetchone()
        h = conn.execute("SELECT * FROM households WHERE clerk_user_id = 't_pipero_alta'").fetchone()
        ctx = svc.build_context(conn, p, h)
    perfil = ctx["perfil"]
    assert perfil["empresa"] == "Aguas del Valle" and perfil["zonas"] == ["Iztapalapa", "Nezahualcóyotl"]
    assert perfil["tipo_de_agua"] == "Agua para consumo humano"


# ------------------------------------------------------------------ respaldo SQL
def test_backfill_rules_and_idempotent(client):
    def done(uid):
        return _sql("SELECT onboarding_completed_at IS NOT NULL FROM providers WHERE clerk_user_id = %s", (uid,))[0][0]

    base = ("INSERT INTO providers (name, zone, capacity_l, price_per_1000, min_total, clerk_user_id, interview_done, "
            "pey_bank_account_id, onboarding_step) VALUES (%s, 'Tlalpan', 5000, 200, 600, %s, %s, %s, %s)")
    _sql(base, ("Real completa", "user_real_ok", True, "B1", None))        # entrevista + CLABE -> completa
    _sql(base, ("Real sin CLABE", "user_real_nobank", True, None, None))   # va por el asistente
    _sql(base, ("Real sin entrevista", "user_real_noint", False, "B2", None))
    _sql(base, ("Real en el asistente", "user_real_mid", True, "B3", 2))   # ya tocó el asistente: no se salta
    _sql(base, ("Simulada", "sim_extra", False, None, None))               # no "user_": demo
    sql = SCHEMA.read_text(encoding="utf-8")
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        conn.execute(sql)
        first = conn.execute("SELECT clerk_user_id, onboarding_completed_at FROM providers ORDER BY id").fetchall()
        conn.execute(sql)   # idempotente: no cambia fechas ni nada
        second = conn.execute("SELECT clerk_user_id, onboarding_completed_at FROM providers ORDER BY id").fetchall()
    assert first == second
    assert done("user_real_ok") and done("sim_extra") and done("demo_beto")
    assert not done("user_real_nobank") and not done("user_real_noint") and not done("user_real_mid")
