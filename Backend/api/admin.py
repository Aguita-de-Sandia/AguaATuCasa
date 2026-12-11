"""Soporte: revisión de reportes. Solo existe si ADMIN_TOKEN está definido (si no, 404)."""

import hmac
from functools import wraps

from flask import Blueprint, jsonify, request

from core import config
from core.db import get_conn
from core.errors import ApiError
from services import fleet_logic as fleet
from services import report_service, settlement_service

bp = Blueprint("admin", __name__)


def require_admin(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        token = config.admin_token()
        if not token:
            raise ApiError(404, "not_found", "Ruta no encontrada")
        sent = request.headers.get("X-Admin-Token", "")
        if not hmac.compare_digest(sent.encode(), token.encode()):
            raise ApiError(401, "invalid_admin_token", "Token de administración inválido")
        return fn(*args, **kwargs)

    return wrapper


@bp.get("/api/admin/reports")
@require_admin
def list_reports():
    with get_conn() as conn:
        return jsonify({"reports": report_service.list_reports(conn, request.args.get("status"))})


@bp.post("/api/admin/reports/<int:report_id>/resolve")
@require_admin
def resolve_report(report_id):
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    with get_conn() as conn:
        return jsonify(report_service.resolve(conn, report_id, body.get("status"), body.get("note")))


@bp.get("/api/admin/settlements")
@require_admin
def list_settlements():
    with get_conn() as conn:
        return jsonify({"settlements": settlement_service.list_all(conn, request.args.get("status"))})


@bp.post("/api/admin/settlements/<int:settlement_id>/verify")
@require_admin
def verify_settlement(settlement_id):
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    with get_conn() as conn:
        return jsonify(settlement_service.verify(conn, settlement_id, body.get("paid"), fleet.now()))


@bp.post("/api/admin/settlements/<int:settlement_id>/waive")
@require_admin
def waive_settlement(settlement_id):
    with get_conn() as conn:
        return jsonify(settlement_service.waive(conn, settlement_id, fleet.now()))
