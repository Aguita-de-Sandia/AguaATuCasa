"""Búsqueda de direcciones mexicanas mientras se escribe (Photon), con caché de 24 h.

El reloj (`fleet_logic.now`) y el traído de datos (`fetcher`) son reemplazables para las pruebas.
"""

import re

from clients import photon_client
from services import fleet_logic as fleet

TTL_S = 24 * 3600
MAX_CACHE = 5000
MIN_CHARS = 3
MAX_CHARS = 120

# Reemplazable en pruebas: fetcher(q, lat, lng) -> lista de features crudas | None
fetcher = photon_client.search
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


def _s(props: dict, *keys: str) -> str:
    for k in keys:
        v = props.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
    return ""


def format_feature(feat) -> dict | None:
    """Una sugerencia {label, street, number, ...lat, lng} o None si no es de México o no sirve."""
    if not isinstance(feat, dict):
        return None
    props = feat.get("properties") or {}
    coords = (feat.get("geometry") or {}).get("coordinates") or []
    if (props.get("countrycode") or "").upper() != "MX" or len(coords) < 2:
        return None
    try:
        lng, lat = float(coords[0]), float(coords[1])
    except (TypeError, ValueError):
        return None
    street = _s(props, "street")
    number = _s(props, "housenumber")
    if not street and (props.get("osm_key") == "highway" or props.get("type") == "street"):
        street = _s(props, "name")
    neighborhood = _s(props, "locality") or (_s(props, "district") if _s(props, "county", "city") else "")
    borough = _s(props, "district", "county", "city") if _s(props, "locality") else _s(props, "county", "city")
    state = _s(props, "state")
    postcode = _s(props, "postcode")
    name = _s(props, "name")
    first = f"{street} {number}".strip() if street else name
    if not first and not neighborhood:
        return None
    parts = [first, _col(neighborhood), borough, state]
    seen, out = set(), []
    for p in parts:
        if p and p.lower() not in seen:
            seen.add(p.lower())
            out.append(p)
    return {
        "label": ", ".join(out)[:200], "street": street or name, "number": number,
        "neighborhood": neighborhood, "borough": borough, "state": state, "postcode": postcode,
        "lat": round(lat, 6), "lng": round(lng, 6),
    }


def search(q: str, lat: float | None = None, lng: float | None = None, *, fetch=None, now=None) -> list:
    """Hasta 6 sugerencias (caché 24 h por texto + sesgo redondeado a 0.1°). [] si no hay o falla."""
    q = " ".join((q or "").split())[:MAX_CHARS]
    if len(q) < MIN_CHARS:
        return []
    t = fleet.now() if now is None else now
    bias = (round(lat, 1), round(lng, 1)) if lat is not None and lng is not None else None
    key = (q.lower(), bias)
    hit = _cache.get(key)
    if hit and hit[0] > t:
        return hit[1]
    try:
        raw = (fetch or fetcher)(q, lat, lng)
    except Exception:
        raw = None
    if raw is None:  # fallo u omisión por límite: no se guarda, así el siguiente intento sí consulta
        return []
    results, seen = [], set()
    for feat in raw:
        item = format_feature(feat)
        if item and item["label"].lower() not in seen:
            seen.add(item["label"].lower())
            results.append(item)
    if len(_cache) >= MAX_CACHE:
        _cache.clear()
    _cache[key] = (t + TTL_S, results)
    return results
