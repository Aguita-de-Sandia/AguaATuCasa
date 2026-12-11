"""Clima del punto (Open-Meteo, con caché). Requiere sesión."""

import math

from flask import Blueprint, jsonify, request

from api.fleet import _coord
from core.auth import require_user
from services import weather_service

bp = Blueprint("weather", __name__)


@bp.get("/api/weather")
@require_user
def get_weather():
    lat, lng = request.args.get("lat"), request.args.get("lng")
    if lat in (None, "") and lng in (None, ""):
        return jsonify(weather_service.get_weather())
    return jsonify(weather_service.get_weather(_coord(lat, "lat", -90, 90), _coord(lng, "lng", -180, 180)))
