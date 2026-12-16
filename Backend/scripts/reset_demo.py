"""Deja el sistema "como nuevo" para la evaluación: cuentas reales en cero, sin pedidos ni
historial, solo las pipas demo y unas solicitudes abiertas de ejemplo.

    python scripts/reset_demo.py --database-url URL [--dry-run] [--backup-dir DIR]

La URL se pasa por argumento y NUNCA se imprime. Antes de tocar nada se respalda cada tabla del
esquema public en un JSON (aunque sea --dry-run). Todo corre en UNA transacción: con --dry-run se
ejecuta completo, se cuenta y se hace rollback.

Qué BORRA
  - Todo lo transaccional: orders y lo que cuelga (order_members, bids, codi_charges,
    codi_payments, negotiation_log, ratings, reports, cancellations, settlements) y webhook_events.
  - Pipas con clerk_user_id 'user_%' (cuentas reales de Clerk) y todos los households 'user_%'.
    Cada cuenta real vuelve al onboarding (elegir cliente / pipero) en su siguiente inicio de sesión.
    Excepción: una pipa sembrada que una cuenta real "reclamó" (ruta sembrada y sin entrevista) no se
    borra: se libera (clerk_user_id = NULL) y se limpia como demo.
Qué CONSERVA
  - Las pipas demo (clerk_user_id que no empieza con 'user_'), con su estado dinámico reiniciado:
    calificación de seed, strikes = 0, sin castigo ni cierre de liquidaciones; se completan los campos
    que la app necesita (alta, tipo de agua, días y horario).
  - Los households demo_* (clientes demo).
Qué CREA
  - Los clientes demo (Lupita, Ariana, Carmen, Rosa, Luis, Marta) con client_at y sin '@'.
  - 6 solicitudes abiertas (oferta propia: mode 'bid', status 'draft', con max_budget) en Iztapalapa,
    Coyoacán, Tlalpan, Iztacalco, GAM y Álvaro Obregón, creadas con bid_service.create_bid_order.
  - Las pipas (27) y clientes (11, con su solicitud abierta cada uno) demo de otras ciudades de
    scripts/state_demos.py: Monterrey, Guadalajara, Puebla, Querétaro, Mérida, Tijuana, León y Hermosillo.
    Si las pipas faltan en la base, se agregan (igual que scripts/add_state_demos.py).
  - Las secuencias: las tablas vaciadas reinician en 1; providers/households siguen en max(id)+1.

Idempotente: correrlo dos veces da el mismo resultado (los pedidos se borran y se vuelven a crear).
Las solicitudes demo (draft) no caducan solas: el barrido de plazos solo expira pedidos 'accepted'.
Ojo: con INIT_DB_ON_START=1 el arranque de la app aplica database/seed_demo.sql, que vuelve a crear
el pedido DEMO01 (Lupita + Ariana + Don Beto). Apaga esa variable si no lo quieres.
"""

import argparse
import json
import pathlib
import sys
import time
from decimal import Decimal

import psycopg
import psycopg.sql
from psycopg.rows import dict_row

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import state_demos  # noqa: E402  pipas y clientes demo de otras ciudades (Monterrey, Guadalajara...)

DEFAULT_BACKUP_ROOT = pathlib.Path("/private/tmp/claude-501/s/905454736838/scratchpad")
REAL = r"user\_%"

# Se borran en este orden (hijos antes que padres, según las FK de schema.sql).
TRANSACTIONAL = ["settlements", "cancellations", "codi_payments", "codi_charges", "webhook_events",
                 "ratings", "reports", "bids", "negotiation_log", "order_members", "orders"]

# Calificación de database/seed.sql por pipa demo (rating_avg, rating_count).
SEED_RATINGS = {
    "demo_beto": (4.90, 132), "demo_esperanza": (4.60, 48), "demo_premium": (3.70, 22),
    "demo_coyoacan": (4.20, 17), "demo_pipa_5": (4.70, 35), "demo_pipa_6": (4.10, 12),
    "demo_pipa_7": (4.85, 61), "demo_pipa_8": (None, 0), "demo_pipa_9": (4.50, 9),
    "demo_pipa_10": (4.80, 27), "demo_pipa_11": (3.80, 8), "demo_pipa_12": (4.40, 6),
}

# Clientes demo (los mismos de database/seed_demo.sql) y su solicitud abierta de ejemplo.
# (clerk_user_id, nombre, rol, litros, tipo de agua, oferta MXN, lat, lng, dirección, zona)
DEMO_CLIENTS = [
    ("demo_carmen", "Carmen", "solicitante", 5000, "potable", 1300, 19.3641, -99.0752,
     "Calle Jacarandas 45, Iztapalapa", "Iztapalapa"),
    ("demo_luis", "Luis", "solicitante", 10000, "potable", 2600, 19.3331, -99.1502,
     "Calle Fresno 8, Coyoacán", "Coyoacán"),
    ("demo_lupita", "Lupita", "solicitante", 6000, "tratada", 1700, 19.2905, -99.1700,
     "Calle Cedro 12, Tlalpan", "Tlalpan"),
    ("demo_ariana", "Ariana", "vecino", 4000, "potable", 1000, 19.3955, -99.0970,
     "Calle Cedro 14, Iztacalco", "Iztacalco"),
    ("demo_rosa", "Rosa", "solicitante", 4000, "potable", 1400, 19.4830, -99.1100,
     "Av. Tláhuac 1200, Gustavo A. Madero", "Gustavo A. Madero"),
    ("demo_marta", "Marta", "solicitante", 2500, "potable", 650, 19.3590, -99.2030,
     "Calle Cedro 30, Álvaro Obregón", "Álvaro Obregón"),
]
# Más pipas y clientes demo en otras ciudades del país: se conservan y sus solicitudes se recrean.
SEED_RATINGS.update(state_demos.SEED_RATINGS)
DEMO_CLIENTS += state_demos.CLIENTS


# ---------------------------------------------------------------- respaldo
def backup(conn, out_dir: pathlib.Path) -> dict:
    """Vuelca cada tabla de public a <out_dir>/<tabla>.json. Devuelve {tabla: filas}."""
    out_dir.mkdir(parents=True, exist_ok=True)
    tables = [r["tablename"] for r in conn.execute(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename").fetchall()]
    counts = {}
    for t in tables:
        rows = conn.execute(psycopg.sql.SQL("SELECT * FROM {}").format(psycopg.sql.Identifier(t))).fetchall()
        (out_dir / f"{t}.json").write_text(
            json.dumps(rows, default=str, ensure_ascii=False, indent=1), encoding="utf-8")
        counts[t] = len(rows)
    return counts


def table_counts(conn) -> dict:
    tables = [r["tablename"] for r in conn.execute(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename").fetchall()]
    return {t: conn.execute(psycopg.sql.SQL("SELECT COUNT(*) AS n FROM {}").format(
        psycopg.sql.Identifier(t))).fetchone()["n"] for t in tables}


# ---------------------------------------------------------------- reinicio
def _seq_reset(conn, table: str, to_one: bool) -> None:
    seq = conn.execute("SELECT pg_get_serial_sequence(%s, 'id') AS s", (table,)).fetchone()["s"]
    if not seq:
        return
    if to_one:
        conn.execute("SELECT setval(%s, 1, false)", (seq,))
    else:
        conn.execute(psycopg.sql.SQL("SELECT setval(%s, COALESCE((SELECT MAX(id) FROM {}), 0) + 1, false)")
                     .format(psycopg.sql.Identifier(table)), (seq,))


def _seed_names() -> list:
    """Nombres de las pipas sembradas (seed.sql y otras ciudades): solo estas se liberan si una cuenta
    real las había reclamado; cualquier otra pipa de una cuenta real se borra con sus datos."""
    import re
    text = (ROOT / "database" / "seed.sql").read_text(encoding="utf-8")
    names = set(re.findall(r"^\s*\('([^']+)',", text, flags=re.M))
    return sorted(names | {p["name"] for p in state_demos.PROVIDERS})


def plan(conn) -> dict:
    """Qué se borraría / conservaría (para --dry-run), con nombres."""
    return {
        "providers_delete": [r["name"] for r in conn.execute(
            """SELECT name FROM providers WHERE clerk_user_id LIKE %s
                  AND NOT (route IS NOT NULL AND interview IS NULL AND name = ANY(%s)) ORDER BY id""",
            (REAL, _seed_names())).fetchall()],
        "providers_release": [r["name"] for r in conn.execute(
            """SELECT name FROM providers WHERE clerk_user_id LIKE %s
                  AND route IS NOT NULL AND interview IS NULL AND name = ANY(%s) ORDER BY id""",
            (REAL, _seed_names())).fetchall()],
        "providers_keep": [r["name"] for r in conn.execute(
            "SELECT name FROM providers WHERE clerk_user_id IS NULL OR clerk_user_id NOT LIKE %s ORDER BY id",
            (REAL,)).fetchall()],
        "households_delete": [r["name"] or "(sin nombre)" for r in conn.execute(
            "SELECT name FROM households WHERE clerk_user_id NOT LIKE 'demo%%' ORDER BY id").fetchall()],
        "households_keep": [r["name"] or "(sin nombre)" for r in conn.execute(
            "SELECT name FROM households WHERE clerk_user_id LIKE 'demo%%' ORDER BY id").fetchall()],
    }


_valid_offer = state_demos.valid_offer   # sube la oferta de ejemplo al mínimo que la app acepta


def reset(conn, now: float | None = None) -> dict:
    """Aplica el reinicio dentro de la transacción abierta de `conn` (no hace commit)."""
    from services import bid_service, weather_service
    from services import fleet_logic as fleet

    t = fleet.now() if now is None else now
    report = {}

    # 1) Todo lo transaccional (las pipas/hogares reales se quitan después, ya sin referencias).
    for tbl in TRANSACTIONAL:
        conn.execute(psycopg.sql.SQL("DELETE FROM {}").format(psycopg.sql.Identifier(tbl)))

    # 2) Cuentas reales: pipas (salvo las sembradas reclamadas, que se liberan) y hogares.
    report["providers_released"] = conn.execute(
        """UPDATE providers SET clerk_user_id = NULL
            WHERE clerk_user_id LIKE %s AND route IS NOT NULL AND interview IS NULL AND name = ANY(%s)""",
        (REAL, _seed_names())).rowcount
    report["providers_deleted"] = conn.execute(
        "DELETE FROM providers WHERE clerk_user_id LIKE %s", (REAL,)).rowcount
    report["households_deleted"] = conn.execute(
        "DELETE FROM households WHERE clerk_user_id IS NULL OR clerk_user_id NOT LIKE 'demo%%'").rowcount

    # 3) Pipas demo: estado dinámico limpio y campos que la app necesita. Las de otras ciudades se
    #    agregan si faltan (nunca se borran: su clerk_user_id no empieza con 'user_').
    state_demos.apply_seed(conn)
    for cid, (avg, cnt) in SEED_RATINGS.items():
        conn.execute("UPDATE providers SET rating_avg = %s, rating_count = %s WHERE clerk_user_id = %s",
                     (avg, cnt, cid))
    conn.execute(
        """UPDATE providers SET strikes = 0, penalty_until = NULL, penalty_reason = NULL,
                  settlements_closed_until = NULL, active = true,
                  onboarding_completed_at = COALESCE(onboarding_completed_at, now()),
                  tariff_confirmed_at = COALESCE(tariff_confirmed_at, now()),
                  rules_accepted_at = COALESCE(rules_accepted_at, now()),
                  work_days = COALESCE(work_days, 'Lun–Sáb'),
                  work_hours = COALESCE(work_hours, '07:00–19:00')
            WHERE clerk_user_id IS NULL OR clerk_user_id NOT LIKE %s""", (REAL,))
    conn.execute("UPDATE providers SET water_type = 'tratada' WHERE water_type IS NULL AND id %% 3 = 0 "
                 "AND (clerk_user_id IS NULL OR clerk_user_id NOT LIKE %s)", (REAL,))
    conn.execute("UPDATE providers SET water_type = 'potable' WHERE water_type IS NULL "
                 "AND (clerk_user_id IS NULL OR clerk_user_id NOT LIKE %s)", (REAL,))

    # 4) Clientes demo.
    for cid, name, role, *_rest, address, _zone in DEMO_CLIENTS:
        conn.execute(
            """INSERT INTO households (clerk_user_id, name, role, address, role_locked_at, client_at)
               VALUES (%s, %s, %s, %s, now(), now())
               ON CONFLICT (clerk_user_id) DO UPDATE SET
                   name = EXCLUDED.name, address = EXCLUDED.address,
                   role = CASE WHEN households.role = 'proveedor' THEN EXCLUDED.role ELSE households.role END,
                   role_locked_at = COALESCE(households.role_locked_at, now()),
                   client_at = COALESCE(households.client_at, now())""",
            (cid, name, role, address),
        )
    conn.execute("UPDATE households SET role_locked_at = COALESCE(role_locked_at, now()) "
                 "WHERE clerk_user_id LIKE 'demo\\_%'")
    conn.execute("UPDATE households SET name = replace(name, '@', '') WHERE name LIKE '%%@%%' "
                 "AND clerk_user_id NOT LIKE %s", (REAL,))

    # 5) Las tablas ya vacías vuelven a empezar en 1 (las solicitudes nuevas tomarán 1, 2, 3...).
    for tbl in TRANSACTIONAL:
        if tbl != "webhook_events":      # PK de texto, sin secuencia
            _seq_reset(conn, tbl, to_one=True)

    # 6) Solicitudes abiertas de ejemplo, creadas como las crea la app (sin red para el clima).
    weather_service.reset_cache()
    saved = weather_service.fetcher
    weather_service.fetcher = lambda lat, lng: None
    try:
        created = []
        for cid, name, _role, liters, water, offer, lat, lng, address, zone in DEMO_CLIENTS:
            hid = conn.execute("SELECT id FROM households WHERE clerk_user_id = %s", (cid,)).fetchone()["id"]
            offer = _valid_offer(conn, liters, lat, lng, t, water, offer)
            oid = bid_service.create_bid_order(conn, hid, liters, lat, lng, address, Decimal(offer),
                                               None, t, water_type=water)
            created.append({"order_id": oid, "client": name, "zone": zone, "liters": liters,
                            "water_type": water, "offer": offer})
    finally:
        weather_service.fetcher = saved
        weather_service.reset_cache()
    report["requests"] = created

    # El cálculo de cotizaciones pudo cerrar semanas de liquidación de forma perezosa: se deja en cero.
    conn.execute("DELETE FROM settlements")
    conn.execute("UPDATE providers SET settlements_closed_until = NULL")

    # 7) Secuencias que ya tienen filas: max(id)+1 (así el próximo id nunca choca).
    for tbl in ("orders", "order_members", "providers", "households"):
        _seq_reset(conn, tbl, to_one=False)
    return report


# ---------------------------------------------------------------- CLI
def _print_counts(title: str, counts: dict) -> None:
    print(title)
    for k, v in counts.items():
        print(f"  {k}: {v}")


def run(database_url: str, dry_run: bool, backup_dir: pathlib.Path) -> int:
    with psycopg.connect(database_url, row_factory=dict_row) as conn:
        before = backup(conn, backup_dir)
        _print_counts(f"Respaldo en {backup_dir} (filas por tabla):", before)
        p = plan(conn)
        report = reset(conn)
        after = table_counts(conn)
        print()
        print("Pipas que se BORRAN (cuentas reales):", p["providers_delete"] or "ninguna")
        print("Pipas sembradas reclamadas que se LIBERAN:", p["providers_release"] or "ninguna")
        print("Pipas que se CONSERVAN (demo):", p["providers_keep"])
        print("Households que se BORRAN (cuentas reales):", p["households_delete"] or "ninguno")
        print("Households que se CONSERVAN:", p["households_keep"])
        print()
        print("Solicitudes demo que se CREAN:")
        for r in report["requests"]:
            print(f"  #{r['order_id']} {r['client']} ({r['zone']}): {r['liters']:,} L {r['water_type']}, "
                  f"oferta ${r['offer']:,}")
        print()
        _print_counts("Filas por tabla DESPUÉS del reinicio:", after)
        if dry_run:
            conn.rollback()
            print("\nDRY-RUN: se hizo rollback, la base no cambió.")
        else:
            conn.commit()
            print("\nListo: reinicio confirmado (commit).")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--database-url", required=True, help="URL de Postgres (no se imprime)")
    ap.add_argument("--dry-run", action="store_true", help="ejecuta y cuenta todo, luego rollback")
    ap.add_argument("--backup-dir", default=None, help="carpeta del respaldo JSON (default: con fecha)")
    args = ap.parse_args(argv)
    bdir = pathlib.Path(args.backup_dir) if args.backup_dir else \
        DEFAULT_BACKUP_ROOT / f"backup_neon_{time.strftime('%Y%m%d_%H%M%S')}"
    try:
        return run(args.database_url, args.dry_run, bdir)
    except psycopg.Error as exc:   # el mensaje de psycopg puede incluir el host: solo la clase
        print(f"Error de base de datos: {type(exc).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
