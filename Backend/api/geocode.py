"""Geocodificación inversa del punto de entrega (Nominatim, con caché). Requiere sesión."""

from flask import Blueprint, jsonify, request

from api.fleet import _coord
from core.auth import require_user
from core.errors import ApiError
from services import geocode_service

bp = Blueprint("geocode", __name__)


@bp.get("/api/geocode/reverse")
@require_user
def reverse_geocode():
    lat = _coord(request.args.get("lat"), "lat", -90, 90)
    lng = _coord(request.args.get("lng"), "lng", -180, 180)
    found = geocode_service.reverse(lat, lng)
    if found is None:
        raise ApiError(404, "not_found", "No encontramos una dirección para ese punto")
    return jsonify(found)
