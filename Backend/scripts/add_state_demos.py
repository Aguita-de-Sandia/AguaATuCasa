"""Agrega, sin borrar nada, las pipas y clientes demo de otras ciudades (Monterrey, Guadalajara,
Puebla, Querétaro, Mérida, Tijuana, León y Hermosillo) a una base existente.

    python scripts/add_state_demos.py --database-url URL [--dry-run]

Solo INSERTA lo que falta (pipas por clerk_user_id, clientes por clerk_user_id, y la solicitud
abierta de cada cliente si aún no tiene una). Correrlo otra vez no duplica nada ni toca lo que ya
existe (calificaciones, pedidos, cuentas reales). Todo corre en UNA transacción: con --dry-run se
ejecuta completo, se cuenta y se hace rollback.

La URL se pasa por argumento y NUNCA se imprime; ante un error solo se muestra el nombre de la clase.
"""

import argparse
import pathlib
import sys

import psycopg
from psycopg.rows import dict_row

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

import state_demos  # noqa: E402


def add(conn, now: float | None = None) -> dict:
    """Aplica el alta dentro de la transacción abierta de `conn` (no hace commit)."""
    from services import fleet_logic as fleet

    t = fleet.now() if now is None else now
    seed = state_demos.apply_seed(conn)
    created, skipped = state_demos.create_missing_requests(conn, t)
    return {**seed, "requests_new": created, "requests_existing": skipped}


def run(database_url: str, dry_run: bool) -> int:
    with psycopg.connect(database_url, row_factory=dict_row) as conn:
        before = {t: conn.execute(f"SELECT COUNT(*) AS n FROM {t}").fetchone()["n"]
                  for t in ("providers", "households", "orders")}
        rep = add(conn)
        after = {t: conn.execute(f"SELECT COUNT(*) AS n FROM {t}").fetchone()["n"]
                 for t in ("providers", "households", "orders")}
        print(f"Pipas: {len(rep['providers_new'])} nuevas, {len(rep['providers_existing'])} ya existían")
        for p in rep["providers_new"]:
            print(f"  + {p['name']} ({p['zone']}, {p['capacity_l']:,} L, {p['water_type']}, "
                  f"${p['price_per_1000']}/1000 L, {p['work_days']} {p['work_hours']})")
        print(f"Clientes: {len(rep['clients_new'])} nuevos, {len(rep['clients_existing'])} ya existían")
        for c in rep["clients_new"]:
            print(f"  + {c[1]} ({c[9]})")
        print(f"Solicitudes abiertas: {len(rep['requests_new'])} creadas, "
              f"{len(rep['requests_existing'])} ya existían")
        for r in rep["requests_new"]:
            print(f"  + #{r['order_id']} {r['client']} ({r['zone']}): {r['liters']:,} L {r['water_type']}, "
                  f"oferta ${r['offer']:,}")
        print("Filas por tabla (antes -> después):")
        for t in before:
            print(f"  {t}: {before[t]} -> {after[t]}")
        if dry_run:
            conn.rollback()
            print("\nDRY-RUN: se hizo rollback, la base no cambió.")
        else:
            conn.commit()
            print("\nListo: alta confirmada (commit).")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--database-url", required=True, help="URL de Postgres (no se imprime)")
    ap.add_argument("--dry-run", action="store_true", help="ejecuta y cuenta todo, luego rollback")
    args = ap.parse_args(argv)
    try:
        return run(args.database_url, args.dry_run)
    except psycopg.Error as exc:   # el mensaje de psycopg puede incluir el host: solo la clase
        print(f"Error de base de datos: {type(exc).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
