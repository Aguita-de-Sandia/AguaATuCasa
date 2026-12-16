"""«Buscar otra pipa»: reutiliza un pedido que la pipa rechazó (o que sigue sin respuesta) para abrirlo a
las demás pipas, sin que el cliente vuelva a llenar nada.

Crea una solicitud nueva de oferta propia (DiDi) abierta a todas las pipas cercanas con la misma ubicación,
litros, tipo de agua, horario y plazo de pago, y el precio que se ofrecía (el de la pipa que no respondió).
El pedido original se queda en el historial como cancelado (rechazado) y no se puede reutilizar dos veces.
"""

from decimal import Decimal

from core.errors import ApiError
from core.utils import money
from services import bid_service, contract_service
from services import fleet_logic as fleet
from services import order_service


def search_another(conn, order, household_id: int, t: float) -> int:
    """Devuelve el id de la solicitud nueva. `order` ya está bloqueada (FOR UPDATE) y es del organizador."""
    if order["cancel_reason"] == order_service.REJECTED_RETRIED:
        raise ApiError(409, "already_retried", "Ya buscaste otra pipa con este pedido: revisa tus pedidos.")
    rejected = order_service.is_rejected(order)
    waiting = order["status"] == "offered" and order_service.awaiting_provider(conn, order)
    if not (rejected or waiting):
        raise ApiError(409, "cannot_search_another",
                       "Solo se puede buscar otra pipa cuando la pipa rechazó el pedido o aún no responde.")

    mine = conn.execute(
        "SELECT liters FROM order_members WHERE order_id = %s AND household_id = %s",
        (order["id"], household_id),
    ).fetchone()
    liters = int(mine["liters"]) if mine else int(order["liters_total"])
    base = order["max_budget"] if order["mode"] == "bid" else (order["total_price"] or order["max_budget"])
    if base is None or not order["liters_total"]:
        raise ApiError(409, "cannot_search_another", "Este pedido no tiene un precio que reutilizar.")
    offer = money(Decimal(str(base)) * liters / Decimal(order["liters_total"]))

    lat, lng = bid_service.order_point(order)
    sched_ts = None
    if order["delivery_mode"] == "scheduled" and order["scheduled_at"] is not None:
        sched_ts = order["scheduled_at"].timestamp()
        if sched_ts <= t:
            raise ApiError(409, "schedule_passed",
                           "La hora que habías elegido ya pasó. Pide de nuevo y elige otra hora.")

    if waiting:     # sigue sin contrato: se cancela sin costo y se libera para otras pipas
        contract_service.client_cancel(conn, order, household_id, "Buscó otra pipa", t)
    new_id = bid_service.create_bid_order(
        conn, household_id, liters, lat, lng, order["address"], offer, sched_ts, t,
        order["water_type"], order["funding_hours"], None)
    conn.execute("UPDATE orders SET cancel_reason = %s WHERE id = %s",
                 (order_service.REJECTED_RETRIED if rejected else "search_another", order["id"]))
    return new_id
