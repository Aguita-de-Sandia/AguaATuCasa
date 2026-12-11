"""Ganancias, comisión e impuestos del pipero (API_V2.md §9). Cálculo orientativo."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_provider
from core.db import get_conn
from core.errors import ApiError
from services import fleet_logic as fleet
from services import tax_service

bp = Blueprint("earnings", __name__)


@bp.get("/api/provider/earnings")
@require_provider
def provider_earnings():
    period = request.args.get("period", "week")
    if period not in ("week", "month"):
        raise ApiError(400, "invalid_period", "period debe ser 'week' o 'month'")
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        return jsonify(tax_service.earnings(conn, p, period, fleet.now()))
