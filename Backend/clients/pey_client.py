"""Cliente HTTP de la API de pey (https://docs.pey.mx).

OJO: pey no tiene sandbox; toda llamada va a producción y mueve dinero real.
Por eso las pruebas automáticas deben simular este módulo (monkeypatch de
`request` o de las funciones públicas) y nunca llegar a la red.

Reglas:
- Bearer PEY_API_KEY, timeout de 30 s.
- Nunca se reintenta un POST (la creación no es idempotente: duplicaría el QR).
- Los errores se tipifican en PeyError (subclase de ApiError):
    400 de pey      -> 502 pey_rejected      (con el mensaje de pey si viene)
    429             -> 503 pey_rate_limited
    5xx / timeout / red -> 503 pey_unavailable
    otros (401/403/404...) -> 502 pey_error
- Ni la API key ni cuerpos con datos sensibles se escriben en logs.
"""

import logging

import requests

from core import config
from core.errors import ApiError

log = logging.getLogger(__name__)

TIMEOUT_S = 30


class PeyError(ApiError):
    """Error al hablar con pey. `pey_status` es el HTTP de pey (None si no hubo respuesta)."""

    def __init__(self, status: int, code: str, message: str, pey_status: int | None = None):
        super().__init__(status, code, message)
        self.pey_status = pey_status


def _pey_message(resp) -> str | None:
    """Mensaje de error de pey. El formato del cuerpo no está documentado: se intenta con
    claves comunes y, si no hay, se devuelve None."""
    try:
        data = resp.json()
    except ValueError:
        return None
    if isinstance(data, dict):
        for key in ("message", "error", "errorMessage"):
            val = data.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()[:300]
    return None


def request(method: str, path: str, *, json: dict | None = None, params: dict | None = None):
    """Llama a pey y devuelve el JSON (200 o 201). Lanza PeyError si algo falla."""
    key = config.pey_api_key()
    if not key:
        raise PeyError(503, "pey_not_configured", "Falta PEY_API_KEY en el servidor")
    headers = {
        "Authorization": f"Bearer {key}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    try:
        resp = requests.request(
            method, config.PEY_BASE_URL + path, headers=headers, json=json, params=params,
            timeout=TIMEOUT_S,
        )
    except (requests.Timeout, requests.ConnectionError) as exc:
        log.warning("pey %s %s sin respuesta: %s", method, _safe_path(path), type(exc).__name__)
        raise PeyError(503, "pey_unavailable", "pey no respondió; intenta de nuevo en un momento") from exc
    except requests.RequestException as exc:
        log.warning("pey %s %s falló: %s", method, _safe_path(path), type(exc).__name__)
        raise PeyError(503, "pey_unavailable", "No se pudo contactar a pey") from exc

    code = resp.status_code
    if code in (200, 201):
        try:
            return resp.json()
        except ValueError as exc:
            raise PeyError(502, "pey_error", "Respuesta inválida de pey", code) from exc
    log.warning("pey %s %s -> HTTP %s", method, _safe_path(path), code)
    if code == 400:
        msg = _pey_message(resp)
        raise PeyError(502, "pey_rejected", f"pey rechazó la solicitud: {msg}" if msg else "pey rechazó la solicitud", code)
    if code == 429:
        raise PeyError(503, "pey_rate_limited", "pey limitó las solicitudes; intenta en unos segundos", code)
    if code >= 500:
        raise PeyError(503, "pey_unavailable", "pey no está disponible; intenta de nuevo", code)
    raise PeyError(502, "pey_error", f"pey respondió con un error ({code})", code)


def _safe_path(path: str) -> str:
    """Ruta sin el identificador final (los ids de QR/cuenta no hacen falta en logs)."""
    parts = path.split("/")
    return "/".join(parts[:3]) if len(parts) > 3 else path


# ---------------------------------------------------------------- QR CoDi
def create_qr(payload: dict) -> dict:
    """POST /codi/qr -> {"id", "qrString", "qrImage"?}."""
    return request("POST", "/codi/qr", json=payload)


def qr_transactions(qr_id: str) -> list:
    """GET /transaction/codi/qr/:id, paginando con nextToken. Devuelve todos los items."""
    items, token = [], None
    for _ in range(50):  # tope defensivo de páginas
        page = request("GET", f"/transaction/codi/qr/{qr_id}", params={"nextToken": token} if token else None)
        items.extend(page.get("items") or [])
        token = page.get("nextToken")
        if not token:
            break
    return items


# ---------------------------------------------------------------- push CoDi
def create_push(payload: dict) -> dict:
    """POST /codi/pn -> {"transactionId", "codiId"}. Sin reintentos: duplicaría la notificación."""
    return request("POST", "/codi/pn", json=payload)


def get_transaction(transaction_id: str) -> dict:
    """GET /transaction/:id -> {"id","amount","status": PENDING|PAID,"datePaid"?,"metadata"?...}."""
    return request("GET", f"/transaction/{transaction_id}")


# ---------------------------------------------------------------- cuentas bancarias
def register_bank_account(payload: dict) -> dict:
    """POST /bank-account -> {"id", "codiStatus"}."""
    return request("POST", "/bank-account", json=payload)


def get_bank_account(bank_account_id: str) -> dict:
    """GET /bank-account/:id -> {"id","alias","name","clabe","entity","codiStatus","errorMessage"?...}."""
    return request("GET", f"/bank-account/{bank_account_id}")
