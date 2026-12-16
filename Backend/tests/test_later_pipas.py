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


# ------------------------------------------------------------------ hora propuesta por el cliente
def _iso(y, mo, d, h, mi=0):
    return datetime.fromtimestamp(mx(y, mo, d, h, mi), fleet.MX_TZ).isoformat()


def _code(r):
    e = r.get_json()["error"]
    return e["code"] if isinstance(e, dict) else e


def test_direct_chosen_time_inside_hours_ok_outside_or_past_409(client, clock):
    pid = _pid(client, "Hidrolimpia Santa Cruz")             # Lun–Vie 09:00–17:00; hoy martes 12:00 (abierta)
    ok = _direct(client, pid, _iso(2026, 12, 9, 11, 30))      # miércoles 11:30, dentro de horario
    assert ok.status_code == 201, ok.get_json()
    o = ok.get_json()
    assert datetime.fromisoformat(o["scheduled_at"]).timestamp() == mx(2026, 12, 9, 11, 30)
    for when, code in ((_iso(2026, 12, 9, 18), "provider_unavailable"),      # después de cerrar
                       (_iso(2026, 12, 12, 11), "provider_unavailable"),     # sábado
                       (_iso(2026, 12, 20, 11), "scheduled_too_far")):       # a más de 7 días
        r = _direct(client, pid, when)
        assert r.status_code == 409 and _code(r) == code, (when, r.get_json())
    past = _direct(client, pid, _iso(2026, 12, 8, 11))                       # hace una hora
    assert past.status_code == 400 and _code(past) == "invalid_scheduled_at"


def test_direct_later_pipa_without_time_says_when_it_opens(client, clock):
    pid = _pid(client, "Pipas Nueva Era")
    r = _direct(client, pid)
    assert r.status_code == 409 and r.get_json()["error"]["details"]["next_open_at"]


def _bid(client, pid, offer, sched):
    return client.post("/api/orders/bid", json={
        "liters": 2500, "lat": IZTA[0], "lng": IZTA[1], "offer_total": offer,
        "provider_id": pid, "scheduled_at": sched}, headers=LUPITA)


def test_targeted_offer_counter_keeps_schedule(client, clock):
    pid = _pid(client, "Hidrolimpia Santa Cruz")
    clock.t = mx(2026, 12, 11, 18)                            # viernes tarde: abre el lunes 09:00
    q = next(q for q in _quotes(client, include_later=1) if q["provider_id"] == pid)
    opens = mx(2026, 12, 14, 9)
    assert datetime.fromisoformat(q["next_open_at"]).timestamp() == opens
    offer = round(q["total"] * 0.8, 2)                        # entre 70 y 92 %: contraoferta
    r = _bid(client, pid, offer, q["next_open_at"])
    assert r.status_code == 201, r.get_json()
    oid = r.get_json()["id"]
    assert _bid(client, pid, offer, _iso(2026, 12, 11, 17)).status_code == 400      # pasado
    assert _bid(client, pid, offer, _iso(2026, 12, 13, 12)).status_code == 409      # domingo
    clock.t += 60
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert [x["kind"] for x in b["bids"]] == ["counter"]
    o = client.post(f"/api/orders/{oid}/bids/{b['bids'][0]['id']}/choose", headers=LUPITA)
    assert o.status_code == 200, o.get_json()
    o = o.get_json()
    assert datetime.fromisoformat(o["scheduled_at"]).timestamp() == opens
    assert o["delivery_mode"] == "scheduled" and o["mode"] == "bid"
    acc = client.post(f"/api/orders/{oid}/accept", json={"version": o["version"], "accept_contract": True},
                      headers=LUPITA)
    assert acc.status_code == 200, acc.get_json()
    got = acc.get_json()
    assert datetime.fromisoformat(got["scheduled_at"]).timestamp() == opens
    assert got["delivery_mode"] == "scheduled"


def test_open_to_all_keeps_schedule(client, clock):
    pid = _pid(client, "Hidrolimpia Santa Cruz")
    when = _iso(2026, 12, 9, 10)
    oid = _bid(client, pid, 1500, when).get_json()["id"]
    r = client.post(f"/api/orders/{oid}/open-to-all", headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    assert datetime.fromisoformat(r.get_json()["scheduled_at"]).timestamp() == mx(2026, 12, 9, 10)
    clock.t += 60
    b = client.get(f"/api/orders/{oid}/bids", headers=LUPITA).get_json()
    assert b["bids"]
    got = client.get(f"/api/orders/{oid}", headers=LUPITA).get_json()
    assert datetime.fromisoformat(got["scheduled_at"]).timestamp() == mx(2026, 12, 9, 10)


def test_quotes_include_open_windows_for_proposing_a_time(client, clock):
    by = {q["name"]: q for q in _quotes(client, include_later=1)}
    ws = by["Hidrolimpia Santa Cruz"]["open_windows"]          # Lun–Vie 09:00–17:00, hoy martes 12:00
    parse = lambda iso: datetime.fromisoformat(iso).timestamp()   # noqa: E731
    assert parse(ws[0]["start"]) == mx(2026, 12, 8, 12, 30) and parse(ws[0]["end"]) == mx(2026, 12, 8, 17)
    assert parse(ws[1]["start"]) == mx(2026, 12, 9, 9) and parse(ws[1]["end"]) == mx(2026, 12, 9, 17)
    assert all(parse(w["end"]) <= clock.t + 7 * 86400 + 1800 for w in ws)
    assert all(fleet.is_open("Lun–Vie", "09:00–17:00", parse(w["start"])) for w in ws)
    assert not any(datetime.fromtimestamp(parse(w["start"]), fleet.MX_TZ).weekday() > 4 for w in ws)
    assert "open_windows" not in _quotes(client)[0]
