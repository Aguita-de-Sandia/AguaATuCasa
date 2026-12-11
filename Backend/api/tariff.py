"""Tarifas del pipero: lo que él fija y lo que el agente recomienda (API_V2.md §6)."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_provider
from core.db import get_conn
from services import tariff_service

bp = Blueprint("tariff", __name__)


def _body() -> dict:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _view(conn, p, draft=None):
    tariff = tariff_service.tariff_view(p)
    draft = draft or {k: tariff[k] for k in ("price_per_1000", "price_per_km", "fixed_fee",
                                             "min_total", "weather_auto")}
    return {"tariff": tariff, "advice": tariff_service.advise(conn, p, draft)}


@bp.get("/api/provider/tariff")
@require_provider
def get_tariff():
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        return jsonify(_view(conn, p))


@bp.put("/api/provider/tariff")
@require_provider
def put_tariff():
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s FOR UPDATE", (g.provider["id"],)).fetchone()
        draft = tariff_service.parse_tariff(_body(), p)
        p = tariff_service.save_tariff(conn, p, draft)
        return jsonify(_view(conn, p))


@bp.post("/api/provider/tariff/advice")
@require_provider
def tariff_advice():
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        draft = tariff_service.parse_tariff(_body(), p)
        return jsonify(tariff_service.advise(conn, p, draft))
