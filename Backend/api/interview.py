"""Entrevista del agente al piparo (GET/POST /api/provider/interview).

El estado vive en providers.interview (JSONB). Al terminar se guarda el precio que pidió el
piparo tal cual (con interview_done = true) y el agente responde con su consejo (Advice).
"""

import json

from flask import Blueprint, g, jsonify, request

from core.auth import require_provider
from core.db import get_conn
from core.errors import ApiError
from services import agent_service as agent
from services import fleet_logic as fleet
from services import tariff_service

bp = Blueprint("interview", __name__)


def _state_json(st: dict) -> dict:
    answers = st.get("answers") or {}
    nk = agent.next_key(answers)
    done = st.get("status") == "done"
    out = {
        "status": "done" if done else "in_progress",
        "next_key": None if done else nk,
        "question": None if done else agent.question_text(answers),
        "answers": answers,
        "messages": st.get("messages") or [],
    }
    if done:
        out["pricing"] = st.get("pricing")
    return out


def _load(prov: dict) -> dict:
    st = prov.get("interview")
    if isinstance(st, str):
        st = json.loads(st)
    if not st:
        st = {"status": "done" if prov.get("interview_done") else "in_progress",
              "answers": {}, "messages": [], "pricing": None}
    if st.get("status") == "done" and not st.get("pricing"):
        # Pipa sembrada: se muestra su tarifa vigente como resultado de la entrevista.
        st = {**st, "pricing": {
            "price_per_1000": float(prov.get("price_per_1000") or 0),
            "price_per_km": float(prov.get("price_per_km") or 0),
            "fixed_fee": float(prov.get("fixed_fee") or 0),
            "min_total": float(prov.get("min_total") or 0),
            "explanation": "Esta es tu tarifa vigente. Si cambiaron tus precios u horarios, "
                           "rehaz la entrevista y el agente la recalcula con el mercado de tu zona.",
        }}
    return st


@bp.get("/api/provider/interview")
@require_provider
def get_interview():
    return jsonify(_state_json(_load(g.provider)))


@bp.post("/api/provider/interview")
@require_provider
def post_interview():
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    message = body.get("message")
    if message is not None and not isinstance(message, str):
        raise ApiError(400, "invalid_message", "message debe ser texto")
    with get_conn() as conn:
        prov = conn.execute(
            "SELECT * FROM providers WHERE id = %s FOR UPDATE", (g.provider["id"],)
        ).fetchone()
        st = _load(prov)
        if body.get("reset"):
            st = {"status": "in_progress", "answers": {}, "messages": [], "pricing": None}
        elif prov["interview_done"] and st.get("status") == "done" and not message:
            # Pipa sembrada (entrevista hecha sin historial): se devuelve tal cual.
            return jsonify(_state_json(st))

        def advice(pricing, answers):
            # Consejo del agente sobre la tarifa que pidió (no la cambia).
            draft = {**{k: pricing[k] for k in ("price_per_1000", "price_per_km", "fixed_fee", "min_total")},
                     "weather_auto": prov["weather_auto"], "zone": answers.get("zone") or prov["zone"],
                     "capacity_l": answers.get("capacity_l") or prov["capacity_l"]}
            return tariff_service.advise(conn, prov, draft)

        new = agent.interview_turn(st, message, advice_fn=advice)
        if new["status"] == "done" and new.get("pricing") and not (st.get("status") == "done"):
            _persist(conn, prov, new)
        else:
            conn.execute("UPDATE providers SET interview = %s::jsonb WHERE id = %s",
                         (json.dumps(new), prov["id"]))
    return jsonify(_state_json(new))


def _persist(conn, prov, st) -> None:
    a, pr = st["answers"], st["pricing"]
    zone = a.get("zone") or prov["zone"]
    lat, lng = prov["base_lat"], prov["base_lng"]
    if lat is None or lng is None:
        lat, lng = fleet.zone_center(zone)
        # pequeño desfase por pipa para que no queden encimadas
        lat += ((prov["id"] * 37) % 20 - 10) * 0.0004
        lng += ((prov["id"] * 53) % 20 - 10) * 0.0004
    route = prov["route"] or fleet.generate_route(lat, lng, int(prov["id"]))
    period = prov["period_s"] or 300 + (prov["id"] * 97) % 600
    phase = prov["phase"] if prov["phase"] is not None else (prov["id"] * 0.137) % 1.0
    driver = prov["driver_name"] or g.household["name"]
    conn.execute(
        """UPDATE providers SET
               price_per_1000 = %s, price_per_km = %s, fixed_fee = %s, min_total = %s,
               years_active = %s, work_days = %s, work_hours = %s, capacity_l = %s, zone = %s,
               base_lat = %s, base_lng = %s, route = %s::jsonb, period_s = %s, phase = %s,
               driver_name = %s, interview_done = true, interview = %s::jsonb
         WHERE id = %s""",
        (pr["price_per_1000"], pr["price_per_km"], pr["fixed_fee"], pr["min_total"],
         a.get("years_active"), a.get("work_days"), a.get("work_hours"), a.get("capacity_l"), zone,
         lat, lng, json.dumps(route), period, phase, driver, json.dumps(st), prov["id"]),
    )
