"""Perfil del usuario: /api/me, cambio de rol (datos de la pipa) y catálogo de proveedores."""

import os

from core.db import get_conn
from core.errors import ApiError
from core.utils import num
from services import contract_service
from services import fleet_logic as fleet
from services.fleet_logic import tier_for


def side_of(role) -> str:
    return "proveedor" if role == "proveedor" else "cliente"


def _side_label(side: str) -> str:
    return "pipero" if side == "proveedor" else "cliente"


def provider_json(p) -> dict:
    return {
        "id": p["id"],
        "name": p["name"],
        "zone": p["zone"],
        "capacity_l": p["capacity_l"],
        "price_per_1000": num(p["price_per_1000"]),
        "fixed_fee": num(p["fixed_fee"]),
        "min_total": num(p["min_total"]),
        "wallet_address": p["wallet_address"],
        "interview_done": bool(p.get("interview_done")),
        "driver": p.get("driver_name"),
        "plate": p.get("plate"),
        "rating": num(p.get("rating_avg")) or 0,
        "rating_count": p.get("rating_count") or 0,
        "tier": tier_for(p.get("rating_avg"), p.get("rating_count")),
        "codi_status": p.get("codi_status"),
    }


def get_me(household: dict, user_id: str) -> dict:
    with get_conn() as conn:
        prov = conn.execute("SELECT * FROM providers WHERE clerk_user_id = %s", (user_id,)).fetchone()
        penalties = contract_service.penalties_summary(conn, household, prov, fleet.now())
    locked = household.get("role_locked_at") is not None
    return {
        "id": household["id"],
        "name": household["name"],
        "role": household["role"],
        "role_locked": locked,
        "side": side_of(household["role"]) if locked else None,
        "penalties": penalties,
        "address": household["address"],
        "wallet_address": household["wallet_address"],
        "interface": "proveedor" if household["role"] == "proveedor" else "cliente",
        "provider": provider_json(prov) if prov else None,
    }


def set_role(household: dict, user_id: str, body: dict) -> dict:
    role = body.get("role")
    if role not in ("solicitante", "vecino", "proveedor"):
        raise ApiError(400, "invalid_role", "role debe ser solicitante, vecino o proveedor")
    name = body.get("name") or household["name"]
    address = body.get("address") or household["address"]
    wallet = body.get("wallet_address") or household["wallet_address"]
    with get_conn() as conn:
        cur = conn.execute("SELECT * FROM households WHERE id = %s FOR UPDATE", (household["id"],)).fetchone()
        if cur["role_locked_at"] is not None:
            have, want = side_of(cur["role"]), side_of(role)
            if have != want:
                raise ApiError(
                    409, "role_locked",
                    f"Esta cuenta ya está registrada como {_side_label(have)}. Para usar Agua en tu Casa "
                    f"como {_side_label(want)} crea otra cuenta con otro correo.",
                )
        h = conn.execute(
            """UPDATE households SET role = %s, name = %s, address = %s, wallet_address = %s,
                      role_locked_at = COALESCE(role_locked_at, now())
                WHERE id = %s RETURNING *""",
            (role, name, address, wallet, household["id"]),
        ).fetchone()
        provider = None
        if role == "proveedor":
            # Datos de la pipa (P01 · Ofrecer servicio). Se crean o actualizan.
            p = body.get("provider") or {}
            existing = conn.execute(
                "SELECT * FROM providers WHERE clerk_user_id = %s", (user_id,)
            ).fetchone()
            claim_id = body.get("claim_provider_id")
            if not existing and claim_id and os.environ.get("DEMO_CLAIM_PROVIDERS") == "1":
                # Demo con Clerk: la cuenta de proveedor se queda con una pipa
                # sembrada (p. ej. Pipas Don Beto) para recibir sus pedidos.
                existing = conn.execute(
                    "UPDATE providers SET clerk_user_id = %s WHERE id = %s RETURNING *",
                    (user_id, int(claim_id)),
                ).fetchone()
            if existing and not body.get("provider"):
                provider = existing
            elif existing:
                provider = conn.execute(
                    """UPDATE providers SET
                           name = COALESCE(%s, name), zone = COALESCE(%s, zone),
                           capacity_l = COALESCE(%s, capacity_l),
                           price_per_1000 = COALESCE(%s, price_per_1000),
                           fixed_fee = COALESCE(%s, fixed_fee),
                           min_total = COALESCE(%s, min_total),
                           wallet_address = COALESCE(%s, wallet_address)
                     WHERE id = %s RETURNING *""",
                    (
                        p.get("name"), p.get("zone"), p.get("capacity_l"),
                        p.get("price_per_1000"), p.get("fixed_fee"), p.get("min_total"),
                        p.get("wallet_address") or wallet, existing["id"],
                    ),
                ).fetchone()
            else:
                # Precio, zona y capacidad son provisionales: los fija el agente en la
                # entrevista (GET/POST /api/provider/interview, interview_done=false).
                provider = conn.execute(
                    """INSERT INTO providers (name, zone, capacity_l, price_per_1000, fixed_fee,
                                              min_total, wallet_address, clerk_user_id)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING *""",
                    (
                        p.get("name") or (f"Pipa de {name}" if name else "Mi pipa"),
                        p.get("zone") or "Iztapalapa",
                        int(p.get("capacity_l") or 10000),
                        p.get("price_per_1000") or 200, p.get("fixed_fee") or 0,
                        p.get("min_total") or 600,
                        p.get("wallet_address") or wallet, user_id,
                    ),
                ).fetchone()
        if provider and name:
            # Una pipa de cuenta real no puede llamarse igual que otra (p. ej. quedó
            # "Pipas Don Beto" por el nombre demo que usaba el front como respaldo).
            dup = conn.execute(
                "SELECT 1 FROM providers WHERE name = %s AND id <> %s LIMIT 1",
                (provider["name"], provider["id"]),
            ).fetchone()
            if dup:
                provider = conn.execute(
                    "UPDATE providers SET name = %s WHERE id = %s RETURNING *",
                    (f"Pipa de {name}", provider["id"]),
                ).fetchone()
    out = {"id": h["id"], "role": h["role"], "name": h["name"], "address": h["address"],
           "role_locked": True, "side": side_of(h["role"])}
    if provider:
        out["provider"] = provider_json(provider)
    return out


def list_providers(zone: str | None) -> list:
    with get_conn() as conn:
        if zone:
            rows = conn.execute(
                "SELECT * FROM providers WHERE active AND lower(zone) = lower(%s) ORDER BY id", (zone,)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM providers WHERE active ORDER BY id").fetchall()
    return [provider_json(p) for p in rows]
