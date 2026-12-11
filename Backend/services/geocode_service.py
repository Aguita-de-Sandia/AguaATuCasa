"""Geocodificación inversa: dirección corta estilo México a partir de Nominatim, con caché de 24 h.

El reloj (`fleet_logic.now`) y el traído de datos (`fetcher`) son reemplazables para las pruebas.
"""

import re

from clients import geocode_client
from services import fleet_logic as fleet

TTL_S = 24 * 3600
MAX_CACHE = 5000

# Reemplazable en pruebas: fetcher(lat, lng) -> respuesta cruda de Nominatim | None
fetcher = geocode_client.reverse
_cache: dict = {}



def _col(neighborhood: str) -> str:
    """'Col. X' sin repetir cuando el dato ya dice 'Colonia X' (OSM en CDMX)."""
    if not neighborhood:
        return ""
    if re.match(r"(?i)^(col\.?|colonia|barrio|fracc\.?|fraccionamiento|unidad|pueblo|ampliaci[oó]n)\b", neighborhood):
        return neighborhood
    return f"Col. {neighborhood}"

def reset_cache() -> None:
    _cache.clear()


def _first(addr: dict, *keys: str) -> str:
    for k in keys:
        v = addr.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
    return ""


def format_address(raw: dict | None) -> dict | None:
    """{address, street, number, neighborhood, borough, postcode} o None si no hay calle ni colonia."""
    addr = (raw or {}).get("address") or {}
    street = _first(addr, "road", "pedestrian", "footway", "residential", "path")
    number = _first(addr, "house_number")
    neighborhood = _first(addr, "neighbourhood", "suburb", "quarter", "residential_area")
    borough = _first(addr, "city_district", "borough", "municipality", "county", "city", "town")
    postcode = _first(addr, "postcode")
    if not street and not neighborhood:
        return None
    first = f"{street} {number}".strip() if street else ""
    parts = [first, _col(neighborhood), borough]
    seen, out = set(), []
    for p in parts:
        if p and p.lower() not in seen:
            seen.add(p.lower())
            out.append(p)
    return {
        "address": ", ".join(out)[:200], "street": street, "number": number,
        "neighborhood": neighborhood, "borough": borough, "postcode": postcode,
    }


def reverse(lat: float, lng: float, *, fetch=None, now=None) -> dict | None:
    """Dirección del punto (coords a 4 decimales ≈ 11 m, caché 24 h). None si no hay resultado.

    Los fallos no se guardan en caché: así un error de red pasajero no bloquea el punto un día.
    """
    t = fleet.now() if now is None else now
    key = (round(lat, 4), round(lng, 4))
    hit = _cache.get(key)
    if hit and hit[0] > t:
        return hit[1]
    try:
        raw = (fetch or fetcher)(key[0], key[1])
    except Exception:
        raw = None
    result = format_address(raw)
    if result is not None:
        if len(_cache) >= MAX_CACHE:
            _cache.clear()
        _cache[key] = (t + TTL_S, result)
    return result
