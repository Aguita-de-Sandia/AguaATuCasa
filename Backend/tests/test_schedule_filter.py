"""Filtro de horario en /api/quotes (`at`), alternativas y entregas que no se traslapan."""

from datetime import datetime

from services import fleet_logic as fleet
from test_v2 import IZTA, LUPITA, T0, _sql, as_user, clock  # noqa: F401   # T0: martes 8-dic-2026 12:00 CDMX


def mx(d, h=0, mi=0, mo=12, y=2026):
    return datetime(y, mo, d, h, mi, tzinfo=fleet.MX_TZ).timestamp()


def iso(d, h=0, mi=0):
    return datetime.fromtimestamp(mx(d, h, mi), fleet.MX_TZ).isoformat()


def _get(client, **q):
    extra = "".join(f"&{k}={v}" for k, v in q.items())
    return client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500{extra}", headers=LUPITA)


def _names(client, **q):
    r = _get(client, **q)
    assert r.status_code == 200, r.get_json()
    return {x["name"] for x in r.get_json()["quotes"]}


def _pid(client, name):
    return next(t["id"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
                if t["name"] == name)


def _direct(client, pid, sched=None):
    body = {"provider_id": pid, "liters": 2500, "lat": IZTA[0], "lng": IZTA[1]}
    if sched:
        body["scheduled_at"] = sched
    return client.post("/api/orders/direct", json=body, headers=LUPITA)


def _code(r):
    e = r.get_json()["error"]
    return e["code"] if isinstance(e, dict) else e


# ------------------------------------------------------------------ horario
def test_asap_only_lists_open_pipas(client, clock):
    names = _names(client)                      # martes 12:00
    assert "Hidrolimpia Santa Cruz" in names    # Lun–Vie 09–17
    assert "Pipas Nueva Era" not in names       # Mar–Dom 19–23: cerrada
    j = _get(client).get_json()
    assert j["at"] is None and j["unavailable_count"] >= 1


def test_scheduled_inside_and_outside_hours(client, clock):
    inside = _names(client, at=iso(8, 20))      # hoy 20:00: Nueva Era sí, Hidrolimpia no
    assert "Pipas Nueva Era" in inside and "Hidrolimpia Santa Cruz" not in inside
    outside = _names(client, at=iso(9, 11))     # mañana 11:00: Hidrolimpia sí, Nueva Era no
    assert "Hidrolimpia Santa Cruz" in outside and "Pipas Nueva Era" not in outside
    sat = _names(client, at=iso(12, 11))        # sábado: Hidrolimpia (Lun–Vie) no
    assert "Hidrolimpia Santa Cruz" not in sat


def test_alternatives_are_returned_with_counts(client, clock):
    j = _get(client, at=iso(9, 11)).get_json()
    assert j["unavailable_count"] >= 1
    alts = j["alternatives"]
    assert alts and all(a["count"] >= 1 for a in alts)
    assert alts[0]["at"] is None               # hay pipas abiertas ahora: "lo antes posible"
    assert any(a["at"] and datetime.fromisoformat(a["at"]).timestamp() == mx(8, 13) for a in alts)   # hoy 13:00 (1 h de anticipación)
    days = [datetime.fromisoformat(a["at"]).date() for a in alts if a["at"]]
    assert days == sorted(set(days))           # una por día, en orden
    # la hora elegida no se sugiere a sí misma
    assert all(not a["at"] or datetime.fromisoformat(a["at"]).timestamp() != mx(9, 11) for a in alts)


def test_past_or_within_one_hour_is_400(client, clock):
    for when in (iso(8, 11), iso(8, 12, 30), iso(8, 12, 59)):
        r = _get(client, at=when)
        assert r.status_code == 400 and _code(r) == "invalid_scheduled_at", when
        d = _direct(client, _pid(client, "Hidrolimpia Santa Cruz"), when)
        assert d.status_code == 400 and _code(d) == "invalid_scheduled_at"
    assert _get(client, at=iso(8, 13, 0)).status_code == 200
    assert _get(client, at="no-es-fecha").status_code == 400


# ------------------------------------------------------------------ traslapes
def test_overlapping_booking_excludes_pipa_and_blocks_direct_order(client, clock):
    pid = _pid(client, "Hidrolimpia Santa Cruz")           # Lun–Vie 09–17
    assert _direct(client, pid, iso(9, 11)).status_code == 201     # mié 11:00 -> ventana 11:00–13:00
    assert "Hidrolimpia Santa Cruz" not in _names(client, at=iso(9, 11, 30))
    assert "Hidrolimpia Santa Cruz" not in _names(client, at=iso(9, 9, 30))     # 9:30–11:30 se traslapa
    assert "Hidrolimpia Santa Cruz" in _names(client, at=iso(9, 13))            # justo al terminar
    assert "Hidrolimpia Santa Cruz" in _names(client, at=iso(9, 9))             # 9:00–11:00
    for when in (iso(9, 11), iso(9, 12, 30), iso(9, 10)):
        r = _direct(client, pid, when)
        assert r.status_code == 409 and _code(r) == "provider_busy", when
        assert "otro horario" in r.get_json()["message"]
    assert _direct(client, pid, iso(9, 13)).status_code == 201     # sin traslape


def test_asap_busy_blocks_second_asap_and_quotes(client, clock):
    pid = _pid(client, "Pipas Don Beto")
    assert "Pipas Don Beto" in _names(client)
    assert _direct(client, pid).status_code == 201
    assert "Pipas Don Beto" not in _names(client)
    r = _direct(client, pid)
    assert r.status_code == 409 and _code(r) == "provider_busy"
    assert _direct(client, pid, iso(8, 13, 30)).status_code == 409          # dentro de las 2 h
    clock.t += 2 * 3600 + 60                                               # ya terminó la ventana
    assert "Pipas Don Beto" in _names(client)


def test_targeted_offer_to_busy_pipa_is_409(client, clock):
    pid = _pid(client, "Hidrolimpia Santa Cruz")
    assert _direct(client, pid, iso(9, 11)).status_code == 201
    q = next(x for x in _get(client, at=iso(9, 14)).get_json()["quotes"] if x["provider_id"] == pid)
    body = {"liters": 2500, "lat": IZTA[0], "lng": IZTA[1], "offer_total": q["total"], "provider_id": pid}
    r = client.post("/api/orders/bid", json={**body, "scheduled_at": iso(9, 12)}, headers=LUPITA)
    assert r.status_code == 409 and _code(r) == "provider_busy"
    ok = client.post("/api/orders/bid", json={**body, "scheduled_at": iso(9, 14)}, headers=LUPITA)
    assert ok.status_code == 201, ok.get_json()
    # la oferta dirigida aún espera respuesta: una solicitud pendiente no aparta a la pipa
    assert "Hidrolimpia Santa Cruz" in _names(client, at=iso(9, 15))


# ------------------------------------------------------------------ oferta a todas
def test_open_to_all_simulated_pipas_respect_hours_at_scheduled_time(client, clock):
    r = client.post("/api/orders/bid", json={
        "liters": 2500, "lat": IZTA[0], "lng": IZTA[1], "offer_total": 2500,
        "scheduled_at": iso(8, 20)}, headers=LUPITA)            # hoy 20:00: Hidrolimpia ya cerró
    assert r.status_code == 201, r.get_json()
    oid = r.get_json()["id"]
    clock.t += 120
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    names = {x["provider"]["name"] for x in b["bids"]}
    assert names and "Hidrolimpia Santa Cruz" not in names


# ------------------------------------------------------------------ solo bloquean las entregas comprometidas
def _real(client, name):
    pid = _pid(client, name)
    _sql("UPDATE providers SET clerk_user_id = %s WHERE id = %s", (f"user_real_{pid}", pid))
    return pid, as_user(f"user_real_{pid}")


def _accept_body(r):
    return {"version": r.get_json()["version"], "accept_contract": True}


def test_pending_request_does_not_block_but_accepted_does(client, clock):
    pid, REAL = _real(client, "Hidrolimpia Santa Cruz")
    first = _direct(client, pid, iso(9, 11))                  # la pipa real aún no responde
    assert first.status_code == 201
    assert first.get_json()["provider_response"] == "pending"
    # pendiente: no aparta a la pipa ni impide otra solicitud en la misma hora
    assert "Hidrolimpia Santa Cruz" in _names(client, at=iso(9, 11, 30))
    second = _direct(client, pid, iso(9, 12))
    assert second.status_code == 201, second.get_json()
    # el pipero acepta la primera: ahora sí queda comprometida
    ok = client.post(f"/api/provider/orders/{first.get_json()['id']}/accept",
                     json=_accept_body(first), headers=REAL)
    assert ok.status_code == 200, ok.get_json()
    assert "Hidrolimpia Santa Cruz" not in _names(client, at=iso(9, 11, 30))
    assert "Hidrolimpia Santa Cruz" in _names(client, at=iso(9, 13))
    # aceptar la segunda (traslapa con la comprometida) -> 409 provider_busy
    bad = client.post(f"/api/provider/orders/{second.get_json()['id']}/accept",
                      json=_accept_body(second), headers=REAL)
    assert bad.status_code == 409 and _code(bad) == "provider_busy"


def test_pending_asap_request_does_not_hide_pipa_and_fleet_shows_it_available(client, clock):
    pid, REAL = _real(client, "Agua Express Ermita")
    assert _direct(client, pid).status_code == 201            # ASAP pendiente
    assert "Agua Express Ermita" in _names(client)
    truck = next(t for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"] if t["id"] == pid)
    assert truck["status"] == "disponible"


def test_fleet_shows_ocupada_with_committed_booking(client, clock):
    pid = _pid(client, "Pipas Don Beto")
    assert _direct(client, pid).status_code == 201            # simulada: acepta sola -> comprometida
    truck = next(t for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"] if t["id"] == pid)
    assert truck["status"] == "ocupada"
