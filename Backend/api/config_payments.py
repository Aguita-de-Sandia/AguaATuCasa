"""Configuración pública de pagos (aviso del modo demo)."""

from flask import Blueprint, jsonify

from core import config
from core.utils import num

bp = Blueprint("config_payments", __name__)


@bp.get("/api/config/payments")
def payments_config():
    cap = config.demo_charge_cap()
    return jsonify({
        "demo": cap is not None,
        "cap": num(cap) if cap is not None else None,
        "receiver_label": config.DEMO_RECEIVER_LABEL if cap is not None else None,
        "message": config.demo_message(cap) if cap is not None else None,
    })
