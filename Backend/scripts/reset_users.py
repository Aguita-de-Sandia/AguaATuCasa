"""Reinicia los datos de las cuentas REALES (clerk_user_id 'user_%'), conservando las pipas demo.

    python scripts/reset_users.py          # dry-run: solo imprime conteos, NO borra nada
    python scripts/reset_users.py --yes    # borra de verdad

Qué borra (todo de cuentas reales):
  - sus pedidos (organizados por ellas, o atendidos por sus pipas) y lo que cuelga de ellos:
    miembros, negociación, pujas, calificaciones, reportes, cancelaciones y cobros CoDi;
  - sus membresías en pedidos ajenos, sus calificaciones, reportes y cancelaciones;
  - las pipas ligadas a esas cuentas (con sus pujas, calificaciones y reportes);
  - sus households.
Qué conserva: las pipas demo sembradas, también las que una cuenta real "reclamó" con
DEMO_CLAIM_PROVIDERS (ruta sembrada y sin entrevista): esas solo se liberan (clerk_user_id = NULL).
Los households demo_* y sus pedidos no se tocan.

Lee DATABASE_URL del entorno o de Backend/.env. Revisa a qué base apunta ANTES de usar --yes.
"""

import argparse
import os
import pathlib
import sys

import psycopg
from psycopg.rows import dict_row

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

REAL = "user_%"
# Pipa demo sembrada que una cuenta real reclamó: tiene ruta sembrada y nunca hizo la entrevista.
SEEDED_CLAIMED = "route IS NOT NULL AND interview IS NULL"


def _ids(conn, sql, params=()):
    return [r["id"] for r in conn.execute(sql, params).fetchall()]


def reset_users(conn, delete: bool = False) -> dict:
    """Cuenta (y con delete=True borra) los datos de las cuentas reales. No hace commit."""
    h = _ids(conn, "SELECT id FROM households WHERE clerk_user_id LIKE %s", (REAL,))
    p_all = _ids(conn, "SELECT id FROM providers WHERE clerk_user_id LIKE %s", (REAL,))
    p_rel = _ids(conn, f"SELECT id FROM providers WHERE clerk_user_id LIKE %s AND {SEEDED_CLAIMED}", (REAL,))
    p_del = [i for i in p_all if i not in p_rel]
    o = _ids(conn, "SELECT id FROM orders WHERE organizer_id = ANY(%s) OR provider_id = ANY(%s)", (h, p_del))

    def count(sql, *params):
        return conn.execute(sql, params).fetchone()["n"]

    counts = {
        "households": len(h),
        "providers": len(p_del),
        "providers_released": len(p_rel),
        "orders": len(o),
        "order_members": count(
            "SELECT COUNT(*) AS n FROM order_members WHERE order_id = ANY(%s) OR household_id = ANY(%s)", o, h),
        "ratings": count(
            """SELECT COUNT(*) AS n FROM ratings
                WHERE order_id = ANY(%s) OR household_id = ANY(%s) OR provider_id = ANY(%s)""", o, h, p_del),
        "reports": count(
            """SELECT COUNT(*) AS n FROM reports
                WHERE order_id = ANY(%s) OR household_id = ANY(%s) OR provider_id = ANY(%s)""", o, h, p_del),
        "cancellations": count(
            """SELECT COUNT(*) AS n FROM cancellations
                WHERE order_id = ANY(%s) OR household_id = ANY(%s) OR provider_id = ANY(%s)""", o, h, p_del),
        "bids": count(
            "SELECT COUNT(*) AS n FROM bids WHERE order_id = ANY(%s) OR provider_id = ANY(%s)", o, p_del),
    }
    if not delete:
        return counts

    conn.execute("DELETE FROM orders WHERE id = ANY(%s)", (o,))   # cascada: miembros, cobros, pujas, etc.
    conn.execute("DELETE FROM order_members WHERE household_id = ANY(%s)", (h,))
    conn.execute("DELETE FROM ratings WHERE household_id = ANY(%s) OR provider_id = ANY(%s)", (h, p_del))
    conn.execute("DELETE FROM reports WHERE household_id = ANY(%s) OR provider_id = ANY(%s)", (h, p_del))
    conn.execute("DELETE FROM cancellations WHERE household_id = ANY(%s) OR provider_id = ANY(%s)", (h, p_del))
    conn.execute("DELETE FROM bids WHERE provider_id = ANY(%s)", (p_del,))
    conn.execute("DELETE FROM negotiation_log WHERE provider_id = ANY(%s)", (p_del,))
    conn.execute("UPDATE providers SET clerk_user_id = NULL WHERE id = ANY(%s)", (p_rel,))
    conn.execute("DELETE FROM providers WHERE id = ANY(%s)", (p_del,))
    conn.execute("DELETE FROM households WHERE id = ANY(%s)", (h,))
    return counts


def run(database_url: str, delete: bool = False) -> dict:
    """Abre una conexión a `database_url`, ejecuta reset_users y hace commit solo si se borró."""
    with psycopg.connect(database_url, row_factory=dict_row) as conn:
        counts = reset_users(conn, delete)
        if delete:
            conn.commit()
        else:
            conn.rollback()
    return counts


def _database_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        from dotenv import load_dotenv
        load_dotenv(ROOT / ".env")
        url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("Falta DATABASE_URL (en el entorno o en Backend/.env)")
    return url


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--yes", action="store_true", help="borra de verdad (sin esto es un dry-run)")
    args = parser.parse_args(argv)
    url = _database_url()
    host = psycopg.conninfo.conninfo_to_dict(url).get("host", "?")
    print(f"Base: {host}")
    counts = run(url, delete=args.yes)
    verb = "Borrado" if args.yes else "DRY-RUN (no se borró nada)"
    print(verb + ":")
    for k, v in counts.items():
        print(f"  {k}: {v}")
    if not args.yes:
        print("Vuelve a correrlo con --yes para borrar.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
