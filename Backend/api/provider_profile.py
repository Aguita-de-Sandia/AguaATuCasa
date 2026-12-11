"""Perfil del pipero para la pantalla «Cuenta» (API_V7.md)."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_onboarded_provider
from core.db import get_conn
from services import provider_profile_service as svc

bp = Blueprint("provider_profile", __name__)


@bp.get("/api/provider/profile")
@require_onboarded_provider
def get_profile():
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        return jsonify(svc.get_profile(conn, p))


@bp.patch("/api/provider/profile")
@require_onboarded_provider
def patch_profile():
    body = request.get_json(silent=True)
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s FOR UPDATE", (g.provider["id"],)).fetchone()
        p = svc.update_profile(conn, p, body if isinstance(body, dict) else {})
        return jsonify(svc.get_profile(conn, p))
