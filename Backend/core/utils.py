"""Utilidades puras: dinero, reparto y códigos."""

import secrets
import string
from decimal import ROUND_HALF_UP, Decimal

from core.errors import ApiError

CENT = Decimal("0.01")


def money(x) -> Decimal:
    return Decimal(str(x)).quantize(CENT, rounding=ROUND_HALF_UP)


def num(x):
    """Decimal -> int si es entero, si no float (para JSON limpio)."""
    if x is None:
        return None
    d = Decimal(str(x))
    return int(d) if d == d.to_integral_value() else float(d)


def split(total, members):
    """Reparte `total` según litros.

    members: lista de dicts con "id" y "liters" (en orden estable).
    share_i = round(total * liters_i / suma_litros, 2); el último absorbe los
    centavos para que la suma sea exactamente `total`.
    Devuelve {member_id: Decimal}.
    """
    total = money(total)
    members = list(members)
    if not members:
        return {}
    suma = sum(int(m["liters"]) for m in members)
    if suma <= 0:
        raise ApiError(400, "invalid_liters", "La suma de litros debe ser mayor a 0")
    shares = {}
    acc = Decimal("0")
    for m in members[:-1]:
        s = money(total * int(m["liters"]) / suma)
        shares[m["id"]] = s
        acc += s
    shares[members[-1]["id"]] = total - acc
    return shares


def new_invite_code(n: int = 6) -> str:
    alphabet = string.ascii_uppercase + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(n))
