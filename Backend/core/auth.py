"""Autenticación con Clerk.

@require_user  lee `Authorization: Bearer <token de sesión de Clerk>`, lo valida
contra el JWKS de Clerk (CLERK_JWKS_URL), toma `sub` y busca o crea el
`household`. Deja en flask.g:
    g.user_id   -> sub de Clerk (o el X-User-Id del fallback)
    g.household -> fila de households (dict)

@require_provider  además exige que el usuario sea dueño de una pipa
(providers.clerk_user_id = sub), que su cuenta sea del lado pipero
(households.role = 'proveedor') y deja g.provider.

@require_client  exige una cuenta con rol fijado del lado cliente (API_V3.md §1):
role_locked_at no nulo y role distinto de 'proveedor'.

Fallback para la demo: si ALLOW_DEV_AUTH=1, se acepta el header
`X-User-Id: demo_lupita` sin token. Nunca activarlo en producción real.
"""

import os
from functools import wraps

import jwt
from flask import g, request

from core.db import get_conn
from core.errors import ApiError

_jwks_client = None


def _jwks():
    global _jwks_client
    if _jwks_client is None:
        url = os.environ.get("CLERK_JWKS_URL")
        if not url:
            raise ApiError(500, "auth_not_configured", "Falta CLERK_JWKS_URL")
        _jwks_client = jwt.PyJWKClient(url, cache_keys=True)
    return _jwks_client


def _verify_clerk_token(token: str) -> str:
    try:
        key = _jwks().get_signing_key_from_jwt(token).key
        claims = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            options={"verify_aud": False},
            leeway=30,
        )
    except ApiError:
        raise
    except Exception as exc:  # token vencido, firma inválida, JWKS caído...
        raise ApiError(401, "invalid_token", f"Token inválido: {exc}") from exc
    issuer = os.environ.get("CLERK_ISSUER")
    if issuer and claims.get("iss") != issuer:
        raise ApiError(401, "invalid_token", "Emisor del token no válido")
    sub = claims.get("sub")
    if not sub:
        raise ApiError(401, "invalid_token", "El token no trae sub")
    return sub


def current_user_id() -> str:
    header = request.headers.get("Authorization", "")
    if header.startswith("Bearer "):
        return _verify_clerk_token(header[7:].strip())
    if os.environ.get("ALLOW_DEV_AUTH") == "1":
        dev_id = request.headers.get("X-User-Id", "").strip()
        if dev_id:
            return dev_id
    raise ApiError(401, "unauthorized", "Falta Authorization: Bearer <token>")


def _get_or_create_household(user_id: str) -> dict:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM households WHERE clerk_user_id = %s", (user_id,)
        ).fetchone()
        if row:
            return row
        return conn.execute(
            """INSERT INTO households (clerk_user_id) VALUES (%s)
               ON CONFLICT (clerk_user_id) DO UPDATE SET clerk_user_id = EXCLUDED.clerk_user_id
               RETURNING *""",
            (user_id,),
        ).fetchone()


def require_user(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        g.user_id = current_user_id()
        g.household = _get_or_create_household(g.user_id)
        return fn(*args, **kwargs)

    return wrapper


def require_provider(fn):
    @wraps(fn)
    @require_user
    def wrapper(*args, **kwargs):
        with get_conn() as conn:
            prov = conn.execute(
                "SELECT * FROM providers WHERE clerk_user_id = %s", (g.user_id,)
            ).fetchone()
        if not prov:
            raise ApiError(403, "not_a_provider", "Tu cuenta no está ligada a una pipa")
        if g.household["role"] != "proveedor":
            raise ApiError(403, "not_a_provider", "Tu cuenta no está registrada como pipero")
        g.provider = prov
        return fn(*args, **kwargs)

    return wrapper


def require_client(fn):
    @wraps(fn)
    @require_user
    def wrapper(*args, **kwargs):
        h = g.household
        if h["role"] == "proveedor":
            raise ApiError(403, "role_mismatch",
                           "Esta cuenta es de pipero; los pedidos se hacen desde una cuenta de cliente.")
        if h.get("role_locked_at") is None:
            raise ApiError(403, "role_mismatch",
                           "Primero elige si eres cliente o pipero para usar Agua en tu Casa.")
        return fn(*args, **kwargs)

    return wrapper
