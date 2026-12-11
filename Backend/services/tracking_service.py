"""Seguimiento para el cliente: línea de tiempo, origen y distancia del viaje.

Funciones puras (sin base de datos): las usa api/fleet.py al armar
GET /api/orders/<id>/tracking, encima de lo que ya calcula la simulación.
"""

from core.utils import num
from services import fleet_logic as fleet

STEPS = (
    ("pagado", "Pagado"),
    ("en_camino", "En camino"),
    ("llego", "Llegó"),
    ("entregado", "Entregado"),
)


def steps(status: str, phase: str) -> list[dict]:
    """Pasos con su estado: done (ya pasó), current (en el que va) o todo. Sin pagar, "Pagado" es el actual."""
    reached = {
        "pagado": status in ("funded", "delivered", "settled"),
        "en_camino": phase in ("en_camino", "llego", "entregada"),
        "llego": phase in ("llego", "entregada"),
        "entregado": status in ("delivered", "settled") or phase == "entregada",
    }
    keys = [k for k, _ in STEPS]
    last = max((i for i, k in enumerate(keys) if reached[k]), default=-1)
    out = []
    for i, (key, label) in enumerate(STEPS):
        if status == "cancelled":
            state = "done" if reached[key] else "todo"
        elif i < last or (i == last and key == "entregado"):
            state = "done"
        elif i == last + 1 and last < len(keys) - 1 and i == 0 and last == -1:
            state = "current"
        elif i == last:
            state = "current"
        else:
            state = "todo"
        out.append({"key": key, "label": label, "done": state == "done", "state": state})
    return out


def trip_metrics(origin, dest, progress: float) -> dict:
    """origin/dest: (lat, lng) o None. distance_km = largo del viaje; remaining_km = lo que falta."""
    if not origin or not dest or dest[0] is None or dest[1] is None:
        return {"distance_km": None, "remaining_km": None}
    km = fleet.haversine_km(origin[0], origin[1], dest[0], dest[1])
    return {"distance_km": num(round(km, 2)), "remaining_km": num(round(km * (1 - progress), 2))}
