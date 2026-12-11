"""Reportes de los clientes y reputación de la pipa (API_V2.md §8)."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_client, require_provider
from core.db import get_conn
from repositories.orders_repo import lock_order
from services import report_service, reputation_service

bp = Blueprint("reports", __name__)


@bp.post("/api/orders/<int:order_id>/report")
@require_client
def report_order(order_id):
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        out = report_service.create_report(conn, order, g.household["id"], body.get("category"),
                                           body.get("description"))
    return jsonify(out), 201


@bp.get("/api/provider/reputation")
@require_provider
def my_reputation():
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        return jsonify(reputation_service.summary(conn, p))
