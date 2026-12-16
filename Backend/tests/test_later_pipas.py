"""Pipas fuera de horario que sí se pueden elegir para una entrega agendada: next_open,
/api/quotes?include_later=1, pedido directo agendado y oferta dirigida a una pipa simulada."""

from datetime import datetime, timedelta

from services import fleet_logic as fleet
from test_v2 import IZTA, LUPITA, T0, clock  # noqa: F401


def mx(y, mo, d, h=0, mi=0):
    return datetime(y, mo, d, h, mi, tzinfo=fleet.MX_TZ).timestamp()


# ------------------------------------------------------------------ next_open
def test_next_open_when_already_open():
    t = mx(2026, 12, 8, 12)
    assert fleet.next_open("Lun–Sáb", "07:00–18:00", t) == t


def test_next_open_before_open_today():
    assert fleet.next_open("Lun–Sáb", "07:00–18:00", mx(2026, 12, 8, 6)) == mx(2026, 12, 8, 7)


def test_next_open_after_close_goes_to_next_working_day():
    assert fleet.next_open("Lun–Sáb", "07:00–18:00", mx(2026, 12, 8, 19)) == mx(2026, 12, 9, 7)
    # viernes tarde, Lun–Vie: abre el lunes
    assert fleet.next_open("Lun–Vie", "09:00–17:00", mx(2026, 12, 11, 18)) == mx(2026, 12, 14, 9)


def test_next_open_weekend_and_closed_day():
    assert fleet.next_open("Lun–Vie", "09:00–17:00", mx(2026, 12, 12, 12)) == mx(2026, 12, 14, 9)  # sábado
    assert fleet.next_open("Mar–Dom", "19:00–23:00", mx(2026, 12, 7, 12)) == mx(2026, 12, 8, 19)   # lunes
    assert fleet.next_open("Mar–Dom", "19:00–23:00", mx(2026, 12, 8, 23, 30)) == mx(2026, 12, 9, 19)


def test_next_open_overnight_and_no_hours():
    assert fleet.next_open("Lun–Dom", "22:00–06:00", mx(2026, 12, 8, 12)) == mx(2026, 12, 8, 22)
    assert fleet.next_open("Lun–Vie", None, mx(2026, 12, 12, 12)) == mx(2026, 12, 14, 0)


# ------------------------------------------------------------------ cotizaciones
def _quotes(client, **q):
    extra = "".join(f"&{k}={v}" for k, v in q.items())
    r = client.get(f"/api/quotes?lat={IZTA[0]}&lng={IZTA[1]}&liters=2500{extra}", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    return r.get_json()["quotes"]


def test_quotes_include_later_only_when_asked(client, clock):
    base = _quotes(client)
    assert "Pipas Nueva Era" not in [q["name"] for q in base]
    assert all(q["available_today"] and q["open_now"] and q["next_open_at"] is None for q in base)

    qs = _quotes(client, include_later=1)
    by = {q["name"]: q for q in qs}
    ne = by["Pipas Nueva Era"]                       # Mar–Dom 19:00–23:00, hoy martes 12:00
    assert ne["open_now"] is False and ne["available_today"] is True
    assert datetime.fromisoformat(ne["next_open_at"]).timestamp() == mx(2026, 12, 8, 19)
    assert {q["name"] for q in base} <= set(by)
    assert all(by[q["name"]]["open_now"] for q in base)


def test_quotes_later_other_day(client, clock):
    clock.t = mx(2026, 12, 12, 12)                    # sábado: Hidrolimpia (Lun–Vie) cierra
    by = {q["name"]: q for q in _quotes(client, include_later=1)}
    hs = by["Hidrolimpia Santa Cruz"]
    assert hs["available_today"] is False
    assert datetime.fromisoformat(hs["next_open_at"]).timestamp() == mx(2026, 12, 14, 9)


# ------------------------------------------------------------------ pedido directo agendado
def _pid(client, name):
    return next(t["id"] for t in client.get("/api/fleet", headers=LUPITA).get_json()["trucks"]
                if t["name"] == name)


def _direct(client, pid, sched=None):
    body = {"provider_id": pid, "liters": 2500, "lat": IZTA[0], "lng": IZTA[1]}
    if sched:
        body["scheduled_at"] = sched
    return client.post("/api/orders/direct", json=body, headers=LUPITA)


def test_direct_to_later_pipa_is_scheduled_at_next_open(client, clock):
    pid = _pid(client, "Pipas Nueva Era")
    q = next(q for q in _quotes(client, include_later=1) if q["provider_id"] == pid)
    assert _direct(client, pid).status_code == 409                       # sin agendar: no
    early = datetime.fromtimestamp(mx(2026, 12, 8, 15), fleet.MX_TZ).isoformat()
    assert _direct(client, pid, early).status_code == 409                # antes de que abra
    r = _direct(client, pid, q["next_open_at"])
    assert r.status_code == 201, r.get_json()
    o = r.get_json()
    assert datetime.fromisoformat(o["scheduled_at"]).timestamp() == mx(2026, 12, 8, 19)
    assert o["delivery_mode"] == "scheduled" if "delivery_mode" in o else True


# ------------------------------------------------------------------ oferta dirigida
def test_targeted_offer_to_later_simulated_pipa_gets_answer(client, clock):
    pid = _pid(client, "Pipas Nueva Era")
    q = next(q for q in _quotes(client, include_later=1) if q["provider_id"] == pid)
    r = client.post("/api/orders/bid", json={
        "liters": 2500, "lat": IZTA[0], "lng": IZTA[1], "offer_total": q["total"],
        "provider_id": pid, "scheduled_at": q["next_open_at"]}, headers=LUPITA)
    assert r.status_code == 201, r.get_json()
    oid = r.get_json()["id"]
    clock.t += 60
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert [x["provider"]["id"] for x in b["bids"]] == [pid]
    assert b["bids"][0]["kind"] == "accept" and b["pending"] == 0
    got = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert datetime.fromisoformat(got["scheduled_at"]).timestamp() == mx(2026, 12, 8, 19)
    # a una hora en que no atiende: rechazado
    bad = client.post("/api/orders/bid", json={
        "liters": 2500, "lat": IZTA[0], "lng": IZTA[1], "offer_total": q["total"],
        "provider_id": pid, "scheduled_at": datetime.fromtimestamp(mx(2026, 12, 9, 3), fleet.MX_TZ).isoformat()},
        headers=LUPITA)
    assert bad.status_code == 409
