"""Flota simulada de pipas: funciones puras (sin base de datos ni Flask).

Contrato: API_PIPAS.md. Aquí viven la distancia, la posición sobre la ruta
cerrada, los niveles por calificación, la cotización, el horario de trabajo y
las fases del rastreo, para poder probarlas sin servidor.
"""

import math
import random
import re
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from functools import lru_cache

from core.utils import money, num

MX_TZ = timezone(timedelta(hours=-6))  # Ciudad de México (sin horario de verano)
TRIP_S = 180                # demo: lo que tarda una pipa despachada en llegar
SPEED_KMH = 25
DISPATCH_WINDOW_S = 15 * 60  # se despacha si la cita está a 15 min o menos
DEFAULT_PERIOD_S = 600

# nivel -> (factor de precio, lugar en la lista)
TIERS = {
    "oro": (Decimal("1.10"), 0),
    "plata": (Decimal("1.05"), 1),
    "bronce": (Decimal("1.00"), 2),
    "nuevo": (Decimal("1.00"), 3),
    "observacion": (Decimal("0.95"), 4),
}


def now() -> float:
    """Reloj del servidor (segundos epoch). Las pruebas lo reemplazan."""
    return time.time()


# ---------------------------------------------------------------- geometría
def haversine_km(lat1, lng1, lat2, lng2) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dl = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def route_length_km(route) -> float:
    n = len(route)
    if n < 2:
        return 0.0
    return sum(
        haversine_km(*route[i], *route[(i + 1) % n]) for i in range(n)
    )


def position_at_fraction(route, f):
    """Punto a la fracción f (0-1) de la longitud de la polilínea CERRADA."""
    n = len(route)
    if n == 0:
        return None
    if n == 1:
        return (route[0][0], route[0][1])
    segs = [haversine_km(*route[i], *route[(i + 1) % n]) for i in range(n)]
    total = sum(segs)
    if total <= 0:
        return (route[0][0], route[0][1])
    target = (f % 1.0) * total
    acc = 0.0
    for i, s in enumerate(segs):
        if acc + s >= target and s > 0:
            k = (target - acc) / s
            a, b = route[i], route[(i + 1) % n]
            return (a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k)
        acc += s
    return (route[0][0], route[0][1])


def truck_fraction(t: float, period_s: float, phase: float) -> float:
    return ((t / period_s) + (phase or 0.0)) % 1.0


def truck_position(route, period_s, phase, t):
    return position_at_fraction(route, truck_fraction(t, period_s or DEFAULT_PERIOD_S, phase))


def generate_route(lat: float, lng: float, seed: int):
    """Lazo cerrado de 16-30 puntos que 'vaga' por calles alrededor de (lat,lng)."""
    rng = random.Random(seed)
    n = rng.randint(16, 30)
    base_r = rng.uniform(0.6, 2.0)
    pts = []
    for i in range(n):
        ang = 2 * math.pi * (i + rng.uniform(-0.25, 0.25)) / n
        r = base_r * rng.uniform(0.7, 1.3)
        pts.append([
            round(lat + r * math.cos(ang) / 111.0, 5),
            round(lng + r * math.sin(ang) / (111.32 * math.cos(math.radians(lat))), 5),
        ])
    return pts


# ---------------------------------------------------------------- niveles
def tier_for(avg, count) -> str:
    count = int(count or 0)
    if count <= 0 or avg is None:
        return "nuevo"
    avg = float(avg)
    if avg >= 4.8 and count >= 10:
        return "oro"
    if avg >= 4.5:
        return "plata"
    if avg < 4.0 and count >= 5:
        return "observacion"
    return "bronce"


def price_factor(tier: str) -> Decimal:
    return TIERS[tier][0]


def tier_rank(tier: str) -> int:
    return TIERS[tier][1]


def new_rating(avg, count, stars):
    """Promedio incremental (sirve aunque el histórico no esté en `ratings`)."""
    count = int(count or 0)
    total = float(avg or 0) * count + stars
    return round(total / (count + 1), 2), count + 1


# ---------------------------------------------------------------- cotización
def eta_min(distance_km: float) -> int:
    return math.ceil(distance_km / SPEED_KMH * 60) + 3


def compute_quote(liters, distance_km, price_per_1000, price_per_km, fixed_fee, min_total, tier,
                  weather_factor=1):
    """water = L/1000 * precio_por_mil * factor; distance = km * precio_km; total >= min_total.

    El factor de clima se aplica solo al agua; su monto sale aparte en `weather_adj`
    (no se mezcla en `breakdown`, que suma lo base)."""
    water = money(Decimal(str(liters)) / 1000 * Decimal(str(price_per_1000)) * price_factor(tier))
    weather_adj = money(water * (Decimal(str(weather_factor)) - 1))
    dist = money(Decimal(str(distance_km)) * Decimal(str(price_per_km or 0)))
    fee = money(fixed_fee or 0)
    total = water + weather_adj + dist + fee
    floor = money(min_total or 0)
    if total < floor:
        total = floor
    return {
        "breakdown": {"water": num(water), "distance": num(dist), "fixed_fee": num(fee)},
        "weather_adj": weather_adj,
        "total": total,
    }


# ---------------------------------------------------------------- viaje
def lerp_point(a, b, k):
    return (a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k)


def trip_progress(dispatched_ts: float, t: float, trip_s: float = TRIP_S) -> float:
    return max(0.0, min(1.0, (t - dispatched_ts) / trip_s))


def should_dispatch(status, dispatched_ts, scheduled_ts, t) -> bool:
    if status != "funded" or dispatched_ts is not None:
        return False
    return scheduled_ts is None or scheduled_ts - t <= DISPATCH_WINDOW_S


def tracking_phase(status, dispatched_ts, t, trip_s=TRIP_S) -> str:
    if status in ("delivered", "settled"):
        return "entregada"
    if status == "funded":
        if dispatched_ts is None:
            return "programada"
        return "llego" if trip_progress(dispatched_ts, t, trip_s) >= 1 else "en_camino"
    if status == "cancelled":
        return "cancelada"
    return "esperando_fondeo"


# ---------------------------------------------------------------- días y horas
DAY_NAMES = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]
_DAY_IDX = {
    "lunes": 0, "lun": 0, "martes": 1, "mar": 1, "miercoles": 2, "mier": 2, "mie": 2,
    "jueves": 3, "jue": 3, "viernes": 4, "vie": 4, "sabado": 5, "sabados": 5, "sab": 5,
    "domingo": 6, "domingos": 6, "dom": 6,
}
_DAY_RE = re.compile(r"\b(" + "|".join(sorted(_DAY_IDX, key=len, reverse=True)) + r")\b")


def strip_accents(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "")
    return "".join(c for c in s if unicodedata.category(c) != "Mn").lower()


def parse_days(text):
    """'lunes a sábado' -> [0..5]; None si no se entiende."""
    t = strip_accents(text)
    if re.search(r"todos los dias|diario|toda la semana|cada dia|\btodos\b|siete dias", t):
        return list(range(7))
    if re.search(r"fin(?:es)? de semana", t):
        return [5, 6]
    toks = [(m.start(), m.end(), _DAY_IDX[m.group(1)]) for m in _DAY_RE.finditer(t)]
    if not toks:
        return None
    days, i = set(), 0
    while i < len(toks):
        if i + 1 < len(toks) and re.fullmatch(
            r"\s*(?:a|al|a la|hasta|-|–|—)\s*", t[toks[i][1]:toks[i + 1][0]]
        ):
            a, b = toks[i][2], toks[i + 1][2]
            k = a
            days.add(k)
            while k != b:
                k = (k + 1) % 7
                days.add(k)
            i += 2
        else:
            days.add(toks[i][2])
            i += 1
    return sorted(days)


def format_days(days) -> str:
    days = sorted(set(days))
    if len(days) == 7:
        return "Lun–Dom"
    if len(days) >= 3 and days == list(range(days[0], days[-1] + 1)):
        return f"{DAY_NAMES[days[0]]}–{DAY_NAMES[days[-1]]}"
    return ", ".join(DAY_NAMES[d] for d in days)


def _to24(h, mer, part):
    if mer is None and part:
        mer = "am" if part in ("manana", "madrugada") else "pm"
    if mer == "pm" and h < 12:
        h += 12
    elif mer == "am" and h == 12:
        h = 0
    return h, mer


_HOURS_RE = re.compile(
    r"(?<![\d.,:])(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|hrs|horas|h)?\s*(?:de la (manana|tarde|noche|madrugada))?"
    r"\s*(?:a|al|-|–|—|hasta|y)\s*(?:las\s*)?"
    r"(\d{1,2})(?!\d)(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|hrs|horas|h)?\s*(?:de la (manana|tarde|noche|madrugada))?"
)


def parse_hours(text, expecting=False):
    """'de 7 a 7' -> (420, 1140); 24 horas -> (0, 1440); None si no se entiende."""
    t = strip_accents(text)
    if re.search(r"24\s*(horas|hrs|h\b)|24/7|todo el dia", t):
        return (0, 1440)
    if not expecting and not re.search(r"horario|\bde\s+\d|entre|desde|am\b|pm\b|hrs|:", t):
        return None
    for m in _HOURS_RE.finditer(t):
        h1, m1, mer1, p1, h2, m2, mer2, p2 = m.groups()
        h1, h2 = int(h1), int(h2)
        if h1 > 24 or h2 > 24:
            continue
        mer1 = None if mer1 in ("h", "hrs", "horas") else (mer1 or "").replace(".", "") or None
        mer2 = None if mer2 in ("h", "hrs", "horas") else (mer2 or "").replace(".", "") or None
        s, mer1 = _to24(h1, mer1, p1)
        e, mer2 = _to24(h2, mer2, p2)
        if mer1 is None and 1 <= h1 <= 5:
            s += 12
        if mer2 is None and e <= s and e < 12 and e != 0:
            e += 12
        s_min = s * 60 + int(m1 or 0)
        e_min = min(e * 60 + int(m2 or 0), 1440)
        if s_min == e_min:
            continue
        return (s_min, e_min)
    return None


def format_hours(rng) -> str:
    s, e = rng
    return f"{s // 60:02d}:{s % 60:02d}–{e // 60:02d}:{e % 60:02d}"


def parse_stored_hours(text):
    m = re.search(r"(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})", text or "")
    if not m:
        return None
    a, b, c, d = map(int, m.groups())
    return (a * 60 + b, c * 60 + d)


@lru_cache(maxsize=256)
def _days_cached(text):
    return parse_days(text)


def is_open(work_days, work_hours, t) -> bool:
    """¿Está dentro de su horario (hora de Ciudad de México)? Sin datos = abierto."""
    dt = datetime.fromtimestamp(t, MX_TZ)
    if work_days:
        days = _days_cached(work_days)
        if days and dt.weekday() not in days:
            return False
    rng = parse_stored_hours(work_hours) if work_hours else None
    if rng:
        s, e = rng
        m = dt.hour * 60 + dt.minute
        if s < e:
            return s <= m < e
        if s > e:
            return m >= s or m < e
    return True


def next_open(work_days, work_hours, t, max_days: int = 8):
    """Primer instante >= t en que la pipa está en horario (hora de CDMX). Si ya está abierta
    devuelve t. None si nunca abre en los próximos `max_days` días (días mal capturados)."""
    if is_open(work_days, work_hours, t):
        return t
    rng = parse_stored_hours(work_hours) if work_hours else None
    start = datetime.fromtimestamp(t, MX_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    mins = [0] if not rng else sorted({0, rng[0]} if rng[0] > rng[1] else {rng[0]})
    for d in range(max_days + 1):
        day = start + timedelta(days=d)
        for m in mins:
            cand = day + timedelta(minutes=m)
            c = cand.timestamp()
            if c > t and is_open(work_days, work_hours, c):
                return c
    return None


def open_windows(work_days, work_hours, t, days: int = 7, step_min: int = 30):
    """Tramos [(inicio, fin)] (epoch) de los próximos `days` días en que la pipa está en horario,
    en pasos de `step_min` minutos, desde el siguiente múltiplo de `step_min` posterior a t.
    Con esto el cliente propone una hora de entrega que cae dentro del horario de la pipa."""
    step = step_min * 60
    cur = (int(t) // step + 1) * step
    end = t + days * 86400
    out, start = [], None
    while cur <= end:
        if is_open(work_days, work_hours, cur):
            if start is None:
                start = cur
        elif start is not None:
            out.append((start, cur))
            start = None
        cur += step
    if start is not None:
        out.append((start, cur))
    return out


def parse_iso(value):
    """ISO-8601 -> timestamp epoch (naive se toma como hora de CDMX); None si falla."""
    if not isinstance(value, str) or not value.strip():
        return None
    s = value.strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=MX_TZ)
    return dt.timestamp()


# Centros aproximados por zona (para ubicar pipas nuevas).
ZONE_CENTERS = {
    "iztapalapa": (19.3574, -99.0927),
    "coyoacan": (19.3467, -99.1617),
    "tlalpan": (19.2900, -99.1700),
    "gustavo a. madero": (19.4830, -99.1100),
    "iztacalco": (19.3950, -99.0970),
    "xochimilco": (19.2570, -99.1030),
    "tlahuac": (19.2860, -99.0040),
    "benito juarez": (19.3720, -99.1580),
    "alvaro obregon": (19.3590, -99.2030),
    "cuauhtemoc": (19.4330, -99.1460),
    "miguel hidalgo": (19.4300, -99.1900),
    "azcapotzalco": (19.4870, -99.1840),
    "venustiano carranza": (19.4220, -99.1000),
    "magdalena contreras": (19.3200, -99.2400),
    "cuajimalpa": (19.3600, -99.2900),
    "milpa alta": (19.1900, -99.0230),
    "naucalpan": (19.4780, -99.2400),
    "tlalnepantla": (19.5400, -99.1950),
    "ecatepec": (19.6010, -99.0600),
    "nezahualcoyotl": (19.4000, -99.0140),
    "chimalhuacan": (19.4200, -98.9500),
    "texcoco": (19.5100, -98.8800),
    "atizapan de zaragoza": (19.5600, -99.2500),
    "cuautitlan izcalli": (19.6500, -99.2100),
    "huixquilucan": (19.3600, -99.3500),
    "la paz": (19.3600, -98.9800),
    "chalco": (19.2600, -98.9000),
    "ixtapaluca": (19.3200, -98.8800),
    "tecamac": (19.7100, -98.9700),
    "coacalco": (19.6300, -99.1100),
}


# Municipios de otros estados (demo): estado -> {municipio: (lat, lng)}. Es la fuente del catálogo de
# zonas del alta de pipero (onboarding_service) y de los centros para ubicar pipas nuevas.
STATE_ZONES = {
    "Nuevo León": {
        "Monterrey": (25.6866, -100.3161), "San Nicolás de los Garza": (25.7467, -100.2830),
        "Guadalupe": (25.6769, -100.2563), "Apodaca": (25.7817, -100.1883),
        "Santa Catarina": (25.6733, -100.4586), "San Pedro Garza García": (25.6573, -100.4021),
        "General Escobedo": (25.7978, -100.3400),
    },
    "Jalisco": {
        "Guadalajara": (20.6597, -103.3496), "Zapopan": (20.7236, -103.3848),
        "Tlaquepaque": (20.6409, -103.3126), "Tonalá": (20.6236, -103.2346),
        "Tlajomulco de Zúñiga": (20.4736, -103.4431), "El Salto": (20.5192, -103.1810),
    },
    "Puebla": {
        "Puebla": (19.0414, -98.2063), "San Andrés Cholula": (19.0508, -98.2975),
        "San Pedro Cholula": (19.0640, -98.3050), "Amozoc": (19.0310, -98.0450),
        "Cuautlancingo": (19.1130, -98.2570),
    },
    "Querétaro": {
        "Querétaro": (20.5888, -100.3899), "Corregidora": (20.5330, -100.4370),
        "El Marqués": (20.5760, -100.2820),
    },
    "Yucatán": {
        "Mérida": (20.9674, -89.5926), "Kanasín": (20.9360, -89.5580), "Umán": (20.8850, -89.7480),
    },
    "Baja California": {
        "Tijuana": (32.5149, -117.0382), "Playas de Rosarito": (32.3700, -117.0560),
        "Tecate": (32.5670, -116.6260),
    },
    "Guanajuato": {
        "León": (21.1250, -101.6860), "San Francisco del Rincón": (21.0190, -101.8570),
        "Silao": (20.9430, -101.4280),
    },
    "Sonora": {"Hermosillo": (29.0729, -110.9559)},
}
ZONES_STATES = {st: tuple(zs) for st, zs in STATE_ZONES.items()}
for _zs in STATE_ZONES.values():
    for _name, _pt in _zs.items():
        ZONE_CENTERS[strip_accents(_name)] = _pt


def zone_center(zone):
    z = strip_accents(zone or "").strip()
    return ZONE_CENTERS.get(z) or ZONE_CENTERS["iztapalapa"]


# ---------------------------------------------------------------- tipo de agua
WATER_TYPES = ("potable", "tratada")
WATER_LABELS = {"potable": "Agua para consumo humano",
                "tratada": "Agua tratada / no potable (lavado de autos, riego, construcción)"}
_WATER_ALIASES = {"no_potable": "tratada", "no potable": "tratada"}


def norm_water(v):
    """'potable'|'tratada' (acepta 'no_potable' como alias) o None si no es válido."""
    if not isinstance(v, str):
        return None
    v = v.strip().lower()
    v = _WATER_ALIASES.get(v, v)
    return v if v in WATER_TYPES else None


def effective_water(p) -> str:
    """Tipo de agua de una pipa para mostrar y filtrar: NULL se trata como 'potable'."""
    return norm_water(p.get("water_type")) or "potable"


def water_ok(wanted, p) -> bool:
    return wanted is None or effective_water(p) == wanted
