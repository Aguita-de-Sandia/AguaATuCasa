"""Cobros CoDi con pey: crear/reusar el QR de un miembro, conciliar y aplicar pagos.

Flujo (api -> servicio -> repositorio -> cliente):
  create_charge   POST /api/orders/<id>/codi/charge
  get_charge      GET  /api/orders/<id>/codi/charge   (concilia con pey cada >5 s)
  apply_payment   compartido por el webhook y la conciliación; idempotente por
                  codi_payments.transaction_id (UNIQUE).
  handle_webhook  eventos verificados de pey (codi.qr.payment_received, bank.account.updated)

El monto SIEMPRE sale de order_members.share; nunca del cliente. Un pago solo se
da por bueno con un webhook verificado o con una transacción PAID consultada a pey.
"""

import logging
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from clients import pey_client
from core import config
from core.db import get_conn
from core.errors import ApiError
from core.utils import money, num
from repositories import codi_repo
from repositories.orders_repo import get_my_member, get_order, lock_order, touch
from services.onboarding_service import normalize_phone
from services import fleet_logic as fleet
from services import funding_service
from services.order_service import fund_if_complete
from services.order_view import serialize_order

log = logging.getLogger(__name__)

QR_EXPIRATION_S = 900          # pey exige >= 360 si no es 0
RECONCILE_MIN_AGE_S = 5
CONCEPT_MAX = 40
CHARGE_COOLDOWN_S = 30         # mínimo entre dos cobros nuevos del mismo miembro y tipo
_NUM_REF_RE = re.compile(r"^[0-9]{1,7}$")


# ---------------------------------------------------------------- serialización
def demo_info() -> dict | None:
    """{"cap", "receiver"} si el tope demo está activo; None si no."""
    cap = config.demo_charge_cap()
    if cap is None:
        return None
    return {"cap": num(cap), "receiver": config.DEMO_RECEIVER_LABEL, "message": config.demo_message(cap)}


def charged_amount_for(share) -> Decimal:
    """Lo que realmente se le pide a pey: min(parte real, DEMO_CHARGE_CAP)."""
    share = money(share)
    cap = config.demo_charge_cap()
    return min(share, money(cap)) if cap is not None else share


def serialize_charge(conn, charge_id: int) -> dict:
    c = codi_repo.charge_view_row(conn, charge_id)
    if c["bank_account_id"]:
        payee = {"name": c["provider_name"], "kind": "provider"}
    else:
        payee = {"name": config.DEMO_RECEIVER_LABEL, "kind": "platform_test"}
    return {
        "id": c["id"],
        "qr_id": c["qr_id"],
        "qr_string": c["qr_string"],
        "kind": c["kind"],
        "phone_last4": c["phone_last4"],
        "amount": num(c["amount"]),
        "charged_amount": num(c["charged_amount"] if c["charged_amount"] is not None else c["amount"]),
        "demo": demo_info(),
        "paid_amount": num(c["paid_amount"]),
        "concept": c["concept"],
        "expires_at": c["expires_at"].isoformat() if c["expires_at"] else None,
        "status": c["status"],
        "payee": payee,
        "folio": f"CD-{c['id']}",
        "num_ref": c["num_ref"],
        "created_at": c["created_at"].isoformat() if c["created_at"] else None,
        "paid_at": c["paid_at"].isoformat() if c["paid_at"] else None,
    }


# ---------------------------------------------------------------- crear cargo
def _expire_stale(conn, member_id: int) -> None:
    """Los cargos pendientes cuyo plazo pasó se marcan vencidos antes de decidir si se reusan."""
    for c in codi_repo.pending_charges(conn, member_id):
        codi_repo.expire_if_due(conn, c["id"])


def _enforce_cooldown(conn, member_id: int, kind: str) -> None:
    """429 si el miembro ya creó un cobro del mismo tipo hace menos de CHARGE_COOLDOWN_S."""
    elapsed = codi_repo.seconds_since_last_charge(conn, member_id, kind)
    if elapsed is not None and elapsed < CHARGE_COOLDOWN_S:
        wait = max(1, int(CHARGE_COOLDOWN_S - elapsed) + 1)
        raise ApiError(429, "charge_rate_limited",
                       f"Acabas de generar un cobro. Espera {wait} s para generar otro.",
                       {"details": {"retry_after": wait}})


def build_concept(order_id: int) -> str:
    return f"Agua en tu Casa · Pedido #{order_id}"[:CONCEPT_MAX]


def build_num_ref(order_id: int) -> str:
    ref = str(order_id)
    return ref if _NUM_REF_RE.match(ref) else "0"


def create_charge(household_id: int, order_id: int) -> tuple[dict, int]:
    """Devuelve ({"charge", "order"}, http_status): 201 si se creó el QR, 200 si se reusó."""
    with get_conn() as conn:
        # El bloqueo de la orden evita dos QR simultáneos para el mismo miembro.
        order = lock_order(conn, order_id)
        me = get_my_member(conn, order_id, household_id)
        funding_service.require_not_expired(order, fleet.now())
        if order["status"] != "accepted" or not order["provider_id"]:
            raise ApiError(409, "order_not_accepted", "La orden aún no está aceptada por todos")
        if me["accepted_version"] != order["version"]:
            raise ApiError(409, "version_conflict", "Debes aceptar la versión vigente antes de pagar",
                           {"current_version": order["version"]})
        if me["payment_status"] == "confirmed":
            raise ApiError(409, "already_paid", "Tu parte ya está pagada")
        if me["share"] is None or money(me["share"]) <= 0:
            raise ApiError(409, "share_not_set", "Tu parte de la orden aún no tiene monto")

        _expire_stale(conn, me["id"])
        existing = codi_repo.reusable_charge(conn, me["id"], "qr")
        if existing:
            return {"charge": serialize_charge(conn, existing["id"]),
                    "order": serialize_order(conn, order_id, household_id)}, 200
        _enforce_cooldown(conn, me["id"], "qr")

        share = money(me["share"])           # el monto lo manda el servidor, no el cliente
        charged = charged_amount_for(share)  # tope demo: nunca más de DEMO_CHARGE_CAP
        prov = codi_repo.get_provider(conn, order["provider_id"])
        bank_id = prov["pey_bank_account_id"] if prov and prov.get("codi_status") == "ACTIVE" else None
        concept = build_concept(order_id)
        num_ref = build_num_ref(order_id)
        payload = {
            "amount": float(charged),
            "concept": concept,
            "expiration": QR_EXPIRATION_S,
            "numRef": num_ref,
            "metadata": {"orderId": str(order_id), "memberId": str(me["id"])},
        }
        if bank_id:
            payload["bankAccountId"] = bank_id
        # Sin reintentos: un POST repetido podría duplicar el QR (ver clients/pey_client.py).
        qr = pey_client.create_qr(payload)
        qr_id, qr_string = qr.get("id"), qr.get("qrString")
        if not qr_id or not qr_string:
            raise ApiError(502, "pey_error", "pey no devolvió el QR")
        charge = codi_repo.insert_charge(
            conn, order_id=order_id, member_id=me["id"], qr_id=str(qr_id), qr_string=qr_string,
            amount=share, charged_amount=charged, concept=concept, num_ref=num_ref,
            bank_account_id=bank_id, expires_in_s=QR_EXPIRATION_S,
        )
        touch(conn, order_id)
        return {"charge": serialize_charge(conn, charge["id"]),
                "order": serialize_order(conn, order_id, household_id)}, 201


def create_push_charge(household_id: int, order_id: int, phone_raw) -> tuple[dict, int]:
    """Cobro por notificación CoDi (POST /codi/pn). 201 si se creó, 200 si se reusó uno vigente."""
    phone = normalize_phone(phone_raw)       # 400 validation_error {fields: {phone}}
    last4 = phone[-4:]
    with get_conn() as conn:
        order = lock_order(conn, order_id)
        me = get_my_member(conn, order_id, household_id)
        funding_service.require_not_expired(order, fleet.now())
        if order["status"] != "accepted" or not order["provider_id"]:
            raise ApiError(409, "order_not_accepted", "La orden aún no está aceptada por todos")
        if me["accepted_version"] != order["version"]:
            raise ApiError(409, "version_conflict", "Debes aceptar la versión vigente antes de pagar",
                           {"current_version": order["version"]})
        if me["payment_status"] == "confirmed":
            raise ApiError(409, "already_paid", "Tu parte ya está pagada")
        if me["share"] is None or money(me["share"]) <= 0:
            raise ApiError(409, "share_not_set", "Tu parte de la orden aún no tiene monto")

        _expire_stale(conn, me["id"])
        existing = codi_repo.reusable_charge(conn, me["id"], "push", last4)
        if existing:
            return {"charge": serialize_charge(conn, existing["id"]),
                    "order": serialize_order(conn, order_id, household_id)}, 200
        _enforce_cooldown(conn, me["id"], "push")

        share = money(me["share"])
        charged = charged_amount_for(share)
        prov = codi_repo.get_provider(conn, order["provider_id"])
        bank_id = prov["pey_bank_account_id"] if prov and prov.get("codi_status") == "ACTIVE" else None
        concept = build_concept(order_id)
        num_ref = build_num_ref(order_id)
        payload = {
            "amount": float(charged),
            "phoneNumber": phone,
            "concept": concept,
            "expiration": QR_EXPIRATION_S,
            "numRef": num_ref,
            "metadata": {"orderId": str(order_id), "memberId": str(me["id"])},
        }
        if bank_id:
            payload["bankAccountId"] = bank_id
        # Sin reintentos: un POST repetido mandaría otra notificación al celular.
        res = pey_client.create_push(payload)
        tx_id = res.get("transactionId")
        if not tx_id:
            raise ApiError(502, "pey_error", "pey no devolvió la solicitud de cobro")
        charge = codi_repo.insert_charge(
            conn, order_id=order_id, member_id=me["id"], amount=share, charged_amount=charged,
            concept=concept, num_ref=num_ref, bank_account_id=bank_id, expires_in_s=QR_EXPIRATION_S,
            kind="push", pey_transaction_id=str(tx_id), phone_last4=last4,
        )
        touch(conn, order_id)
        return {"charge": serialize_charge(conn, charge["id"]),
                "order": serialize_order(conn, order_id, household_id)}, 201


# ---------------------------------------------------------------- consultar / conciliar
def _fetch_paid_items(charge) -> list | None:
    """Pagos PAID que pey reporta para el cargo (None si no se pudo consultar)."""
    try:
        if charge["kind"] == "push":
            tx = pey_client.get_transaction(charge["pey_transaction_id"])
            if str(tx.get("status", "")).upper() != "PAID":
                return []
            base = (tx.get("amountBreakdown") or {}).get("base")
            return [{**tx, "transactionId": tx.get("id") or charge["pey_transaction_id"],
                     "amount": base if base is not None else tx.get("amount")}]
        items = pey_client.qr_transactions(charge["qr_id"])
        return [i for i in items if str(i.get("status", "")).upper() == "PAID"]
    except ApiError as exc:
        log.warning("No se pudo conciliar el cargo %s: %s", charge["id"], exc.code)
        return None


def get_charge(household_id: int, order_id: int) -> dict:
    with get_conn() as conn:
        get_order(conn, order_id)
        me = get_my_member(conn, order_id, household_id)
        charge = codi_repo.latest_charge(conn, me["id"])
        due = [c for c in codi_repo.pending_charges(conn, me["id"])
               if codi_repo.needs_reconcile(conn, c["id"], RECONCILE_MIN_AGE_S)]

    # Las consultas a pey van fuera de la transacción para no mantener la orden bloqueada.
    fetched = [(c, _fetch_paid_items(c)) for c in due]

    with get_conn() as conn:
        if charge:
            lock_order(conn, order_id)
            for c, paid in fetched:
                if paid is not None:
                    for item in paid:
                        _apply_item(conn, c["id"], item, "reconcile")
                    codi_repo.touch_reconciled(conn, c["id"])
            for c in codi_repo.pending_charges(conn, me["id"]):
                codi_repo.expire_if_due(conn, c["id"])
        return {
            "charge": serialize_charge(conn, charge["id"]) if charge else None,
            "order": serialize_order(conn, order_id, household_id),
            "last_push_phone_last4": codi_repo.last_push_phone_last4(conn, household_id),
        }


def _apply_item(conn, charge_id: int, item: dict, source: str) -> dict:
    """Aplica un elemento PAID de /transaction/codi/qr/:id o de /transaction/:id (push)."""
    return apply_payment(
        conn,
        charge_id=charge_id,
        transaction_id=item.get("transactionId") or item.get("id"),
        amount=item.get("amount"),
        date_paid=item.get("datePaid"),
        tracking_key=((item.get("metadata") or {}).get("trackingKey")),
        source=source,
    )


# ---------------------------------------------------------------- aplicar pago
def _to_datetime(ts) -> datetime | None:
    try:
        return datetime.fromtimestamp(float(ts), timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def apply_payment(conn, *, charge_id: int, transaction_id, amount, date_paid, tracking_key,
                  source: str) -> dict:
    """Registra un pago recibido y, si cubre la parte del miembro, lo confirma.

    Idempotente: el mismo transaction_id solo se aplica una vez. Debe llamarse dentro de
    una transacción (webhook o conciliación). Devuelve {"applied", "confirmed", "funded"}.
    """
    if not transaction_id:
        raise ValueError("pago sin transactionId")
    try:
        paid = money(Decimal(str(amount)))
    except (InvalidOperation, TypeError, ValueError):
        raise ValueError("pago con monto inválido")

    charge = codi_repo.get_charge(conn, charge_id)
    order = lock_order(conn, charge["order_id"])
    member = conn.execute(
        "SELECT * FROM order_members WHERE id = %s FOR UPDATE", (charge["member_id"],)
    ).fetchone()

    row = codi_repo.insert_payment(
        conn, transaction_id=str(transaction_id), charge_id=charge_id, member_id=member["id"],
        amount=paid, date_paid=_to_datetime(date_paid), tracking_key=tracking_key, source=source,
    )
    if row is None:
        return {"applied": False, "confirmed": False, "funded": False}

    total = money(codi_repo.member_paid_total(conn, member["id"]))
    share = money(member["share"]) if member["share"] is not None else None
    # Con el tope demo el cargo pidió menos que la parte: ese monto es el que debe cubrirse.
    required = share
    demo_capped = False
    if share is not None and charge["charged_amount"] is not None and money(charge["charged_amount"]) < share:
        required, demo_capped = money(charge["charged_amount"]), True
    # La parte se registra como pagada completa (paid_amount = parte real) cuando aplicó el tope.
    recorded = share if demo_capped else total
    result = {"applied": True, "confirmed": False, "funded": False}

    if required is None or total < required:
        # Pago parcial (un QR admite varios): queda registrado hasta completar la parte.
        log.info("Pago parcial CoDi: cargo %s miembro %s", charge_id, member["id"])
        return result
    if total > required:
        log.warning("Sobrepago CoDi para revisión: orden %s miembro %s (pagado %s, parte %s)",
                    order["id"], member["id"], total, required)

    if member["payment_status"] == "confirmed":
        if member["payment_mode"] == "codi":
            codi_repo.update_member_paid_amount(conn, member["id"], recorded)
        else:
            log.warning("Pago CoDi sobre una parte ya pagada por otro medio: orden %s miembro %s",
                        order["id"], member["id"])
        return result
    if order["status"] != "accepted":
        # Dinero recibido cuando la orden ya no está aceptada (cancelada, cambió la oferta...).
        log.warning("Pago CoDi recibido con la orden %s en estado %s; requiere revisión manual",
                    order["id"], order["status"])
        return result

    codi_repo.confirm_member_codi(conn, member["id"], str(transaction_id), recorded)
    codi_repo.mark_paid(conn, charge_id)
    touch(conn, order["id"])
    result["confirmed"] = True
    result["funded"] = fund_if_complete(conn, order["id"])
    return result


# ---------------------------------------------------------------- webhooks
def handle_webhook(webhook_id: str, event: dict) -> dict:
    """Procesa un evento ya verificado, en UNA transacción.

    Si algo falla se lanza la excepción: el registro del webhook_id se revierte y pey
    reintentará. Devuelve {"duplicate": bool, "handled": bool}.
    """
    etype = event.get("type") if isinstance(event, dict) else None
    with get_conn() as conn:
        if not codi_repo.register_webhook_event(conn, webhook_id, etype):
            return {"duplicate": True, "handled": False}
        if etype == "codi.qr.payment_received":
            handled = _on_qr_payment(conn, event)
        elif etype == "codi.pn.payment_received":
            handled = _on_push_payment(conn, event)
        elif etype == "bank.account.updated":
            handled = _on_bank_updated(conn, event)
        else:
            handled = False
        return {"duplicate": False, "handled": handled}


def _on_qr_payment(conn, event: dict) -> bool:
    charge = codi_repo.get_charge_by_qr(conn, str(event.get("codiQrId") or ""))
    if not charge:
        log.warning("Pago CoDi de un QR desconocido (%s); se ignora", event.get("codiQrId"))
        return False
    apply_payment(
        conn,
        charge_id=charge["id"],
        transaction_id=event.get("transactionId"),
        amount=event.get("amount"),
        date_paid=event.get("datePaid"),
        tracking_key=((event.get("metadata") or {}).get("trackingKey")),
        source="webhook",
    )
    return True


def _on_push_payment(conn, event: dict) -> bool:
    tx = str(event.get("transactionId") or "")
    charge = codi_repo.get_charge_by_pey_tx(conn, tx) if tx else None
    if not charge:
        log.warning("Pago push CoDi de una solicitud desconocida; se ignora")
        return False
    apply_payment(
        conn,
        charge_id=charge["id"],
        transaction_id=tx,
        amount=event.get("amount"),
        date_paid=event.get("datePaid"),
        tracking_key=((event.get("metadata") or {}).get("trackingKey")),
        source="webhook",
    )
    return True


def _on_bank_updated(conn, event: dict) -> bool:
    bank_id, status = event.get("bankAccountId"), event.get("codiStatus")
    if not bank_id or not status:
        return False
    return codi_repo.set_provider_status_by_bank_id(conn, str(bank_id), str(status)) > 0
