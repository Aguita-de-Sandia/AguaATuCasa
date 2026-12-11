"""Cliente de Open-Meteo (sin API key). Timeout de 3 s; nunca lanza excepciones."""

import logging

import requests

URL = "https://api.open-meteo.com/v1/forecast"
TIMEOUT_S = 3
log = logging.getLogger(__name__)


def _first(daily: dict, key: str):
    vals = daily.get(key)
    if isinstance(vals, list) and vals and isinstance(vals[0], (int, float)) \
            and not isinstance(vals[0], bool):
        return float(vals[0])
    return None


def fetch(lat: float, lng: float) -> dict | None:
    """Pronóstico de hoy: {temp_max, rain_mm, rain_prob}. None si el servicio falla."""
    try:
        resp = requests.get(
            URL,
            params={
                "latitude": lat, "longitude": lng,
                "daily": "temperature_2m_max,precipitation_sum,precipitation_probability_max",
                "timezone": "America/Mexico_City", "forecast_days": 1,
            },
            timeout=TIMEOUT_S,
        )
        resp.raise_for_status()
        daily = (resp.json() or {}).get("daily") or {}
        out = {
            "temp_max": _first(daily, "temperature_2m_max"),
            "rain_mm": _first(daily, "precipitation_sum"),
            "rain_prob": _first(daily, "precipitation_probability_max"),
        }
        if all(v is None for v in out.values()):
            return None
        return out
    except Exception as exc:  # red, timeout, JSON inválido...
        log.warning("Open-Meteo falló: %s", exc)
        return None
