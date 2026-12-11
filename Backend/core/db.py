"""Conexión a Postgres (Neon en la nube, Docker en local) con psycopg 3.

Uso:
    with get_conn() as conn:          # commit al salir, rollback si hay error
        row = conn.execute("SELECT 1 AS x").fetchone()   # -> {"x": 1}
"""

import os
import threading
import time
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from core.config import database_url

# Pool por proceso. Abrir una conexión nueva a Neon (TCP + TLS + auth) cuesta 100-300 ms y antes
# se abría 2-3 veces por petición; ahora se reutilizan. Con gunicorn (2 procesos x 4 hilos) el
# máximo es 4 conexiones por proceso. Se crea perezosamente, ya dentro de cada worker, y se
# recrea si el proceso cambió (fork) o la URL cambió (pruebas).
POOL_MIN = int(os.environ.get("DB_POOL_MIN", "1"))
POOL_MAX = int(os.environ.get("DB_POOL_MAX", "4"))

_pool: ConnectionPool | None = None
_pool_key: tuple | None = None
_lock = threading.Lock()
_last_used: dict = {}  # id(conn) -> instante de la última devolución al pool
FRESH_S = 20  # una conexión usada hace menos de esto no se revisa (ahorra un viaje de red)


def _check(conn) -> None:
    if time.monotonic() - _last_used.get(id(conn), 0.0) > FRESH_S:
        ConnectionPool.check_connection(conn)


def _get_pool() -> ConnectionPool:
    global _pool, _pool_key
    key = (os.getpid(), database_url())
    if _pool is not None and _pool_key == key:
        return _pool
    with _lock:
        if _pool is None or _pool_key != key:
            old, same_proc = _pool, _pool_key is not None and _pool_key[0] == key[0]
            _pool = ConnectionPool(
                key[1],
                min_size=POOL_MIN,
                max_size=POOL_MAX,
                # Neon cierra las conexiones ociosas (y se duerme): se revisan al prestarlas
                # y se renuevan antes de que Neon las corte.
                check=_check,
                max_idle=240,
                max_lifetime=1800,
                timeout=20,
                # prepare_threshold=None: compatible con el pooler (pgbouncer) de Neon.
                kwargs={"row_factory": dict_row, "autocommit": False, "prepare_threshold": None},
                open=False,
            )
            _pool.open()
            _pool_key = key
            if old is not None and same_proc:
                old.close()
    return _pool


@contextmanager
def get_conn():
    """Conexión del pool: commit al salir, rollback si hay error."""
    with _get_pool().connection() as conn:
        try:
            yield conn
        finally:
            _last_used[id(conn)] = time.monotonic()


def run_sql_file(path: str) -> None:
    """Ejecuta un archivo .sql completo (schema/seed)."""
    with open(path, encoding="utf-8") as f:
        sql = f.read()
    with psycopg.connect(database_url(), autocommit=True) as conn:
        conn.execute(sql)
