"""Cliente de búsqueda de direcciones de Photon (komoot), pensado para escribir-y-sugerir.

Nominatim prohíbe el autocompletado en su política de uso; Photon sí está diseñado para eso.
User-Agent genérico (sin datos personales), timeout de 4 s, límite global de 5 peticiones por
segundo (si se excede, se omite la búsqueda) y nunca lanza excepciones.
"""

import logging
import threading
import time
from collections import deque

import requests

URL = "https://photon.komoot.io/api/"
USER_AGENT = "AguaEnTuCasa/1.0"
TIMEOUT_S = 4
MAX_PER_SECOND = 5
LIMIT = 6
# Caja de México: oeste,sur,este,norte
BBOX = "-118.6,14.3,-86.5,32.8"
log = logging.getLogger(__name__)

_lock = threading.Lock()
_calls: deque = deque()


def reset_limiter() -> None:
    with _lock:
        _calls.clear()


def _allow() -> bool:
    """Ventana deslizante de 1 s: True si cabe otra petición."""
    now = time.monotonic()
    with _lock:
        while _calls and now - _calls[0] >= 1.0:
            _calls.popleft()
        if len(_calls) >= MAX_PER_SECOND:
            return False
        _calls.append(now)
        return True


def search(q: str, lat: float | None = None, lng: float | None = None) -> list | None:
    """Features crudas de Photon, o None si se omitió por límite o el servicio falló."""
    if not _allow():
        log.info("Photon omitido: límite de %s/s", MAX_PER_SECOND)
        return None
    params: dict = {"q": q, "limit": LIMIT, "bbox": BBOX}
    if lat is not None and lng is not None:
        params["lat"] = f"{lat:.4f}"
        params["lon"] = f"{lng:.4f}"
    try:
        resp = requests.get(URL, params=params, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT_S)
        resp.raise_for_status()
        data = resp.json()
        feats = data.get("features") if isinstance(data, dict) else None
        return feats if isinstance(feats, list) else None
    except Exception as exc:  # red, timeout, JSON inválido...
        log.warning("Photon falló: %s", exc)
        return None
