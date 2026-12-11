"""Clima y factor de precio (API_V2.md §0). Solo ajusta el agua cuando la pipa tiene weather_auto.

El reloj (`fleet_logic.now`) y el traído de datos (`fetcher`) son reemplazables para las pruebas.
"""

from datetime import datetime

from clients import weather_client
from services import fleet_logic as fleet

CDMX = (19.4326, -99.1332)
TTL_S = 30 * 60
FAIL_TTL_S = 5 * 60       # si el servicio falla no se le insiste en cada petición
MIN_PCT, MAX_PCT = -5.0, 10.0

# Reemplazable en pruebas: fetcher(lat, lng) -> {temp_max, rain_mm, rain_prob} | None
fetcher = weather_client.fetch
_cache: dict = {}


def reset_cache() -> None:
    _cache.clear()


def _pct(x: float):
    return int(x) if float(x).is_integer() else round(float(x), 1)


def compute(temp_max, rain_mm, rain_prob, month: int, source: str = "open-meteo") -> dict:
    """Reglas puras del factor de clima. Devuelve el objeto Weather."""
    adjustments = []  # (nombre, %)
    if temp_max is not None:
        if temp_max >= 30:
            adjustments.append(("Ola de calor", 8))
        elif temp_max >= 27:
            adjustments.append(("Calor", 4))
    if (rain_mm is not None and rain_mm >= 10) or (rain_prob is not None and rain_prob >= 70):
        adjustments.append(("Lluvias: baja la demanda", -4))
    if 3 <= month <= 5 and source != "none":
        adjustments.append(("Temporada de estiaje", 3))
    raw = sum(a[1] for a in adjustments)
    pct = max(MIN_PCT, min(MAX_PCT, float(raw)))
    names = [a[0] for a in adjustments]
    label = "Clima normal" if pct == 0 else f"{', '.join(names)} · {pct:+g} %"
    return {
        "factor": round(1 + pct / 100, 4), "pct": _pct(pct), "label": label,
        "reasons": [f"{n} ({p:+d} %)" for n, p in adjustments],
        "temp_max": temp_max, "rain_mm": rain_mm, "rain_prob": rain_prob, "source": source,
    }


def none_weather() -> dict:
    return {"factor": 1, "pct": 0, "label": "Clima normal", "reasons": [], "temp_max": None,
            "rain_mm": None, "rain_prob": None, "source": "none"}


def fixed_price(weather: dict) -> dict:
    """Lo que ve el cliente de una pipa con weather_auto = false."""
    return {**weather, "factor": 1, "pct": 0, "label": "Precio fijo", "reasons": []}


def for_provider(weather: dict, prov) -> dict:
    return weather if prov is None or prov.get("weather_auto", True) else fixed_price(weather)


def get_weather(lat=None, lng=None, *, fetch=None, now=None) -> dict:
    """Clima del punto (lat/lng redondeados a 1 decimal, caché de 30 min). Nunca lanza."""
    lat = CDMX[0] if lat is None else float(lat)
    lng = CDMX[1] if lng is None else float(lng)
    t = fleet.now() if now is None else now
    key = (round(lat, 1), round(lng, 1))
    hit = _cache.get(key)
    if hit and hit[0] > t:
        return hit[1]
    try:
        data = (fetch or fetcher)(key[0], key[1])
    except Exception:
        data = None
    if not data:
        w, ttl = none_weather(), FAIL_TTL_S
    else:
        month = datetime.fromtimestamp(t, fleet.MX_TZ).month
        w = compute(data.get("temp_max"), data.get("rain_mm"), data.get("rain_prob"), month)
        ttl = TTL_S
    _cache[key] = (t + ttl, w)
    return w
