"""scripts/reset_demo.py: deja el sistema como nuevo (cuentas reales fuera, solo pipas demo y solicitudes de ejemplo)."""

import importlib.util
import os
import pathlib

import psycopg
from psycopg.rows import dict_row

from conftest import as_user

ROOT = pathlib.Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("reset_demo", ROOT / "scripts" / "reset_demo.py")
reset_demo = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(reset_demo)

state_demos = reset_demo.state_demos
N_STATE = len(state_demos.CLIENTS)
N_REQ = 6 + N_STATE            # solicitudes abiertas tras el reinicio: CDMX + otras ciudades
TABLES = ["settlements", "cancellations", "codi_payments", "codi_charges", "webhook_events", "ratings",
          "reports", "bids", "negotiation_log", "order_members", "orders"]


def _conn():
    return psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=True)


def _seed_real_user():
    """Cuenta real con hogar, pipa, un pedido con miembros, cobro, pago, puja, calificación, etc."""
    with _conn() as c:
        h = c.execute("INSERT INTO households (clerk_user_id, name, role, client_at, role_locked_at) "
                      "VALUES ('user_test_cli', 'Cliente Real', 'solicitante', now(), now()) RETURNING id").fetchone()["id"]
        hp = c.execute("INSERT INTO households (clerk_user_id, name, role, provider_at, role_locked_at) "
                       "VALUES ('user_test_pip', 'Pipero Real', 'proveedor', now(), now()) RETURNING id").fetchone()["id"]
        p = c.execute("""INSERT INTO providers (name, zone, capacity_l, price_per_1000, fixed_fee, min_total, clerk_user_id,
                                                onboarding_completed_at, water_type)
                         VALUES ('Pipa Real', 'Iztapalapa', 8000, 200, 100, 900, 'user_test_pip', now(), 'potable')
                         RETURNING id""").fetchone()["id"]
        o = c.execute("""INSERT INTO orders (organizer_id, liters_total, status, provider_id, total_price, invite_code)
                         VALUES (%s, 5000, 'delivered', %s, 1100, 'REALX1') RETURNING id""", (h, p)).fetchone()["id"]
        m = c.execute("INSERT INTO order_members (order_id, household_id, liters, payment_status) "
                      "VALUES (%s, %s, 5000, 'confirmed') RETURNING id", (o, h)).fetchone()["id"]
        ch = c.execute("INSERT INTO codi_charges (order_id, member_id, qr_id, qr_string, amount) "
                       "VALUES (%s, %s, 'QR1', 'x', 1100) RETURNING id", (o, m)).fetchone()["id"]
        c.execute("INSERT INTO codi_payments (transaction_id, charge_id, member_id, amount) VALUES ('TX1', %s, %s, 1100)",
                  (ch, m))
        c.execute("INSERT INTO bids (order_id, provider_id, total, kind) VALUES (%s, %s, 1100, 'accept')", (o, p))
        c.execute("INSERT INTO negotiation_log (order_id, provider_id, round, offer) VALUES (%s, %s, 1, 1100)", (o, p))
        c.execute("INSERT INTO ratings (order_id, household_id, provider_id, stars) VALUES (%s, %s, %s, 5)", (o, h, p))
        c.execute("INSERT INTO reports (folio, order_id, household_id, provider_id, category) "
                  "VALUES ('F1', %s, %s, %s, 'otro')", (o, h, p))
        c.execute("INSERT INTO cancellations (order_id, by_party, household_id, phase) VALUES (%s, 'client', %s, 'x')",
                  (o, h))
        c.execute("INSERT INTO settlements (provider_id, period_start, period_end, due_at) "
                  "VALUES (%s, '2026-12-01', '2026-12-07', now())", (p,))
        c.execute("INSERT INTO webhook_events (webhook_id, type) VALUES ('w1', 't')")
        # una pipa demo "sucia": castigada y con strikes
        c.execute("""UPDATE providers SET strikes = 3, penalty_until = now() + interval '1 day', penalty_reason = 'x',
                                         settlements_closed_until = now(), rating_avg = 1.0, rating_count = 99,
                                         water_type = NULL, onboarding_completed_at = NULL
                      WHERE clerk_user_id = 'demo_beto'""")


def _run():
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        report = reset_demo.reset(conn)
        conn.commit()
    return report


def _state():
    with _conn() as c:
        return {
            "orders": [r["id"] for r in c.execute("SELECT id FROM orders ORDER BY id").fetchall()],
            "clients": sorted(r["clerk_user_id"] for r in c.execute(
                "SELECT clerk_user_id FROM households ORDER BY 1").fetchall()),
            "providers": sorted(r["clerk_user_id"] for r in c.execute(
                "SELECT clerk_user_id FROM providers ORDER BY 1").fetchall()),
        }


def test_reset_deja_el_sistema_como_nuevo(client):
    _seed_real_user()
    report = _run()

    with _conn() as c:
        for t in TABLES:
            if t not in ("orders", "order_members"):
                assert c.execute(f"SELECT COUNT(*) AS n FROM {t}").fetchone()["n"] == 0, t
        assert c.execute("SELECT COUNT(*) AS n FROM orders").fetchone()["n"] == N_REQ
        assert c.execute("SELECT COUNT(*) AS n FROM orders WHERE status = 'draft' AND mode = 'bid' "
                         "AND max_budget IS NOT NULL").fetchone()["n"] == N_REQ
        assert c.execute("SELECT COUNT(*) AS n FROM order_members").fetchone()["n"] == N_REQ
        # cuentas reales fuera
        assert c.execute("SELECT COUNT(*) AS n FROM households WHERE clerk_user_id LIKE 'user\\_%'").fetchone()["n"] == 0
        assert c.execute("SELECT COUNT(*) AS n FROM providers WHERE clerk_user_id LIKE 'user\\_%'").fetchone()["n"] == 0
        # pipas demo conservadas y limpias
        assert c.execute("SELECT COUNT(*) AS n FROM providers").fetchone()["n"] == 12 + len(state_demos.PROVIDERS)
        beto = c.execute("SELECT * FROM providers WHERE clerk_user_id = 'demo_beto'").fetchone()
        assert beto["strikes"] == 0 and beto["penalty_until"] is None and beto["penalty_reason"] is None
        assert beto["settlements_closed_until"] is None
        assert float(beto["rating_avg"]) == 4.90 and beto["rating_count"] == 132
        assert beto["onboarding_completed_at"] is not None and beto["water_type"] in ("potable", "tratada")
        assert c.execute("SELECT COUNT(*) AS n FROM providers WHERE onboarding_completed_at IS NULL "
                         "OR water_type IS NULL OR work_days IS NULL OR work_hours IS NULL").fetchone()["n"] == 0
        # clientes demo
        demo = c.execute("SELECT * FROM households WHERE clerk_user_id IN ('demo_lupita','demo_ariana','demo_carmen',"
                         "'demo_rosa','demo_luis','demo_marta')").fetchall()
        assert len(demo) == 6
        assert all(d["client_at"] is not None and "@" not in d["name"] for d in demo)
        # secuencias
        assert c.execute("SELECT MIN(id) AS m FROM orders").fetchone()["m"] == 1
        nxt = c.execute("INSERT INTO households (clerk_user_id) VALUES ('user_siguiente') RETURNING id").fetchone()["id"]
        assert nxt == c.execute("SELECT MAX(id) AS m FROM households WHERE clerk_user_id <> 'user_siguiente'"
                                ).fetchone()["m"] + 1
    assert len(report["requests"]) == N_REQ
    with _conn() as c:   # pipas y clientes de otras ciudades: se conservan limpios y con su solicitud abierta
        mty = c.execute("SELECT * FROM providers WHERE clerk_user_id = 'demo_mty_1'").fetchone()
        assert float(mty["rating_avg"]) == 4.85 and mty["rating_count"] == 64 and mty["strikes"] == 0
        assert c.execute("SELECT COUNT(*) AS n FROM households WHERE clerk_user_id LIKE 'demo\\_cliente\\_%' "
                         "AND client_at IS NOT NULL AND name NOT LIKE '%@%'").fetchone()["n"] == N_STATE
        assert c.execute("""SELECT COUNT(*) AS n FROM orders o JOIN households h ON h.id = o.organizer_id
                             WHERE h.clerk_user_id LIKE 'demo\\_cliente\\_%' AND o.status = 'draft'""").fetchone()["n"] == N_STATE


def test_reset_conserva_las_pipas_de_otras_ciudades_ya_sembradas(client):
    with _conn() as c:
        c.execute((ROOT / "database" / "seed_states.sql").read_text(encoding="utf-8"))
        ids = [r["id"] for r in c.execute("SELECT id FROM providers WHERE clerk_user_id LIKE 'demo\\_%' "
                                          "ORDER BY id").fetchall()]
        c.execute("UPDATE providers SET strikes = 3, rating_avg = 1, rating_count = 99 WHERE clerk_user_id = 'demo_gdl_2'")
    _run()
    with _conn() as c:
        assert [r["id"] for r in c.execute("SELECT id FROM providers WHERE clerk_user_id LIKE 'demo\\_%' "
                                           "ORDER BY id").fetchall()] == ids      # mismos ids, no se recrearon
        g = c.execute("SELECT * FROM providers WHERE clerk_user_id = 'demo_gdl_2'").fetchone()
        assert g["strikes"] == 0 and float(g["rating_avg"]) == 4.55 and g["rating_count"] == 38


def test_reset_las_solicitudes_las_ve_un_pipero_nuevo(client):
    _seed_real_user()
    _run()
    with _conn() as c:   # pipero real nuevo, ya dado de alta, con camión grande y agua potable
        c.execute("""INSERT INTO providers (name, zone, capacity_l, price_per_1000, fixed_fee, min_total, clerk_user_id,
                                            onboarding_completed_at, water_type, base_lat, base_lng)
                     VALUES ('Pipa Nueva', 'Iztapalapa', 12000, 200, 100, 900, 'user_nuevo_pipero', now(), NULL,
                             19.3574, -99.0927)""")
    r = client.get("/api/provider/requests", headers=as_user("user_nuevo_pipero"))
    assert r.status_code == 200, r.get_json()
    reqs = r.get_json()["requests"]
    assert len(reqs) >= 4
    assert {q["mode"] for q in reqs} == {"bid"}
    assert all(q["max_budget"] and q["liters"] >= 1000 for q in reqs)
    assert any(q["water_type"] == "potable" for q in reqs)
    with _conn() as c:
        assert {r["water_type"] for r in c.execute("SELECT DISTINCT water_type FROM orders").fetchall()} \
            == {"potable", "tratada"}


def test_reset_es_idempotente(client):
    _seed_real_user()
    _run()
    first = _state()
    _run()
    second = _state()
    assert first == second
    assert second["orders"] == list(range(1, N_REQ + 1))
    with _conn() as c:
        assert c.execute("SELECT COUNT(*) AS n FROM households WHERE clerk_user_id LIKE 'demo\\_%'").fetchone()["n"] >= 6


def test_backup_vuelca_cada_tabla(client, tmp_path):
    _seed_real_user()
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        counts = reset_demo.backup(conn, tmp_path)
    assert counts["orders"] == 1 and counts["providers"] >= 13
    assert (tmp_path / "orders.json").exists() and (tmp_path / "households.json").exists()


def test_cli_dry_run_respalda_y_no_cambia_nada(client, tmp_path, capsys):
    _seed_real_user()
    before = _state()
    url = os.environ["DATABASE_URL"]
    assert reset_demo.main(["--database-url", url, "--dry-run", "--backup-dir", str(tmp_path / "bk")]) == 0
    out = capsys.readouterr().out
    assert url not in out and "DRY-RUN" in out and "Pipa Real" in out
    assert (tmp_path / "bk" / "orders.json").exists()
    assert _state() == before
    assert reset_demo.main(["--database-url", url, "--backup-dir", str(tmp_path / "bk2")]) == 0
    assert _state()["orders"] == list(range(1, N_REQ + 1))
