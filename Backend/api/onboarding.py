"""Alta de pipero (onboarding obligatorio). Lógica en services/onboarding_service.py (API_V6.md)."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_provider
from core.db import get_conn
from services import bank_account_service, onboarding_service as svc

bp = Blueprint("onboarding", __name__)


def _body() -> dict:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _fresh(conn):
    return conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()


def _state(p):
    bank = bank_account_service.get_status(p) if p.get("pey_bank_account_id") else None
    return svc.state(p, g.household, bank)


@bp.get("/api/provider/onboarding")
@require_provider
def get_onboarding():
    with get_conn() as conn:
        p = _fresh(conn)
    return jsonify(_state(p))


@bp.put("/api/provider/onboarding/<step>")
@require_provider
def put_step(step):
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s FOR UPDATE", (g.provider["id"],)).fetchone()
        p = svc.save_step(conn, p, g.household, step, _body())
    return jsonify(_state(p))


@bp.post("/api/provider/onboarding/finish")
@require_provider
def finish():
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s FOR UPDATE", (g.provider["id"],)).fetchone()
        p = svc.finish(conn, p)
    return jsonify(_state(p))


@bp.post("/api/provider/onboarding/tariff-recommendation")
@require_provider
def tariff_recommendation():
    body = _body()
    with get_conn() as conn:
        p = _fresh(conn)
        return jsonify(svc.recommend(conn, p, body.get("goal") or "competitivo", body.get("current_price")))


@bp.post("/api/provider/tariff/simulate")
@require_provider
def simulate():
    with get_conn() as conn:
        p = _fresh(conn)
    return jsonify(svc.simulate(p, _body()))
