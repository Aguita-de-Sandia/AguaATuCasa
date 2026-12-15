"""Lectura centralizada de variables de entorno.

Se lee en cada llamada (no al importar) para que las pruebas y el arranque con
load_dotenv() vean siempre el valor vigente. Los secretos solo viven aquí, en el
entorno: nunca se escriben en logs ni en la base.
"""

import os

PEY_BASE_URL = "https://api.pey.mx"


def _flag(name: str, default: str = "0") -> bool:
    return os.environ.get(name, default).strip() == "1"


def database_url() -> str:
    url = os.environ.get("DATABASE_URL", "")
    if not url:
        raise RuntimeError("Falta DATABASE_URL")
    return url


def cors_origins() -> list:
    raw = os.environ.get("FRONTEND_URL", "http://localhost:5173")
    return [o.strip() for o in raw.split(",") if o.strip()]


def allow_dev_auth() -> bool:
    return _flag("ALLOW_DEV_AUTH")


def allow_simulated_payments() -> bool:
    """POST /api/orders/<id>/pay (pago simulado) solo existe con ALLOW_SIMULATED_PAYMENTS=1."""
    return _flag("ALLOW_SIMULATED_PAYMENTS")


def pey_api_key() -> str:
    return os.environ.get("PEY_API_KEY", "").strip()


def pey_webhook_secret() -> str:
    return os.environ.get("PEY_WEBHOOK_SECRET", "").strip()


def gemini_api_key() -> str:
    return os.environ.get("GEMINI_API_KEY", "").strip()


def gemini_model() -> str:
    return os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")


def admin_token() -> str:
    """Token de soporte para /api/admin/*. Vacío = los endpoints de admin responden 404."""
    return os.environ.get("ADMIN_TOKEN", "").strip()


def platform_clabe() -> str:
    """CLABE de la plataforma para las liquidaciones semanales (vacía = pedir los datos a soporte)."""
    return os.environ.get("PLATFORM_CLABE", "").strip()


# Destino real de los cobros de demostración: una cuenta demo de pey cuyo titular es Ramón
# (NO es integrante del equipo ni la cuenta de la pipa). Única fuente del texto: lo repiten
# /api/config/payments, el cobro serializado y, por ahí, todo el frontend.
DEMO_RECEIVER_HOLDER = "Ramón"
DEMO_RECEIVER = "cuenta demo de pey (titular: Ramón)"
DEMO_RECEIVER_LABEL = "Cuenta demo de pey (titular: Ramón)"


def demo_message(cap) -> str:
    """Mensaje único y verdadero sobre el cobro de demostración (cap = Decimal del tope)."""
    amount = f"${cap:.2f}"
    return ("En producción, cada pipa tiene su propia cuenta de pey y el pago de cada hogar llega "
            f"directo a ella. Por ahora, solo con fines demostrativos, los cobros de {amount} llegan a una "
            f"única cuenta demo de pey (titular: {DEMO_RECEIVER_HOLDER}).")


def demo_charge_cap():
    """Tope por cobro CoDi del demo (MXN) como Decimal, o None si está desactivado.

    DEMO_CHARGE_CAP: sin definir = "0.01"; vacío o "0" = sin tope. Un valor inválido o
    negativo se trata como el default (del lado seguro: nunca cobra de más).
    """
    from decimal import Decimal, InvalidOperation

    raw = os.environ.get("DEMO_CHARGE_CAP")
    raw = "0.01" if raw is None else raw.strip()
    if raw == "":
        return None
    try:
        cap = Decimal(raw)
    except InvalidOperation:
        return Decimal("0.01")
    if not cap.is_finite() or cap < 0:
        return Decimal("0.01")
    return cap if cap > 0 else None
