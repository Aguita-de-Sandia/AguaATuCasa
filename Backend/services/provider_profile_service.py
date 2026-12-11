"""Perfil del pipero tras el alta (pantalla «Cuenta»). Ver API_V7.md.

GET devuelve todo en una llamada; PATCH reutiliza los validadores del onboarding.
"""

import json

from core.errors import ApiError
from core.utils import num
from services import fleet_logic as fleet
from services import onboarding_service as ob
from services import reputation_service, settlement_service, tariff_service

PERSONA_KEYS = ("phone", "work_mode", "company_name", "company_role", "fleet_size")
PIPA_KEYS = ("name", "capacity_l", "plate", "water_type", "zones", "work_days", "work_hours")


def _iso(v):
    return v.isoformat() if v else None


def get_profile(conn, p, now: float | None = None) -> dict:
    now = fleet.now() if now is None else now
    rep = reputation_service.summary(conn, p, now)
    water = fleet.norm_water(p.get("water_type"))
    return {
        "owner_full_name": p.get("owner_full_name") or p.get("driver_name"),
        "phone": p.get("phone"),
        "work_mode": p.get("work_mode"),
        "company_name": p.get("company_name"),
        "company_role": p.get("company_role"),
        "fleet_size": p.get("fleet_size"),
        "years_active": p.get("years_active"),
        "name": p["name"],
        "capacity_l": p["capacity_l"],
        "plate": p.get("plate"),
        "water_type": water,
        "water_label": fleet.WATER_LABELS.get(water or "potable"),
        "zones": ob._zones_of(p),
        "work_days": ob._days_list(p.get("work_days")),
        "work_hours": ob._hours_obj(p.get("work_hours")),
        "tariff": {**tariff_service.tariff_view(p), "confirmed_at": _iso(p.get("tariff_confirmed_at"))},
        "bank": {"clabe_last4": p.get("clabe_last4"), "codi_status": p.get("codi_status"),
                 "registered": bool(p.get("pey_bank_account_id"))},
        "reputation": {"rating": rep["rating_avg"], "rating_count": rep["rating_count"], "tier": rep["tier"],
                       "is_new": rep["is_new"], "penalized": rep["penalized"], "strikes": rep["strikes"]},
        "settlements": settlement_service.summary(conn, p["id"], now),
        "onboarding_completed_at": _iso(p.get("onboarding_completed_at")),
        "interview_done": bool(p.get("interview_done")),
        "tariff_confirmed_at": _iso(p.get("tariff_confirmed_at")),
        "rules_accepted_at": _iso(p.get("rules_accepted_at")),
        "catalog": {"zones": {"cdmx": list(ob.ZONES_CDMX), "edomex": list(ob.ZONES_EDOMEX)},
                    "work_modes": list(ob.WORK_MODES), "company_roles": list(ob.COMPANY_ROLES),
                    "water_types": list(fleet.WATER_TYPES), "water_labels": fleet.WATER_LABELS},
    }


PERSONA_FALLBACK = {"owner_full_name": "Nombre Apellido", "years_active": 0, "phone": "5512345678",
                    "work_mode": "independiente", "company_name": "Empresa", "company_role": "dueno",
                    "fleet_size": 1}
PIPA_FALLBACK = {"name": "Pipa", "capacity_l": 5000, "plate": "ABC123", "water_type": "potable",
                 "zones": ["Iztapalapa"], "work_days": [0, 1, 2, 3, 4, 5],
                 "work_hours": {"from": "07:00", "to": "19:00"}}


def _validate_all(errors: dict, fn, merged: dict, fallback: dict, relevant: set):
    """Corre el validador del onboarding juntando los errores de todos los campos relevantes.

    Un dato viejo inválido que el pipero no está tocando (p. ej. un teléfono vacío en una pipa
    sembrada) se sustituye por un valor neutro para no bloquear la edición; nunca se guarda.
    """
    merged = dict(merged)
    for _ in range(len(fallback) + 1):
        try:
            return fn(merged)
        except ApiError as exc:
            if exc.code != "validation_error":
                raise
            bad = list((exc.extra or {}).get("fields", {}).items())
            if not bad:
                raise
            field, msg = bad[0]
            if field in relevant:
                errors[field] = msg
            if field not in fallback or merged.get(field) == fallback[field]:
                errors.setdefault(field, msg)
                return None
            merged[field] = fallback[field]
    return None


def update_profile(conn, p, body: dict) -> dict:
    """Valida y guarda los cambios (parciales). Devuelve la fila actualizada de providers."""
    if not isinstance(body, dict) or not any(k in body for k in PERSONA_KEYS + PIPA_KEYS):
        raise ApiError(400, "validation_error", "No enviaste ningún dato para cambiar",
                       {"fields": {"body": "Envía al menos un campo a modificar"}})
    errors: dict = {}
    sets, vals = [], []

    if any(k in body for k in PERSONA_KEYS):
        cur = {"owner_full_name": p.get("owner_full_name") or p.get("driver_name") or "Nombre Apellido",
               "years_active": p.get("years_active") if p.get("years_active") is not None else 0,
               "phone": p.get("phone"), "work_mode": p.get("work_mode") or "independiente",
               "company_name": p.get("company_name"), "company_role": p.get("company_role"),
               "fleet_size": p.get("fleet_size")}
        merged = {**cur, **{k: body[k] for k in PERSONA_KEYS if k in body}}
        rel = {k for k in PERSONA_KEYS if k in body}
        if "work_mode" in body:
            rel |= {"company_name", "company_role", "fleet_size"}
        v = _validate_all(errors, ob.validate_persona, merged, PERSONA_FALLBACK, rel)
        if v and not errors:
            for k in PERSONA_KEYS:
                if k not in rel:        # nunca se guardan valores neutros de relleno
                    continue
                sets.append(f"{k} = %s")
                vals.append(v[k])

    if any(k in body for k in PIPA_KEYS):
        cur = {"name": p["name"], "capacity_l": p["capacity_l"], "plate": p.get("plate"),
               "water_type": p.get("water_type") or "potable", "zones": ob._zones_of(p),
               "work_days": ob._days_list(p.get("work_days")), "work_hours": ob._hours_obj(p.get("work_hours"))}
        merged = {**cur, **{k: body[k] for k in PIPA_KEYS if k in body}}
        v = _validate_all(errors, ob.validate_pipa, merged, PIPA_FALLBACK, {k for k in PIPA_KEYS if k in body})
        if v and not errors:
            for k in ("name", "capacity_l", "plate", "water_type", "work_days", "work_hours"):
                if k in body:
                    sets.append(f"{k} = %s")
                    vals.append(v[k])
            if "zones" in body:
                sets += ["zones = %s::jsonb", "zone = %s"]
                vals += [json.dumps(v["zones"]), v["zones"][0]]

    if errors:
        raise ApiError(400, "validation_error", "Revisa los datos marcados", {"fields": errors})
    if not sets:
        return p
    vals.append(p["id"])
    return conn.execute(f"UPDATE providers SET {', '.join(sets)} WHERE id = %s RETURNING *", vals).fetchone()
