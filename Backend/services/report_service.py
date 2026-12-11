"""Reportes de clientes y su revisión por soporte (API_V2.md §8).

Solo reporta un hogar que pagó (payment_status = confirmed), uno por hogar y pedido. Nacen
'pendiente' y no afectan la reputación hasta que soporte los marca 'verificado'.
"""

import secrets
import string
from urllib.parse import quote

from core.errors import ApiError
from services import fleet_logic as fleet
from services import reputation_service

SUPPORT_EMAIL = "holahihola5@gmail.com"
CATEGORIES = ("calidad_agua", "no_llego", "litros_incompletos", "cobro_indebido", "trato", "otro")
CATEGORY_LABELS = {
    "calidad_agua": "Calidad del agua", "no_llego": "No llegó", "litros_incompletos": "Litros incompletos",
    "cobro_indebido": "Cobro indebido", "trato": "Trato", "otro": "Otro",
}
STATUSES = ("pendiente", "verificado", "descartado")
MAX_DESCRIPTION = 1000
_FOLIO_CHARS = string.ascii_uppercase + string.digits


def new_folio() -> str:
    return "AC-" + "".join(secrets.choice(_FOLIO_CHARS) for _ in range(6))


def mailto(folio, order_id, category, provider_name, plate, description) -> str:
    subject = f"Reporte {folio} · Pedido #{order_id}"
    body = "\n".join([
        f"Folio: {folio}", f"Categoría: {CATEGORY_LABELS[category]}", f"Pedido: #{order_id}",
        f"Pipa: {provider_name}" + (f" ({plate})" if plate else ""),
        f"Descripción: {description or '(sin descripción)'}",
    ])
    return f"mailto:{SUPPORT_EMAIL}?subject={quote(subject, safe='')}&body={quote(body, safe='')}"


def create_report(conn, order, household_id, category, description) -> dict:
    if category not in CATEGORIES:
        raise ApiError(400, "invalid_category", "category no es válida", {"allowed": list(CATEGORIES)})
    if description is not None and not isinstance(description, str):
        raise ApiError(400, "invalid_description", "description debe ser texto")
    description = description.strip()[:MAX_DESCRIPTION] if description and description.strip() else None
    member = conn.execute(
        "SELECT payment_status FROM order_members WHERE order_id = %s AND household_id = %s",
        (order["id"], household_id),
    ).fetchone()
    if not member:
        raise ApiError(403, "not_a_member", "No eres parte de esta orden")
    if member["payment_status"] != "confirmed" or order["provider_id"] is None:
        raise ApiError(409, "payment_required", "Solo puede reportar quien pagó este pedido")
    if conn.execute("SELECT 1 FROM reports WHERE order_id = %s AND household_id = %s",
                    (order["id"], household_id)).fetchone():
        raise ApiError(409, "already_reported", "Ya reportaste este pedido")
    prov = conn.execute("SELECT name, plate FROM providers WHERE id = %s", (order["provider_id"],)).fetchone()
    row = None
    for _ in range(8):
        row = conn.execute(
            """INSERT INTO reports (folio, order_id, household_id, provider_id, category, description)
               VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (folio) DO NOTHING
               RETURNING id, folio, category, status, created_at""",
            (new_folio(), order["id"], household_id, order["provider_id"], category, description),
        ).fetchone()
        if row:
            break
    if row is None:
        raise ApiError(500, "folio_failed", "No se pudo generar el folio")
    return {
        "report": {"id": row["id"], "folio": row["folio"], "category": row["category"],
                   "status": row["status"], "created_at": row["created_at"].isoformat()},
        "support": {"email": SUPPORT_EMAIL,
                    "mailto": mailto(row["folio"], order["id"], category, prov["name"], prov["plate"],
                                     description)},
    }


# ---------------------------------------------------------------- soporte
def _serialize(r) -> dict:
    return {
        "id": r["id"], "folio": r["folio"], "category": r["category"], "description": r["description"],
        "status": r["status"], "resolution_note": r["resolution_note"],
        "created_at": r["created_at"].isoformat(),
        "resolved_at": r["resolved_at"].isoformat() if r["resolved_at"] else None,
        "order": {"id": r["order_id"], "status": r["order_status"], "liters_total": r["liters_total"],
                  "total_price": float(r["total_price"]) if r["total_price"] is not None else None},
        "provider": {"id": r["provider_id"], "name": r["provider_name"], "plate": r["plate"],
                     "strikes": r["strikes"]},
        "household": {"id": r["household_id"], "name": r["household_name"]},
    }


_SELECT = """
    SELECT r.*, o.status AS order_status, o.liters_total, o.total_price,
           p.name AS provider_name, p.plate, p.strikes, h.name AS household_name
      FROM reports r JOIN orders o ON o.id = r.order_id
      JOIN providers p ON p.id = r.provider_id JOIN households h ON h.id = r.household_id
"""


def list_reports(conn, status=None) -> list:
    if status is not None and status not in STATUSES:
        raise ApiError(400, "invalid_status", "status no es válido")
    rows = conn.execute(_SELECT + (" WHERE r.status = %s" if status else "") + " ORDER BY r.id DESC",
                        (status,) if status else ()).fetchall()
    return [_serialize(r) for r in rows]


def resolve(conn, report_id, status, note) -> dict:
    if status not in ("verificado", "descartado"):
        raise ApiError(400, "invalid_status", "status debe ser 'verificado' o 'descartado'")
    if note is not None and not isinstance(note, str):
        raise ApiError(400, "invalid_note", "note debe ser texto")
    note = note.strip()[:1000] if note and note.strip() else None
    cur = conn.execute("SELECT * FROM reports WHERE id = %s FOR UPDATE", (report_id,)).fetchone()
    if not cur:
        raise ApiError(404, "report_not_found", "No existe el reporte")
    if cur["status"] != "pendiente":
        raise ApiError(409, "already_resolved", "Este reporte ya fue resuelto")
    t = fleet.now()
    conn.execute(
        """UPDATE reports SET status = %s, resolution_note = %s, resolved_at = to_timestamp(%s)
            WHERE id = %s""", (status, note, t, report_id))
    if status == "verificado":
        reputation_service.evaluate(conn, cur["provider_id"], now=t)
    return _serialize(conn.execute(_SELECT + " WHERE r.id = %s", (report_id,)).fetchone())
