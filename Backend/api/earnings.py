"""Ganancias, comisión e impuestos del pipero (API_V2.md §9). Cálculo orientativo."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_provider
from core.db import get_conn
from core.errors import ApiError
from services import fleet_logic as fleet
from services import settlement_service, tax_service

bp = Blueprint("earnings", __name__)


@bp.get("/api/provider/earnings")
@require_provider
def provider_earnings():
    period = request.args.get("period", "week")
    if period not in ("week", "month"):
        raise ApiError(400, "invalid_period", "period debe ser 'week' o 'month'")
    with get_conn() as conn:
        settlement_service.close_weeks(conn, g.provider["id"], fleet.now())
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        return jsonify(tax_service.earnings(conn, p, period, fleet.now()))


@bp.get("/api/provider/settlements")
@require_provider
def provider_settlements():
    with get_conn() as conn:
        return jsonify(settlement_service.list_for_provider(conn, g.provider["id"], fleet.now()))


@bp.post("/api/provider/settlements/<int:settlement_id>/report")
@require_provider
def report_settlement(settlement_id):
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    with get_conn() as conn:
        return jsonify(settlement_service.report(conn, g.provider["id"], settlement_id,
                                                 body.get("reference"), fleet.now()))
