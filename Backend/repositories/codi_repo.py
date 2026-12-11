"""SQL de cobros CoDi: cargos (QR), pagos recibidos y eventos de webhook."""

# ---------------------------------------------------------------- cargos
def insert_charge(conn, *, order_id, member_id, qr_id, qr_string, amount, concept, num_ref,
                  bank_account_id, expires_in_s) -> dict:
    return conn.execute(
        """INSERT INTO codi_charges (order_id, member_id, qr_id, qr_string, amount, concept, num_ref,
                                     bank_account_id, expires_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, now() + make_interval(secs => %s))
           RETURNING *""",
        (order_id, member_id, qr_id, qr_string, amount, concept, num_ref, bank_account_id, expires_in_s),
    ).fetchone()


def get_charge(conn, charge_id: int, for_update: bool = False) -> dict | None:
    sql = "SELECT * FROM codi_charges WHERE id = %s" + (" FOR UPDATE" if for_update else "")
    return conn.execute(sql, (charge_id,)).fetchone()


def get_charge_by_qr(conn, qr_id: str) -> dict | None:
    return conn.execute("SELECT * FROM codi_charges WHERE qr_id = %s", (qr_id,)).fetchone()


def latest_charge(conn, member_id: int) -> dict | None:
    return conn.execute(
        "SELECT * FROM codi_charges WHERE member_id = %s ORDER BY id DESC LIMIT 1", (member_id,)
    ).fetchone()


def reusable_charge(conn, member_id: int) -> dict | None:
    """Cargo pendiente y vigente del miembro (para no crear otro QR)."""
    return conn.execute(
        """SELECT * FROM codi_charges
            WHERE member_id = %s AND status = 'pending' AND (expires_at IS NULL OR expires_at > now())
            ORDER BY id DESC LIMIT 1""",
        (member_id,),
    ).fetchone()


def needs_reconcile(conn, charge_id: int, min_age_s: float) -> bool:
    row = conn.execute(
        """SELECT (status = 'pending'
                   AND (last_reconciled_at IS NULL
                        OR last_reconciled_at < now() - make_interval(secs => %s))) AS due
             FROM codi_charges WHERE id = %s""",
        (min_age_s, charge_id),
    ).fetchone()
    return bool(row and row["due"])


def touch_reconciled(conn, charge_id: int) -> None:
    conn.execute("UPDATE codi_charges SET last_reconciled_at = now() WHERE id = %s", (charge_id,))


def mark_paid(conn, charge_id: int) -> None:
    conn.execute("UPDATE codi_charges SET status = 'paid' WHERE id = %s", (charge_id,))


def expire_if_due(conn, charge_id: int) -> None:
    conn.execute(
        """UPDATE codi_charges SET status = 'expired'
            WHERE id = %s AND status = 'pending' AND expires_at IS NOT NULL AND expires_at <= now()""",
        (charge_id,),
    )


def charge_view_row(conn, charge_id: int) -> dict:
    """Cargo + suma pagada + nombre de la pipa (para serializar)."""
    return conn.execute(
        """SELECT c.*,
                  COALESCE((SELECT SUM(p.amount) FROM codi_payments p WHERE p.charge_id = c.id), 0) AS paid_amount,
                  pr.name AS provider_name
             FROM codi_charges c
             JOIN orders o ON o.id = c.order_id
             LEFT JOIN providers pr ON pr.id = o.provider_id
            WHERE c.id = %s""",
        (charge_id,),
    ).fetchone()


# ---------------------------------------------------------------- pagos
def insert_payment(conn, *, transaction_id, charge_id, member_id, amount, date_paid, tracking_key,
                   source) -> dict | None:
    """Inserta el pago; devuelve None si ya existía (transaction_id UNIQUE)."""
    return conn.execute(
        """INSERT INTO codi_payments (transaction_id, charge_id, member_id, amount, date_paid,
                                      tracking_key, source)
           VALUES (%s, %s, %s, %s, COALESCE(%s, now()), %s, %s)
           ON CONFLICT (transaction_id) DO NOTHING RETURNING *""",
        (transaction_id, charge_id, member_id, amount, date_paid, tracking_key, source),
    ).fetchone()


def member_paid_total(conn, member_id: int):
    return conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS s FROM codi_payments WHERE member_id = %s", (member_id,)
    ).fetchone()["s"]


# ---------------------------------------------------------------- webhooks
def register_webhook_event(conn, webhook_id: str, event_type: str | None) -> bool:
    """True si el evento es nuevo; False si ya se había procesado."""
    row = conn.execute(
        "INSERT INTO webhook_events (webhook_id, type) VALUES (%s, %s) ON CONFLICT DO NOTHING RETURNING webhook_id",
        (webhook_id, event_type),
    ).fetchone()
    return row is not None


# ---------------------------------------------------------------- miembros / proveedores
def confirm_member_codi(conn, member_id: int, transaction_id: str, total) -> None:
    conn.execute(
        """UPDATE order_members SET payment_status = 'confirmed', payment_mode = 'codi',
                  tx_hash = %s, paid_amount = %s, paid_at = now() WHERE id = %s""",
        (transaction_id, total, member_id),
    )


def update_member_paid_amount(conn, member_id: int, total) -> None:
    conn.execute("UPDATE order_members SET paid_amount = %s WHERE id = %s", (total, member_id))


def all_members_confirmed(conn, order_id: int) -> bool:
    return conn.execute(
        "SELECT 1 FROM order_members WHERE order_id = %s AND payment_status <> 'confirmed'", (order_id,)
    ).fetchone() is None


def get_provider(conn, provider_id: int) -> dict | None:
    return conn.execute("SELECT * FROM providers WHERE id = %s", (provider_id,)).fetchone()


def set_provider_status_by_bank_id(conn, bank_account_id: str, codi_status: str) -> int:
    cur = conn.execute(
        "UPDATE providers SET codi_status = %s, bank_error = NULL WHERE pey_bank_account_id = %s",
        (codi_status, bank_account_id),
    )
    return cur.rowcount


# ---------------------------------------------------------------- cuenta bancaria del proveedor
def save_provider_bank_account(conn, provider_id: int, *, bank_id, codi_status, last4, alias, holder,
                               entity) -> dict:
    return conn.execute(
        """UPDATE providers SET pey_bank_account_id = %s, codi_status = %s, clabe_last4 = %s,
                  bank_alias = %s, bank_holder = %s, bank_entity = %s, bank_error = NULL
            WHERE id = %s RETURNING *""",
        (bank_id, codi_status, last4, alias, holder, entity, provider_id),
    ).fetchone()


def update_provider_bank_status(conn, provider_id: int, codi_status: str, error: str | None) -> dict:
    return conn.execute(
        "UPDATE providers SET codi_status = %s, bank_error = %s WHERE id = %s RETURNING *",
        (codi_status, error, provider_id),
    ).fetchone()
