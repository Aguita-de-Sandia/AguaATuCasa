"""Cobro CoDi del miembro (capa HTTP). La lógica vive en services/codi_service.py."""

from flask import Blueprint, g, jsonify

from core.auth import require_client, require_user
from services import codi_service

bp = Blueprint("codi", __name__)


@bp.post("/api/orders/<int:order_id>/codi/charge")
@require_client
def create_charge(order_id):
    """Crea (o reusa) el QR CoDi de mi parte. 201 si es nuevo, 200 si se reusó uno vigente.

    No recibe monto: se toma de order_members.share.
    """
    body, status = codi_service.create_charge(g.household["id"], order_id)
    return jsonify(body), status


@bp.get("/api/orders/<int:order_id>/codi/charge")
@require_user
def get_charge(order_id):
    """Último cargo de mi parte (o null). Concilia con pey si pasaron más de 5 s."""
    return jsonify(codi_service.get_charge(g.household["id"], order_id))
