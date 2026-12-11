"""Cuenta bancaria CoDi del proveedor (capa HTTP). Lógica en services/bank_account_service.py."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_provider
from services import bank_account_service

bp = Blueprint("bank_account", __name__)


@bp.post("/api/provider/bank-account")
@require_provider
def register_bank_account():
    body = request.get_json(silent=True)
    bank = bank_account_service.register(g.provider["id"], body if isinstance(body, dict) else {})
    return jsonify({"bank_account": bank})


@bp.get("/api/provider/bank-account")
@require_provider
def get_bank_account():
    return jsonify({"bank_account": bank_account_service.get_status(g.provider)})
