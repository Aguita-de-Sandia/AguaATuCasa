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
            "DROP TABLE IF EXISTS webhook_events, codi_payments, codi_charges, ratings, negotiation_log, bids, reports, "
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
    os.environ["PEY_WEBHOOK_SECRET"] = WEBHOOK_SECRET
    yield url
    if _server is not None:
        _server.cleanup()


@pytest.fixture()
def client(db_url):
    _reset(db_url)
    import app as app_module

    os.environ.pop("GEMINI_API_KEY", None)  # load_dotenv() de app.py puede traerla del .env
    flask_app = app_module.create_app()
    flask_app.testing = True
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
