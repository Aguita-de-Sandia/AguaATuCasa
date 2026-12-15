"""Autenticación con Clerk.

@require_user  lee `Authorization: Bearer <token de sesión de Clerk>`, lo valida
contra el JWKS de Clerk (CLERK_JWKS_URL), toma `sub` y busca o crea el
`household`. Deja en flask.g:
    g.user_id   -> sub de Clerk (o el X-User-Id del fallback)
    g.household -> fila de households (dict)

Perfiles dobles (API_V4.md): una misma cuenta puede registrarse como cliente
y como pipero, pero cada petición actúa con UN solo lado. El front lo manda en
`X-Agua-Side: cliente|proveedor` (fijo por pestaña). Sin el header se usa el
único lado registrado; si tiene los dos, hay que elegir (409 side_required).

@require_provider  exige el lado pipero activo y una pipa ligada; deja g.provider.
@require_client    exige el lado cliente activo.

Fallback para la demo: si ALLOW_DEV_AUTH=1, se acepta el header
`X-User-Id: demo_lupita` sin token. Nunca activarlo en producción real.
"""

import logging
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
        logging.getLogger(__name__).info("Token rechazado: %s", type(exc).__name__)
        raise ApiError(401, "invalid_token", "Tu sesión venció. Vuelve a iniciar sesión.") from exc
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


SIDES = ("cliente", "proveedor")


def has_client_side(h: dict) -> bool:
    if h.get("client_at") is not None:
        return True
    return h.get("role_locked_at") is not None and h.get("role") != "proveedor"


def has_provider_side(h: dict) -> bool:
    if h.get("provider_at") is not None:
        return True
    return h.get("role_locked_at") is not None and h.get("role") == "proveedor"


def registered_sides(h: dict) -> list:
    out = []
    if has_client_side(h):
        out.append("cliente")
    if has_provider_side(h):
        out.append("proveedor")
    return out


def requested_side():
    v = request.headers.get("X-Agua-Side", "").strip().lower()
    return v if v in SIDES else None


def active_side(h: dict):
    """Lado con el que actúa esta petición, o None si no se puede decidir."""
    sides = registered_sides(h)
    want = requested_side()
    if want:
        return want if want in sides else None
    return sides[0] if len(sides) == 1 else None


def _need_side(h: dict, side: str) -> None:
    sides = registered_sides(h)
    label = "pipero" if side == "proveedor" else "cliente"
    if not sides:
        raise ApiError(403, "role_mismatch",
                       "Primero elige si eres cliente o pipero para usar Agua en tu Casa.")
    if side not in sides:
        raise ApiError(403, "role_mismatch",
                       f"Tu cuenta no está registrada como {label}. Regístrate también como {label} "
                       "desde tu perfil.")
    want = requested_side()
    if want is None and len(sides) > 1:
        raise ApiError(409, "side_required", "Elige si entras como cliente o como pipero.")
    if want is not None and want != side:
        other = "pipero" if want == "proveedor" else "cliente"
        raise ApiError(403, "role_mismatch",
                       f"Estás en modo {other}. Cambia a modo {label} para hacer esto.")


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
        if not has_provider_side(g.household):
            raise ApiError(403, "not_a_provider", "Tu cuenta no está registrada como pipero")
        if not prov:
            raise ApiError(403, "not_a_provider", "Tu cuenta no está ligada a una pipa")
        _need_side(g.household, "proveedor")
        g.provider = prov
        return fn(*args, **kwargs)

    return wrapper


def require_onboarded_provider(fn):
    """Como @require_provider, pero exige haber terminado el alta de pipero (409 onboarding_required)."""

    @wraps(fn)
    @require_provider
    def wrapper(*args, **kwargs):
        if g.provider.get("onboarding_completed_at") is None:
            raise ApiError(409, "onboarding_required",
                           "Termina tu alta de pipero para recibir y atender pedidos.",
                           {"next_step": "onboarding"})
        return fn(*args, **kwargs)

    return wrapper


def require_client(fn):
    @wraps(fn)
    @require_user
    def wrapper(*args, **kwargs):
        _need_side(g.household, "cliente")
        return fn(*args, **kwargs)

    return wrapper
