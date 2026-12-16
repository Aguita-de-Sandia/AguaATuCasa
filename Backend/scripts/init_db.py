"""Aplica el esquema y los datos de ejemplo a la base de DATABASE_URL.

Sirve para Neon sin tener psql instalado:
    python scripts/init_db.py            # schema.sql + seed.sql + seed_states.sql
    python scripts/init_db.py --demo     # además seed_demo.sql (usuarios demo)

Los archivos son idempotentes: se puede correr varias veces.
"""

import argparse
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env")

from core.db import run_sql_file  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--demo", action="store_true", help="incluye database/seed_demo.sql")
    args = parser.parse_args()

    files = ["schema.sql", "seed.sql", "seed_states.sql"] + (["seed_demo.sql"] if args.demo else [])
    try:
        for name in files:
            print(f"Aplicando database/{name} ...")
            run_sql_file(str(ROOT / "database" / name))
    except Exception as exc:  # falta DATABASE_URL, red, SQL inválido...
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    print("Listo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
