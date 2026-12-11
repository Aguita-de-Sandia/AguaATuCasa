"""Usuario actual y catálogo de proveedores (capa HTTP)."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_user
from services import profile_service

bp = Blueprint("me", __name__)


@bp.get("/api/me")
@require_user
def me():
    return jsonify(profile_service.get_me(g.household, g.user_id))


@bp.post("/api/me/role")
@require_user
def set_role():
    body = request.get_json(silent=True) or {}
    return jsonify(profile_service.set_role(g.household, g.user_id, body))


@bp.get("/api/providers")
def list_providers():
    return jsonify(profile_service.list_providers(request.args.get("zone")))
