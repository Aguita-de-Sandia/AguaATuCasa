"""Pruebas contra un Postgres real.

- Si existe TEST_DATABASE_URL se usa esa base (se BORRA y se recrea el esquema).
- Si no, se levanta un Postgres embebido con `pgserver` (pip install pgserver),
  así no hace falta Docker para correr `pytest`.
"""

import os
import pathlib
import sys
import tempfile

import psycopg
import pytest
from flask.testing import FlaskClient

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

_server = None
# whsec_ + base64 de 24 bytes (formato Standard Webhooks); solo para pruebas.
WEBHOOK_SECRET = "whsec_" + "dGVzdC1zZWNyZXQtZm9yLXBleS13ZWJob29r"


def _db_url():
    global _server
    url = os.environ.get("TEST_DATABASE_URL")
    if url:
        return url
    import pgserver  # noqa: WPS433

    _server = pgserver.get_server(tempfile.mkdtemp(prefix="aguaenticasa_pg_"), cleanup_mode="stop")
    return _server.get_uri()


def _reset(url):
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(
            "DROP TABLE IF EXISTS settlements, cancellations, webhook_events, codi_payments, codi_charges, ratings, negotiation_log, bids, reports, "
            "order_members, orders, providers, households CASCADE"
        )
        for name in ("schema.sql", "seed.sql"):
            conn.execute((ROOT / "database" / name).read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def db_url():
    url = _db_url()
    os.environ["DATABASE_URL"] = url
    os.environ["ALLOW_DEV_AUTH"] = "1"
    os.environ.pop("GEMINI_API_KEY", None)
    os.environ.pop("INIT_DB_ON_START", None)
    # El pago simulado (demo) existe solo con este flag; los tests de CoDi lo apagan a mano.
    os.environ["ALLOW_SIMULATED_PAYMENTS"] = "1"
    # Valores falsos: así las pruebas nunca dependen de (ni usan) las llaves reales del .env.
    os.environ["PEY_API_KEY"] = "test-key-not-real"
    # El tope demo (default 0.01) se apaga en las pruebas; test_demo_cap.py lo activa a mano.
    os.environ["DEMO_CHARGE_CAP"] = "0"
    os.environ["PEY_WEBHOOK_SECRET"] = WEBHOOK_SECRET
    yield url
    if _server is not None:
        _server.cleanup()


class _RoleAwareClient(FlaskClient):
    """Cliente de pruebas que le fija rol a cada usuario en su primera petición (API_V3.md §1).

    - Con una pipa ligada a su clerk_user_id -> rol 'proveedor'; si no, 'solicitante' (cliente).
    - No toca a quien empieza con POST /api/me/role (el rol se elige en la prueba) ni a los ids
      que empiezan con "fresh_" (cuentas sin rol, para probar el onboarding y el candado).
    """

    _prepared: set

    def open(self, *args, **kwargs):
        if not hasattr(self, "_prepared"):
            self._prepared = set()
        uid = (kwargs.get("headers") or {}).get("X-User-Id")
        path = args[0] if args and isinstance(args[0], str) else ""
        if uid and uid not in self._prepared and not uid.startswith("fresh_"):
            self._prepared.add(uid)
            if not path.startswith("/api/me/role"):
                _provision(uid)
        return super().open(*args, **kwargs)


def _provision(uid):
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        is_prov = conn.execute("SELECT 1 FROM providers WHERE clerk_user_id = %s", (uid,)).fetchone()
        conn.execute(
            """INSERT INTO households (clerk_user_id, role, role_locked_at) VALUES (%s, %s, now())
               ON CONFLICT (clerk_user_id) DO UPDATE SET
                   role = CASE WHEN households.role_locked_at IS NULL THEN EXCLUDED.role ELSE households.role END,
                   role_locked_at = COALESCE(households.role_locked_at, now())""",
            (uid, "proveedor" if is_prov else "solicitante"),
        )


@pytest.fixture()
def client(db_url):
    _reset(db_url)
    from services import settlement_service

    settlement_service.reset_sweep_cache()
    from services import funding_service

    funding_service.reset_sweep_cache()
    import app as app_module

    os.environ.pop("GEMINI_API_KEY", None)  # load_dotenv() de app.py puede traerla del .env
    flask_app = app_module.create_app()
    flask_app.testing = True
    flask_app.test_client_class = _RoleAwareClient
    return flask_app.test_client()


def as_user(user_id):
    return {"X-User-Id": user_id}


@pytest.fixture(autouse=True)
def _fake_weather(monkeypatch):
    """Clima: las pruebas nunca llaman a Open-Meteo. Por defecto el servicio "falla" (factor 1.0)."""
    from services import weather_service

    weather_service.reset_cache()
    monkeypatch.setattr(weather_service, "fetcher", lambda lat, lng: None)
    yield
    weather_service.reset_cache()


@pytest.fixture(autouse=True)
def _no_real_network(monkeypatch):
    """Red de seguridad: pey no tiene sandbox (dinero real). Ninguna prueba puede salir a internet."""
    import requests

    def _blocked(*args, **kwargs):
        raise AssertionError("Prueba intentó una llamada HTTP real (pey no tiene sandbox)")

    monkeypatch.setattr(requests.sessions.Session, "request", _blocked)


@pytest.fixture(autouse=True)
def _sim_answers_instantly(monkeypatch):
    """Las pipas de demo contestan a los 20 s; en la mayoría de las pruebas contestan al instante para no
    esperar. test_provider_acceptance.py pone el retraso real."""
    from services import order_service

    monkeypatch.setattr(order_service, "SIM_ANSWER_DELAY_S", 0)
