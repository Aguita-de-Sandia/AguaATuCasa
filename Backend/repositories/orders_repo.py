"""Acceso SQL a órdenes y miembros (helpers compartidos)."""

from core.errors import ApiError


def lock_order(conn, order_id: int) -> dict:
    """SELECT ... FOR UPDATE de la orden; 404 si no existe."""
    order = conn.execute("SELECT * FROM orders WHERE id = %s FOR UPDATE", (order_id,)).fetchone()
    if not order:
        raise ApiError(404, "order_not_found", "No existe la orden")
    return order


def get_my_member(conn, order_id: int, household_id: int) -> dict:
    m = conn.execute(
        "SELECT * FROM order_members WHERE order_id = %s AND household_id = %s",
        (order_id, household_id),
    ).fetchone()
    if not m:
        raise ApiError(403, "not_a_member", "No eres parte de esta orden")
    return m


def touch(conn, order_id: int) -> None:
    conn.execute("UPDATE orders SET updated_at = now() WHERE id = %s", (order_id,))


def get_order(conn, order_id: int) -> dict:
    """SELECT de la orden sin bloquear; 404 si no existe."""
    o = conn.execute("SELECT * FROM orders WHERE id = %s", (order_id,)).fetchone()
    if not o:
        raise ApiError(404, "order_not_found", "No existe la orden")
    return o
