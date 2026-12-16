"""Agua en tu Casa · API Flask (app delgada: configuración, blueprints y errores).

Arranque:
    local   ->  flask --app app run --port 8000      (o docker compose up)
    Render  ->  gunicorn -c gunicorn.conf.py app:app

Capas (ver ARQUITECTURA.md):
    api/           capa HTTP: un blueprint por tema, solo parsea y responde JSON
    services/      lógica de negocio
    repositories/  SQL (psycopg)
    clients/       APIs externas (pey, Gemini)
    core/          config, db, errores, autenticación
"""

import os
import pathlib

from dotenv import load_dotenv
from flask import Flask, jsonify
from flask_cors import CORS

load_dotenv()

from core import config  # noqa: E402
from core.db import get_conn, run_sql_file  # noqa: E402
from core.errors import ApiError  # noqa: E402

BASE_DIR = pathlib.Path(__file__).resolve().parent


def init_db_if_requested():
    """Render free no tiene preDeployCommand: con INIT_DB_ON_START=1 se aplica
    schema.sql + seed.sql + seed_states.sql al arrancar (todos idempotentes). Con
    SEED_DEMO=1 también se cargan los usuarios y la orden de respaldo."""
    if os.environ.get("INIT_DB_ON_START") != "1":
        return
    run_sql_file(str(BASE_DIR / "database" / "schema.sql"))
    run_sql_file(str(BASE_DIR / "database" / "seed.sql"))
    run_sql_file(str(BASE_DIR / "database" / "seed_states.sql"))   # pipas y clientes demo de otras ciudades
    if os.environ.get("SEED_DEMO") == "1":
        run_sql_file(str(BASE_DIR / "database" / "seed_demo.sql"))


def register_blueprints(app: Flask) -> None:
    from api.admin import bp as admin_bp
    from api.bank_account import bp as bank_account_bp
    from api.bids import bp as bids_bp
    from api.codi import bp as codi_bp
    from api.config_payments import bp as config_payments_bp
    from api.delivery import bp as delivery_bp
    from api.earnings import bp as earnings_bp
    from api.fleet import bp as fleet_bp
    from api.geocode import bp as geocode_bp
    from api.interview import bp as interview_bp
    from api.me import bp as me_bp
    from api.onboarding import bp as onboarding_bp
    from api.provider_profile import bp as provider_profile_bp
    from api.orders import bp as orders_bp
    from api.payments import bp as payments_bp
    from api.reports import bp as reports_bp
    from api.provider_agent import bp as provider_agent_bp
    from api.requests import bp as requests_bp
    from api.tariff import bp as tariff_bp
    from api.weather import bp as weather_bp
    from api.webhooks import bp as webhooks_bp

    for bp in (me_bp, orders_bp, payments_bp, codi_bp, bank_account_bp, webhooks_bp,
               delivery_bp, fleet_bp, interview_bp, requests_bp, bids_bp, tariff_bp, earnings_bp,
               weather_bp, geocode_bp, reports_bp, admin_bp, provider_agent_bp, onboarding_bp, config_payments_bp, provider_profile_bp):
        app.register_blueprint(bp)


def register_error_handlers(app: Flask) -> None:
    @app.errorhandler(ApiError)
    def _api_error(err: ApiError):
        return jsonify(err.to_dict()), err.status

    @app.errorhandler(404)
    def _not_found(_):
        return jsonify({"error": "not_found", "message": "Ruta no encontrada"}), 404

    @app.errorhandler(405)
    def _method(_):
        return jsonify({"error": "method_not_allowed", "message": "Método no permitido"}), 405

    @app.errorhandler(500)
    def _internal(_):
        return jsonify({"error": "internal_error", "message": "Error interno"}), 500


def create_app():
    app = Flask(__name__)
    app.json.sort_keys = False
    CORS(
        app,
        resources={r"/api/*": {"origins": config.cors_origins()}},
        allow_headers=["Authorization", "Content-Type", "X-User-Id", "Idempotency-Key", "X-Admin-Token", "X-Agua-Side"],
        methods=["GET", "POST", "PATCH", "PUT", "OPTIONS"],
    )
    register_error_handlers(app)

    @app.get("/health")
    @app.get("/api/health")
    def health():
        db_ok = True
        try:
            with get_conn() as conn:
                conn.execute("SELECT 1")
        except Exception:
            db_ok = False
        return jsonify({"ok": True, "db": db_ok})

    register_blueprints(app)
    return app


init_db_if_requested()
app = create_app()
