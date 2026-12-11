"""Pago simulado (demo) de la parte de un miembro.

Solo se expone con ALLOW_SIMULATED_PAYMENTS=1 (ver api/payments.py). El pago real
es CoDi: services/codi_service.py.
"""

import secrets

from core.db import get_conn
from core.errors import ApiError
from core.utils import num
from repositories.orders_repo import get_my_member, lock_order, touch
from services import fleet_logic as fleet
from services import funding_service
from services.order_service import fund_if_complete
from services.order_view import serialize_order


def _payment_dict(m: dict, status: str | None = None) -> dict:
    return {
        "status": status or m["payment_status"],
        "mode": m["payment_mode"],
        "tx_hash": m["tx_hash"],
        "amount": num(m["paid_amount"] if m["paid_amount"] is not None else m["share"]),
    }


def _replay(conn, order_id: int, household_id: int, me_id: int):
    m = conn.execute("SELECT * FROM order_members WHERE id = %s", (me_id,)).fetchone()
    body = serialize_order(conn, order_id, household_id)
    body["payment"] = _payment_dict(m)
    body["idempotent_replay"] = True
    return body, 200


def simulated_pay(order_id: int, household_id: int, key: str):
    """Devuelve (cuerpo, status). 200 confirmado / replay."""
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        me = get_my_member(conn, order_id, household_id)

        existing = conn.execute("SELECT * FROM order_members WHERE idem_key = %s", (key,)).fetchone()
        if existing:
            if existing["id"] != me["id"] or existing["order_id"] != order_id:
                raise ApiError(409, "idempotency_key_conflict", "La llave de idempotencia ya se usó")
            if existing["payment_status"] == "confirmed":
                return _replay(conn, order_id, household_id, me["id"])
        if me["payment_status"] == "confirmed":
            return _replay(conn, order_id, household_id, me["id"])

        funding_service.require_not_expired(order, fleet.now())
        if order["status"] != "accepted":
            raise ApiError(409, "order_not_accepted", "La orden no está aceptada; aún no se puede pagar")
        if me["accepted_version"] != order["version"]:
            raise ApiError(409, "version_conflict", "Debes aceptar la versión vigente antes de pagar",
                           {"current_version": order["version"]})

        conn.execute(
            """UPDATE order_members SET idem_key = %s, payment_mode = 'simulated', tx_hash = %s,
                      payment_status = 'confirmed', paid_amount = share, paid_at = now() WHERE id = %s""",
            (key, "SIM-" + secrets.token_hex(8), me["id"]),
        )
        fund_if_complete(conn, order_id)
        touch(conn, order_id)

        m = conn.execute("SELECT * FROM order_members WHERE id = %s", (me["id"],)).fetchone()
        body = serialize_order(conn, order_id, household_id)
        body["payment"] = _payment_dict(m)
        return body, 200
