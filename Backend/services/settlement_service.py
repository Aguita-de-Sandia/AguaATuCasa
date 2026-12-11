"""Liquidación semanal de la pipa con la plataforma (API_V5.md).

Cada semana (lunes a domingo, hora de CDMX) la pipa debe a la plataforma la comisión (6 % + IVA, con
los 30 días de promo y el tope mensual de tax_service) más sus amonestaciones. La semana se cierra
"perezosamente": al consultar ganancias o liquidaciones, o al cotizar, se crean las filas de las
semanas ya terminadas que aún no existen (solo las de total > 0).

Pago: la pipa transfiere por SPEI/CoDi a la plataforma y reporta la referencia ('reportada'); soporte
lo verifica ('pagada') o lo regresa a 'pendiente'. Aquí no se crea ningún cobro ni se llama a ningún
servicio externo.

Bloqueo: una liquidación 'pendiente' con due_at vencido suspende a la pipa por adeudo (no aparece en
cotizaciones ni solicitudes y no puede ofertar ni aceptar pedidos nuevos). 'reportada' no bloquea.
"""

import time
from datetime import datetime, timedelta
from decimal import Decimal

from core import config
from core.errors import ApiError
from core.utils import money, num
from services import fleet_logic as fleet
from services import tax_service

DUE_DAYS = 7              # plazo: 7 días después de terminar la semana
MIN_GRACE_DAYS = 3        # una semana cerrada tarde (nadie abrió la app) da al menos 3 días para pagar
OPEN_STATUSES = ("pendiente", "reportada")


def _fmt(x) -> str:
    x = Decimal(str(x))
    return f"${x:,.0f}" if x == x.to_integral_value() else f"${x:,.2f}"


def _date_mx(ts) -> str:
    return ts.astimezone(fleet.MX_TZ).strftime("%d/%m/%Y")


def how_to_pay() -> dict:
    from services.report_service import SUPPORT_EMAIL   # import perezoso: evita un ciclo con fleet_service
    clabe = config.platform_clabe()
    if clabe:
        text = (f"Transfiere por SPEI o CoDi a la CLABE {clabe} y reporta aquí tu folio o clave de "
                "rastreo. Soporte lo verifica.")
    else:
        text = f"Pídele los datos a soporte: {SUPPORT_EMAIL}"
    return {"clabe": clabe or None, "support_email": SUPPORT_EMAIL, "instructions": text}


# ---------------------------------------------------------------- cierre de semanas
def _week_start(ts: float) -> datetime:
    return tax_service._period_bounds("week", ts)[0]


def _first_activity(conn, provider_id):
    """Instante de la primera actividad que podría generar liquidación (pago de pedido o amonestación)."""
    a = conn.execute(
        """SELECT MIN(COALESCE((SELECT MAX(m.paid_at) FROM order_members m WHERE m.order_id = o.id),
                               o.updated_at)) AS t
             FROM orders o
            WHERE o.provider_id = %s AND o.status IN ('funded','delivered','settled')
              AND o.total_price IS NOT NULL""",
        (provider_id,),
    ).fetchone()["t"]
    b = conn.execute(
        """SELECT MIN(created_at) AS t FROM cancellations
            WHERE by_party = 'provider' AND provider_id = %s AND penalty > 0
              AND penalty_status = 'pendiente' AND settlement_id IS NULL""",
        (provider_id,),
    ).fetchone()["t"]
    times = [x for x in (a, b) if x is not None]
    return min(times) if times else None


def close_weeks(conn, provider_id: int, now_ts: float) -> int:
    """Crea las liquidaciones de las semanas terminadas que aún no existen. Devuelve cuántas creó."""
    prov = conn.execute("SELECT * FROM providers WHERE id = %s FOR UPDATE", (provider_id,)).fetchone()
    if prov is None:
        return 0
    cur_start = _week_start(now_ts)
    closed = prov["settlements_closed_until"]
    if closed is not None and closed >= cur_start:
        return 0
    first = _first_activity(conn, provider_id)
    created = 0
    if first is not None:
        ws = _week_start(first.timestamp())
        if closed is not None:
            ws = max(ws, closed.astimezone(fleet.MX_TZ))
        while ws < cur_start:
            we = ws + timedelta(days=7)
            created += _close_week(conn, prov, ws, we, now_ts)
            ws = we
    conn.execute("UPDATE providers SET settlements_closed_until = %s WHERE id = %s", (cur_start, provider_id))
    return created


def _close_week(conn, prov, ws: datetime, we: datetime, now_ts: float) -> int:
    e = tax_service.earnings(conn, prov, "week", we.timestamp() - 1, upper=we.timestamp())
    commission = money(Decimal(str(e["commission"])))
    iva = money(Decimal(str(e["commission_iva"])))
    pens = conn.execute(
        """SELECT id, penalty FROM cancellations
            WHERE by_party = 'provider' AND provider_id = %s AND penalty > 0
              AND penalty_status = 'pendiente' AND settlement_id IS NULL
              AND created_at >= %s AND created_at < %s ORDER BY id""",
        (prov["id"], ws, we),
    ).fetchall()
    penalties = sum((money(p["penalty"]) for p in pens), Decimal("0"))
    total = commission + iva + penalties
    if total <= 0:
        return 0
    due = max(we + timedelta(days=DUE_DAYS) - timedelta(seconds=1),
              datetime.fromtimestamp(now_ts + MIN_GRACE_DAYS * 86400, fleet.MX_TZ))
    row = conn.execute(
        """INSERT INTO settlements (provider_id, period_start, period_end, commission, commission_iva,
                                    penalties, total, due_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (provider_id, period_start) DO NOTHING RETURNING id""",
        (prov["id"], ws.date(), (we - timedelta(days=1)).date(), commission, iva, penalties, total, due),
    ).fetchone()
    if row is None:
        return 0
    if pens:
        conn.execute("UPDATE cancellations SET settlement_id = %s WHERE id = ANY(%s)",
                     (row["id"], [p["id"] for p in pens]))
    return 1


SWEEP_EVERY_S = 300           # el barrido global corre a lo más cada 5 min por proceso
_last_sweep: tuple | None = None   # (semana en curso, instante real del último barrido)


def reset_sweep_cache() -> None:
    global _last_sweep
    _last_sweep = None


def sweep(conn, now_ts: float) -> None:
    """Cierra las semanas de todas las pipas que lo necesitan (barato: solo las que no están al día).

    Se llama en cada cotización/solicitud, pero solo hay trabajo real cuando cambia la semana o una
    pipa nueva llega con semanas por cerrar; por eso se limita a una vez cada SWEEP_EVERY_S por
    proceso (y siempre que cambie la semana en curso). Las rutas de una sola pipa (ganancias,
    liquidaciones, suspension) siguen cerrando sus semanas al instante con close_weeks.
    """
    global _last_sweep
    cur_start = _week_start(now_ts)
    mono = time.monotonic()
    if _last_sweep and _last_sweep[0] == cur_start and mono - _last_sweep[1] < SWEEP_EVERY_S:
        return
    rows = conn.execute(
        "SELECT id FROM providers WHERE settlements_closed_until IS NULL OR settlements_closed_until < %s",
        (cur_start,),
    ).fetchall()
    for r in rows:
        close_weeks(conn, r["id"], now_ts)
    _last_sweep = (cur_start, mono)


# ---------------------------------------------------------------- suspensión
def _overdue_rows(conn, now_ts: float, provider_id=None) -> list:
    return conn.execute(
        """SELECT provider_id, COUNT(*) AS n, SUM(total) AS total, MIN(due_at) AS since
             FROM settlements
            WHERE status = 'pendiente' AND due_at < to_timestamp(%s)
              AND (%s::int IS NULL OR provider_id = %s::int)
            GROUP BY provider_id""",
        (now_ts, provider_id, provider_id),
    ).fetchall()


def suspended_ids(conn, now_ts: float) -> set:
    """Pipas suspendidas por adeudo. Antes cierra las semanas pendientes de todas las pipas."""
    sweep(conn, now_ts)
    return {r["provider_id"] for r in _overdue_rows(conn, now_ts)}


def suspension(conn, provider_id: int, now_ts: float) -> dict | None:
    """Datos de la suspensión por adeudo de la pipa (o None si no está suspendida)."""
    close_weeks(conn, provider_id, now_ts)
    rows = _overdue_rows(conn, now_ts, provider_id)
    if not rows:
        return None
    r = rows[0]
    pay = how_to_pay()
    total = money(r["total"])
    return {"overdue_total": num(total), "overdue_count": r["n"], "since": r["since"].isoformat(),
            "message": (f"Tu pipa está suspendida por adeudo: debes {_fmt(total)} de tu liquidación semanal, "
                        f"vencida desde el {_date_mx(r['since'])}. {pay['instructions']} Los pedidos que ya "
                        "aceptaste siguen su curso."),
            **{k: pay[k] for k in ("clabe", "support_email")}}


def require_not_suspended(conn, provider_id: int, now_ts: float) -> None:
    s = suspension(conn, provider_id, now_ts)
    if s:
        raise ApiError(409, "provider_suspended", s["message"], {"details": s})


# ---------------------------------------------------------------- vistas
def _json(row, penalties=None, now_ts=None) -> dict:
    now_ts = fleet.now() if now_ts is None else now_ts
    due = row["due_at"]
    open_ = row["status"] in OPEN_STATUSES
    return {
        "id": row["id"], "period_start": row["period_start"].isoformat(),
        "period_end": row["period_end"].isoformat(),
        "commission": num(row["commission"]), "commission_iva": num(row["commission_iva"]),
        "penalties": num(row["penalties"]), "total": num(row["total"]), "status": row["status"],
        "due_at": due.isoformat(), "overdue": row["status"] == "pendiente" and due.timestamp() < now_ts,
        "days_left": int((due.timestamp() - now_ts) // 86400) if open_ else None,
        "reported_at": row["reported_at"].isoformat() if row["reported_at"] else None,
        "reference": row["reference"],
        "paid_at": row["paid_at"].isoformat() if row["paid_at"] else None,
        "verified_by": row["verified_by"],
        "created_at": row["created_at"].isoformat(),
        **({"penalty_items": penalties} if penalties is not None else {}),
    }


def _penalty_items(conn, settlement_id) -> list:
    return [{"cancellation_id": c["id"], "order_id": c["order_id"], "penalty": num(c["penalty"]),
             "phase": c["phase"], "reason": c["reason"], "penalty_status": c["penalty_status"],
             "created_at": c["created_at"].isoformat()}
            for c in conn.execute(
                "SELECT * FROM cancellations WHERE settlement_id = %s ORDER BY id", (settlement_id,)).fetchall()]


def summary(conn, provider_id: int, now_ts: float) -> dict:
    """Totales para /api/me: pendientes (sin pagar), vencidos, suspensión y próximo vencimiento."""
    close_weeks(conn, provider_id, now_ts)
    rows = conn.execute(
        "SELECT * FROM settlements WHERE provider_id = %s AND status = ANY(%s) ORDER BY due_at",
        (provider_id, list(OPEN_STATUSES)),
    ).fetchall()
    unlinked = conn.execute(
        """SELECT COUNT(*) AS n, COALESCE(SUM(penalty), 0) AS s FROM cancellations
            WHERE by_party = 'provider' AND provider_id = %s AND penalty > 0
              AND penalty_status = 'pendiente' AND settlement_id IS NULL""",
        (provider_id,),
    ).fetchone()
    overdue = [r for r in rows if r["status"] == "pendiente" and r["due_at"].timestamp() < now_ts]
    pending = [r for r in rows if r["status"] == "pendiente"]
    return {
        "pending_count": len(rows) + unlinked["n"],
        "pending_total": num(sum((money(r["total"]) for r in rows), Decimal("0")) + money(unlinked["s"])),
        "overdue_count": len(overdue),
        "overdue_total": num(sum((money(r["total"]) for r in overdue), Decimal("0"))),
        "suspended": bool(overdue),
        "next_due_at": pending[0]["due_at"].isoformat() if pending else None,
    }


def list_for_provider(conn, provider_id: int, now_ts: float) -> dict:
    close_weeks(conn, provider_id, now_ts)
    rows = conn.execute(
        "SELECT * FROM settlements WHERE provider_id = %s ORDER BY period_start DESC LIMIT 52", (provider_id,)
    ).fetchall()
    sm = summary(conn, provider_id, now_ts)
    return {"settlements": [_json(r, _penalty_items(conn, r["id"]), now_ts) for r in rows],
            "payment": how_to_pay(), "suspended": sm["suspended"],
            "suspension": suspension(conn, provider_id, now_ts),
            "pending_total": sm["pending_total"], "overdue_total": sm["overdue_total"],
            "next_due_at": sm["next_due_at"]}


# ---------------------------------------------------------------- acciones
def _locked(conn, settlement_id: int, provider_id=None):
    row = conn.execute("SELECT * FROM settlements WHERE id = %s FOR UPDATE", (settlement_id,)).fetchone()
    if row is None or (provider_id is not None and row["provider_id"] != provider_id):
        raise ApiError(404, "settlement_not_found", "No existe esa liquidación")
    return row


def report(conn, provider_id: int, settlement_id: int, reference, now_ts: float) -> dict:
    """La pipa dice que ya pagó (folio o clave de rastreo). No bloquea mientras soporte verifica."""
    ref = " ".join(str(reference or "").split())
    if len(ref) < 4 or len(ref) > 80:
        raise ApiError(400, "invalid_reference", "Escribe el folio o la clave de rastreo de tu pago (4 a 80 caracteres)")
    row = _locked(conn, settlement_id, provider_id)
    if row["status"] in ("pagada", "condonada"):
        raise ApiError(409, "settlement_closed", f"Esta liquidación ya está {row['status']}")
    row = conn.execute(
        """UPDATE settlements SET status = 'reportada', reference = %s, reported_at = to_timestamp(%s)
            WHERE id = %s RETURNING *""",
        (ref, now_ts, settlement_id),
    ).fetchone()
    return _json(row, _penalty_items(conn, settlement_id), now_ts)


def verify(conn, settlement_id: int, paid, now_ts: float) -> dict:
    """Soporte: paid=True -> 'pagada' (las amonestaciones ligadas quedan pagadas); False -> 'pendiente'."""
    if not isinstance(paid, bool):
        raise ApiError(400, "invalid_paid", "paid debe ser true o false")
    row = _locked(conn, settlement_id)
    if row["status"] == "condonada":
        raise ApiError(409, "settlement_closed", "Esta liquidación está condonada")
    if paid:
        row = conn.execute(
            """UPDATE settlements SET status = 'pagada', paid_at = to_timestamp(%s), verified_by = 'admin'
                WHERE id = %s RETURNING *""", (now_ts, settlement_id)).fetchone()
        conn.execute("UPDATE cancellations SET penalty_status = 'aplicada' "
                     "WHERE settlement_id = %s AND penalty_status = 'pendiente'", (settlement_id,))
    else:
        row = conn.execute(
            """UPDATE settlements SET status = 'pendiente', reported_at = NULL, paid_at = NULL,
                      verified_by = 'admin' WHERE id = %s RETURNING *""", (settlement_id,)).fetchone()
        conn.execute("UPDATE cancellations SET penalty_status = 'pendiente' "
                     "WHERE settlement_id = %s AND penalty_status = 'aplicada'", (settlement_id,))
    return _json(row, _penalty_items(conn, settlement_id), now_ts)


def waive(conn, settlement_id: int, now_ts: float) -> dict:
    row = _locked(conn, settlement_id)
    if row["status"] == "pagada":
        raise ApiError(409, "settlement_closed", "Esta liquidación ya está pagada")
    row = conn.execute(
        "UPDATE settlements SET status = 'condonada', verified_by = 'admin' WHERE id = %s RETURNING *",
        (settlement_id,)).fetchone()
    conn.execute("UPDATE cancellations SET penalty_status = 'condonada' "
                 "WHERE settlement_id = %s AND penalty_status = 'pendiente'", (settlement_id,))
    return _json(row, _penalty_items(conn, settlement_id), now_ts)


def list_all(conn, status=None, now_ts=None) -> list:
    now_ts = fleet.now() if now_ts is None else now_ts
    rows = conn.execute(
        """SELECT s.*, p.name AS provider_name FROM settlements s JOIN providers p ON p.id = s.provider_id
            WHERE (%s::text IS NULL OR s.status = %s::text) ORDER BY s.due_at, s.id""",
        (status, status),
    ).fetchall()
    return [{**_json(r, None, now_ts), "provider_id": r["provider_id"], "provider_name": r["provider_name"]}
            for r in rows]
