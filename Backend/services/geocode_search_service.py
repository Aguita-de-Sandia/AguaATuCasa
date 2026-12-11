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

# Palabras que solas no son una calle: "Calle 5" no se parte en "Calle" + "5".
GENERIC = {"calle", "av", "av.", "avenida", "privada", "cerrada", "calzada", "eje", "andador", "callejon",
           "callejón", "camino", "carretera", "boulevard", "blvd", "blvd.", "circuito", "prolongacion",
           "prolongación", "retorno", "paseo", "periferico", "periférico", "viaducto", "diagonal"}
_NUM = r"(?:(?:#|no\.?|n[úu]m\.?|n[úu]mero|n[°º])\s*)?(\d{1,5}(?:-?[A-Za-z])?)"
_TRAILING = re.compile(rf"^(?P<text>.*?\S)\s+{_NUM}\s*(?P<rest>(?:,.*)?)$", re.I)
_LEADING = re.compile(rf"^{_NUM}\s+(?P<text>[^\d,].*)$", re.I)
_STREET_START = re.compile(r"(?i)^(calle|av\.?|avenida|privada|cerrada|calzada|eje|andador|callej[oó]n|camino|"
                           r"carretera|bulevar|boulevard|blvd\.?|circuito|prolongaci[oó]n|retorno|paseo|perif[eé]rico|"
                           r"viaducto|diagonal)\b")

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


def split_number(q: str) -> tuple[str, str]:
    """('calle y colonia sin número', 'número') a partir de lo escrito; número '' si no hay.

    Reconoce "Coruña 391, Viaducto Piedad", "Coruña #391", "Coruña No. 391", "Coruña 391-A" y "391 Coruña".
    """
    q = " ".join((q or "").split())
    m = _TRAILING.match(q)
    if m:
        text, num, rest = m.group("text").strip(), m.group(2), m.group("rest")
    else:
        m = _LEADING.match(q)
        if not m:
            return q, ""
        text, num, rest = m.group("text").strip(), m.group(1), ""
    if len(re.sub(r"[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]", "", text)) < 3 or text.lower().rstrip(".") in GENERIC:
        return q, ""
    return (text + rest).strip(), num.upper()


def query_variants(text: str) -> list[str]:
    """Consultas a Photon en orden: la dada, con "calle " delante y solo la calle (sin colonia)."""
    first = text.split(",")[0].strip()
    out = [text]
    if not _STREET_START.match(text):
        out.append(f"calle {text}")
    if "," in text:
        out.append(first if _STREET_START.match(first) else f"calle {first}")
    seen, res = set(), []
    for v in out:
        if v.lower() not in seen:
            seen.add(v.lower())
            res.append(v)
    return res


def format_feature(feat, number: str = "") -> dict | None:
    """Una sugerencia {label, street, number, ...lat, lng} o None si no es de México o no sirve.

    `number`: el número escrito por la persona; se pone a las calles (OSM casi nunca tiene números en México).
    """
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
    typed = number
    street = _s(props, "street")
    number = _s(props, "housenumber")
    if not street and (props.get("osm_key") == "highway" or props.get("type") == "street"):
        street = _s(props, "name")
    neighborhood = _s(props, "locality") or (_s(props, "district") if _s(props, "county", "city") else "")
    borough = _s(props, "district", "county", "city") if _s(props, "locality") else _s(props, "county", "city")
    state = _s(props, "state")
    postcode = _s(props, "postcode")
    name = _s(props, "name")
    if street and typed:
        number = typed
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


class Unavailable(Exception):
    """Photon no respondió (red, límite o error): el cliente puede intentar por su cuenta."""


def search(q: str, lat: float | None = None, lng: float | None = None, *, fetch=None, now=None) -> list:
    """Hasta 6 sugerencias (caché 24 h por texto + sesgo redondeado a 0.1°). [] si no hay.

    El número escrito se separa de la calle (Photon no lo encuentra), se busca calle + colonia y el
    número se vuelve a poner en cada sugerencia. Si la primera consulta no da nada se prueban variantes.
    Lanza `Unavailable` si Photon falló en todas las consultas.
    """
    q = " ".join((q or "").split())[:MAX_CHARS]
    if len(q) < MIN_CHARS:
        return []
    t = fleet.now() if now is None else now
    bias = (round(lat, 1), round(lng, 1)) if lat is not None and lng is not None else None
    key = (q.lower(), bias)
    hit = _cache.get(key)
    if hit and hit[0] > t:
        return hit[1]
    text, number = split_number(q)
    results, seen, answered = [], set(), False
    for variant in query_variants(text):
        try:
            raw = (fetch or fetcher)(variant, lat, lng)
        except Exception:
            raw = None
        if raw is None:  # fallo u omisión por límite
            continue
        answered = True
        for feat in raw:
            item = format_feature(feat, number)
            if item and item["label"].lower() not in seen:
                seen.add(item["label"].lower())
                results.append(item)
        if results:  # basta con la primera consulta que dé algo
            break
    if not answered:  # no se guarda: el siguiente intento sí consulta
        raise Unavailable()
    results = results[:6]
    if len(_cache) >= MAX_CACHE:
        _cache.clear()
    _cache[key] = (t + TTL_S, results)
    return results
