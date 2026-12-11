"""Geocodificación del punto de entrega: inversa (Nominatim) y búsqueda al escribir (Photon). Requiere sesión."""

from flask import Blueprint, jsonify, request

from api.fleet import _coord
from core.auth import require_user
from core.errors import ApiError
from services import geocode_search_service, geocode_service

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


def _opt_coord(name: str, lo: float, hi: float):
    raw = request.args.get(name)
    return None if raw in (None, "") else _coord(raw, name, lo, hi)


@bp.get("/api/geocode/search")
@require_user
def search_geocode():
    """Sugerencias de direcciones mexicanas para el autocompletado (lat/lng sesgan el resultado)."""
    q = request.args.get("q", "")
    lat = _opt_coord("lat", -90, 90)
    lng = _opt_coord("lng", -180, 180)
    if (lat is None) != (lng is None):
        lat = lng = None
    try:
        return jsonify(geocode_search_service.search(q, lat, lng))
    except geocode_search_service.Unavailable:
        # 503 (no [] vacío): así el cliente sabe que debe intentar el servicio público por su cuenta
        raise ApiError(503, "geocode_unavailable", "El buscador de direcciones no responde por ahora")
