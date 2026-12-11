"""Chat del pipero con el agente (API_V3.md §3). Solo aconseja; no cambia nada."""

from flask import Blueprint, g, jsonify, request

from core.auth import require_provider
from core.db import get_conn
from core.errors import ApiError
from services import provider_agent_service as svc

bp = Blueprint("provider_agent", __name__)


def _history(raw) -> list:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ApiError(400, "invalid_history", "history debe ser una lista de {role, text}")
    out = []
    for h in raw[-svc.MAX_HISTORY:]:
        if not isinstance(h, dict) or h.get("role") not in ("user", "agent") \
                or not isinstance(h.get("text"), str):
            raise ApiError(400, "invalid_history", "history debe ser una lista de {role: user|agent, text}")
        out.append({"role": h["role"], "text": h["text"].strip()[:svc.MAX_MESSAGE]})
    return out


@bp.post("/api/provider/agent/chat")
@require_provider
def agent_chat():
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    message = body.get("message")
    if not isinstance(message, str) or not message.strip():
        raise ApiError(400, "invalid_message", "message es obligatorio")
    if len(message) > svc.MAX_MESSAGE:
        raise ApiError(400, "invalid_message", f"message admite máximo {svc.MAX_MESSAGE} caracteres")
    history = _history(body.get("history"))
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM providers WHERE id = %s", (g.provider["id"],)).fetchone()
        out = svc.chat(conn, p, g.household, message.strip(), history)
    return jsonify(out)
