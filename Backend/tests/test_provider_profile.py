"""GET/PATCH /api/provider/profile (pantalla Cuenta del pipero)."""

from conftest import as_user

BETO = as_user("demo_beto")
LUPITA = as_user("t_lupita")
NEW = as_user("t_pipero_nuevo")


def test_get_profile_shape(client):
    r = client.get("/api/provider/profile", headers=BETO)
    assert r.status_code == 200, r.get_json()
    p = r.get_json()
    for k in ("owner_full_name", "phone", "work_mode", "company_name", "company_role", "fleet_size",
              "years_active", "name", "capacity_l", "plate", "water_type", "water_label", "zones",
              "work_days", "work_hours", "tariff", "bank", "reputation", "settlements",
              "onboarding_completed_at", "interview_done", "tariff_confirmed_at", "rules_accepted_at", "catalog"):
        assert k in p, k
    assert p["name"] == "Pipas Don Beto" and p["capacity_l"] == 10000 and p["zones"] == ["Iztapalapa"]
    assert p["tariff"]["price_per_1000"] == 200 and set(p["bank"]) == {"clabe_last4", "codi_status", "registered"}
    assert p["reputation"]["rating_count"] == 132 and "pending_count" in p["settlements"]
    assert p["work_hours"] == {"from": "07:00", "to": "19:00"} and p["work_days"] == [0, 1, 2, 3, 4, 5]


def test_profile_auth(client):
    assert client.get("/api/provider/profile").status_code == 401
    assert client.get("/api/provider/profile", headers=LUPITA).status_code == 403
    assert client.patch("/api/provider/profile", json={"phone": "5512345678"}, headers=LUPITA).status_code == 403


def test_profile_requires_completed_onboarding(client):
    client.post("/api/me/role", json={"role": "proveedor", "name": "Nuevo",
                                      "provider": {"name": "Pipas Nuevo", "zone": "Iztapalapa"}}, headers=NEW)
    r = client.get("/api/provider/profile", headers=NEW)
    assert r.status_code == 409 and r.get_json()["error"] == "onboarding_required"


def test_patch_updates_fields_partially(client):
    r = client.patch("/api/provider/profile", headers=BETO, json={
        "phone": "+52 55 1234 5678", "name": "Don Beto Express", "capacity_l": 9000, "plate": "xyz-987",
        "water_type": "no_potable", "zones": ["Coyoacán", "Iztapalapa"], "work_days": [0, 1, 2],
        "work_hours": {"from": "08:00", "to": "20:00"}})
    assert r.status_code == 200, r.get_json()
    p = r.get_json()
    assert p["phone"] == "5512345678" and p["name"] == "Don Beto Express" and p["capacity_l"] == 9000
    assert p["plate"] == "XYZ-987" and p["water_type"] == "tratada" and p["zones"] == ["Coyoacán", "Iztapalapa"]
    assert p["work_days"] == [0, 1, 2] and p["work_hours"] == {"from": "08:00", "to": "20:00"}
    r = client.patch("/api/provider/profile", json={"capacity_l": 12000}, headers=BETO).get_json()
    assert r["capacity_l"] == 12000 and r["plate"] == "XYZ-987" and r["water_type"] == "tratada"
    f = client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
    assert next(t for t in f if t["name"] == "Don Beto Express")["zone"] == "Coyoacán"


def test_patch_company_mode(client):
    r = client.patch("/api/provider/profile", headers=BETO, json={"work_mode": "empresa"})
    assert r.status_code == 400 and "company_name" in r.get_json()["fields"]
    r = client.patch("/api/provider/profile", headers=BETO, json={
        "work_mode": "empresa", "company_name": "Aguas SA", "company_role": "dueno", "fleet_size": 5})
    assert r.status_code == 200 and r.get_json()["fleet_size"] == 5
    r = client.patch("/api/provider/profile", headers=BETO, json={"work_mode": "independiente"}).get_json()
    assert r["company_name"] is None and r["fleet_size"] is None


def test_patch_validation_collects_fields(client):
    r = client.patch("/api/provider/profile", headers=BETO,
                     json={"phone": "123", "capacity_l": 1, "water_type": "salada", "zones": []})
    assert r.status_code == 400
    b = r.get_json()
    assert b["error"] == "validation_error" and {"phone", "capacity_l", "water_type", "zones"} <= set(b["fields"])
    assert client.get("/api/provider/profile", headers=BETO).get_json()["capacity_l"] == 10000  # nada se guardó
    assert client.patch("/api/provider/profile", json={}, headers=BETO).status_code == 400


def test_patch_does_not_persist_placeholder_for_legacy_nulls(client):
    r = client.patch("/api/provider/profile", json={"work_mode": "independiente"}, headers=BETO)
    assert r.status_code == 200 and r.get_json()["phone"] is None
