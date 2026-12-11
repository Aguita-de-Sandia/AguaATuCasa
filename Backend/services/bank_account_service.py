"""Cuenta bancaria propia del proveedor, registrada en pey para recibir CoDi.

Cumplimiento: no hay cuenta concentradora; cada proveedor registra su CLABE y los QR de
sus pedidos se crean con su bankAccountId cuando codi_status == 'ACTIVE'. La CLABE
completa nunca se guarda ni se escribe en logs (solo los últimos 4 dígitos).
"""

import logging
import re

from clients import pey_client
from core.db import get_conn
from core.errors import ApiError
from repositories import codi_repo

log = logging.getLogger(__name__)

_WEIGHTS = (3, 7, 1)
_CLABE_RE = re.compile(r"^[0-9]{18}$")
ENTITIES = ("BUSINESS", "PERSON")
FIELD_MAX = 255


def clabe_is_valid(clabe) -> bool:
    """18 dígitos y dígito verificador correcto (pesos 3,7,1 repetidos, módulo 10)."""
    if not isinstance(clabe, str) or not _CLABE_RE.match(clabe):
        return False
    total = sum((int(d) * _WEIGHTS[i % 3]) % 10 for i, d in enumerate(clabe[:17]))
    return (10 - total % 10) % 10 == int(clabe[17])


def validate_bank_payload(body: dict) -> dict:
    """Valida localmente y devuelve el payload limpio para pey. Lanza 400 con `fields`."""
    errors = {}
    alias = body.get("alias")
    name = body.get("name")
    clabe = body.get("clabe")
    entity = body.get("entity")
    tax_id = body.get("taxId")

    alias = alias.strip() if isinstance(alias, str) else ""
    if not alias or len(alias) > FIELD_MAX:
        errors["alias"] = "alias es obligatorio (máximo 255 caracteres)"
    name = name.strip() if isinstance(name, str) else ""
    if not name or len(name) > FIELD_MAX:
        errors["name"] = "name es obligatorio (nombre legal completo, máximo 255 caracteres)"
    clabe = clabe.strip() if isinstance(clabe, str) else ""
    if not _CLABE_RE.match(clabe):
        errors["clabe"] = "La CLABE debe tener 18 dígitos"
    elif not clabe_is_valid(clabe):
        errors["clabe"] = "La CLABE no es válida (dígito verificador incorrecto)"
    if entity not in ENTITIES:
        errors["entity"] = "entity debe ser BUSINESS o PERSON"
    if tax_id not in (None, ""):
        tax_id = tax_id.strip().upper() if isinstance(tax_id, str) else ""
        if len(tax_id) not in (12, 13) or not tax_id.isalnum():
            errors["taxId"] = "El RFC debe tener 12 (moral) o 13 (física) caracteres"
    else:
        tax_id = None
    if errors:
        raise ApiError(400, "validation_error", "Datos de cuenta bancaria inválidos", {"fields": errors})
    payload = {"alias": alias, "name": name, "clabe": clabe, "entity": entity}
    if tax_id:
        payload["taxId"] = tax_id
    return payload


def serialize_bank(p: dict) -> dict | None:
    if not p.get("pey_bank_account_id"):
        return None
    return {
        "id": p["pey_bank_account_id"],
        "codi_status": p["codi_status"],
        "clabe_last4": p["clabe_last4"],
        "alias": p["bank_alias"],
        "name": p["bank_holder"],
        "entity": p["bank_entity"],
        "error_message": p["bank_error"],
    }


def register(provider_id: int, body: dict) -> dict:
    payload = validate_bank_payload(body)
    res = pey_client.register_bank_account(payload)  # POST: sin reintentos
    bank_id, status = res.get("id"), res.get("codiStatus")
    if not bank_id:
        raise ApiError(502, "pey_error", "pey no devolvió el id de la cuenta")
    with get_conn() as conn:
        p = codi_repo.save_provider_bank_account(
            conn, provider_id, bank_id=str(bank_id), codi_status=status or "PENDING",
            last4=payload["clabe"][-4:], alias=payload["alias"], holder=payload["name"],
            entity=payload["entity"],
        )
    log.info("Proveedor %s registró cuenta CoDi (estado %s)", provider_id, p["codi_status"])
    return serialize_bank(p)


def get_status(provider: dict) -> dict | None:
    """Cuenta del proveedor; si no está ACTIVE la refresca consultando a pey."""
    if not provider.get("pey_bank_account_id"):
        return None
    if provider.get("codi_status") != "ACTIVE":
        try:
            info = pey_client.get_bank_account(provider["pey_bank_account_id"])
        except ApiError as exc:
            # El sondeo no debe romper la pantalla: se devuelve el último estado guardado.
            log.warning("No se pudo refrescar la cuenta del proveedor %s: %s", provider["id"], exc.code)
            return serialize_bank(provider)
        status = info.get("codiStatus") or provider.get("codi_status")
        error = info.get("errorMessage") if status == "ERROR" else None
        with get_conn() as conn:
            provider = codi_repo.update_provider_bank_status(conn, provider["id"], status, error)
    return serialize_bank(provider)
