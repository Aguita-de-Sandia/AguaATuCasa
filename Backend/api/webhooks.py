"""Webhook de pey (sin autenticación de usuario: se autentica con la firma Standard Webhooks)."""

import json
import logging

from flask import Blueprint, jsonify, request
from standardwebhooks.webhooks import Webhook, WebhookVerificationError

from core import config
from services import codi_service

log = logging.getLogger(__name__)
bp = Blueprint("webhooks", __name__)


@bp.post("/api/webhooks/pey")
def pey_webhook():
    secret = config.pey_webhook_secret()
    if not secret:
        return jsonify({"error": "webhook_not_configured", "message": "Falta PEY_WEBHOOK_SECRET"}), 503
    raw = request.get_data(as_text=True)  # cuerpo crudo: la firma no sirve sobre JSON re-serializado
    headers = {k.lower(): v for k, v in request.headers.items()}
    try:
        Webhook(secret).verify(raw, headers)
    except WebhookVerificationError:
        return jsonify({"error": "invalid_signature", "message": "Firma inválida"}), 400
    except Exception:  # secreto mal formado (no es base64), etc.
        log.error("PEY_WEBHOOK_SECRET inválido o error al verificar la firma")
        return jsonify({"error": "webhook_not_configured", "message": "Secreto de webhook inválido"}), 503
    try:
        event = json.loads(raw)
    except ValueError:
        return jsonify({"error": "invalid_body", "message": "Cuerpo no es JSON"}), 400
    if not isinstance(event, dict):
        return jsonify({"error": "invalid_body", "message": "Cuerpo no es un objeto"}), 400

    try:
        result = codi_service.handle_webhook(headers["webhook-id"], event)
    except Exception:
        # Toda la transacción se revirtió: no se confirma el evento y pey lo reintentará.
        log.exception("Falló el procesamiento del webhook de pey (tipo %s)", event.get("type"))
        return jsonify({"error": "webhook_failed", "message": "No se pudo procesar el evento"}), 500
    return jsonify({"ok": True, **result}), 200
