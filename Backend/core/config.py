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
