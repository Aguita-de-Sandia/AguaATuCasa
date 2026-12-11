"""Cliente de geocodificación inversa de OpenStreetMap Nominatim (sin API key).

Política de uso de Nominatim: User-Agent genérico (sin datos personales), máx. 1 petición
por segundo y caché. Timeout de 4 s; nunca lanza excepciones.
"""

import logging
import threading
import time

import requests

URL = "https://nominatim.openstreetmap.org/reverse"
USER_AGENT = "AguaEnTuCasa/1.0"
TIMEOUT_S = 4
MIN_INTERVAL_S = 1.0
log = logging.getLogger(__name__)

_lock = threading.Lock()
_last_call = 0.0


def _throttle() -> None:
    """Espera lo necesario para no pasar de 1 petición por segundo (global)."""
    global _last_call
    wait = MIN_INTERVAL_S - (time.monotonic() - _last_call)
    if wait > 0:
        time.sleep(wait)
    _last_call = time.monotonic()


def reverse(lat: float, lng: float) -> dict | None:
    """Respuesta cruda de Nominatim (jsonv2) o None si no hay resultado o el servicio falla."""
    try:
        with _lock:
            _throttle()
            resp = requests.get(
                URL,
                params={
                    "format": "jsonv2", "lat": f"{lat:.6f}", "lon": f"{lng:.6f}",
                    "accept-language": "es", "addressdetails": 1,
                },
                headers={"User-Agent": USER_AGENT},
                timeout=TIMEOUT_S,
            )
        resp.raise_for_status()
        data = resp.json()
        if not isinstance(data, dict) or data.get("error") or not isinstance(data.get("address"), dict):
            return None
        return data
    except Exception as exc:  # red, timeout, JSON inválido...
        log.warning("Nominatim falló: %s", exc)
        return None
