"""Pipas y clientes demo de otras ciudades del país (fuera de la CDMX).

Fuente única de los datos: de aquí salen database/seed_states.sql (se regenera con
`python scripts/state_demos.py --write-sql`; una prueba avisa si quedó desactualizado),
scripts/add_state_demos.py (alta aditiva en una base existente) y scripts/reset_demo.py
(que las conserva y recrea sus solicitudes).

Todo es ficticio: nombres de negocio, choferes, placas ("NL-482") y teléfonos (55000000xx).
Los ids de Clerk (demo_mty_1, demo_cliente_mty_1) no empiezan con 'user_', así que el sistema las
trata como pipas demo (aceptan y entregan solas) y reset_demo nunca las borra.
Horarios: se interpretan siempre en hora de Ciudad de México (única zona horaria de la app).
"""

import json
import pathlib
import sys
import zlib
from decimal import Decimal

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

SQL_PATH = ROOT / "database" / "seed_states.sql"

# (id, nombre comercial, municipio principal, zonas, litros, $/1000 L, cuota fija, mínimo, $/km, chofer,
#  placa, años, días, horario, lat, lng, tipo de agua, (calificación, # calificaciones))
# Calificación: >= 4.8 con 10+ = oro, >= 4.5 plata, bajo eso bronce, (None, 0) = nuevo.
_P = [
    # ---- Monterrey, Nuevo León
    ("demo_mty_1", "Pipas Sierra Madre Express", "Monterrey", ["Monterrey", "San Pedro Garza García"], 10000, 290, 150, 1100, 14,
     "Ernesto Garza", "NL-482", 9, "Lun–Dom", "00:00–24:00", 25.7020, -100.3350, "potable", (4.85, 64)),
    ("demo_mty_2", "Aguas La Huasteca Norte", "San Nicolás de los Garza", ["San Nicolás de los Garza", "Apodaca"], 6000, 250, 120, 850, 12,
     "Marisol Treviño", "NL-215", 5, "Lun–Sáb", "07:00–19:00", 25.7470, -100.2830, "tratada", (4.40, 23)),
    ("demo_mty_3", "Pipas Cerro de la Silla", "Guadalupe", ["Guadalupe", "Monterrey"], 15000, 330, 200, 1600, 16,
     "Rubén Cantú", "NL-739", 12, "Lun–Sáb", "06:00–20:00", 25.6770, -100.2560, "potable", (4.65, 41)),
    ("demo_mty_4", "Hidro Garza Poniente", "San Pedro Garza García", ["San Pedro Garza García", "Santa Catarina"], 5000, 310, 140, 900, 15,
     "Karla Villarreal", "NL-604", 2, "Lun–Vie", "08:00–17:00", 25.6500, -100.4020, "potable", (None, 0)),
    # ---- Guadalajara / Zapopan, Jalisco
    ("demo_gdl_1", "Pipas Tapatías del Bosque", "Zapopan", ["Zapopan", "Guadalajara"], 12000, 240, 130, 1000, 12,
     "Hugo Magaña", "JAL-317", 8, "Lun–Sáb", "07:00–19:00", 20.7200, -103.3900, "potable", (4.80, 55)),
    ("demo_gdl_2", "Agua Minerva Express", "Guadalajara", ["Guadalajara", "Zapopan"], 20000, 360, 280, 1900, 17,
     "Diana Orozco", "JAL-852", 11, "Lun–Dom", "00:00–24:00", 20.6700, -103.3600, "potable", (4.55, 38)),
    ("demo_gdl_3", "Aguas del Río Santiago", "Tlaquepaque", ["Tlaquepaque", "Tonalá"], 8000, 215, 100, 800, 10,
     "Chuy Ramos", "JAL-146", 6, "Lun–Sáb", "06:00–18:00", 20.6400, -103.3120, "tratada", (4.10, 14)),
    ("demo_gdl_4", "Pipas Tonalá Cristal", "Tonalá", ["Tonalá", "El Salto"], 5000, 200, 90, 650, 9,
     "Alma Becerra", "JAL-593", 3, "Mar–Dom", "08:00–20:00", 20.6240, -103.2330, "tratada", (4.20, 9)),
    # ---- Puebla
    ("demo_pue_1", "Aguas Volcán Popo", "Puebla", ["Puebla", "Cuautlancingo"], 10000, 215, 110, 850, 11,
     "Isidro Morales", "PUE-205", 7, "Lun–Sáb", "07:00–19:00", 19.0230, -98.2350, "potable", (4.70, 31)),
    ("demo_pue_2", "Pipas Cholula Cristalina", "San Andrés Cholula", ["San Andrés Cholula", "San Pedro Cholula"], 6000, 230, 120, 800, 11,
     "Fabiola Sánchez", "PUE-418", 4, "Lun–Vie", "08:00–18:00", 19.0480, -98.2960, "potable", (4.30, 12)),
    ("demo_pue_3", "Agua Amozoc 24 h", "Amozoc", ["Amozoc", "Puebla"], 15000, 260, 180, 1300, 13,
     "Rodolfo Pérez", "PUE-777", 14, "Lun–Dom", "00:00–24:00", 19.0300, -98.0450, "tratada", (4.90, 72)),
    # ---- Querétaro
    ("demo_qro_1", "Pipas Acueducto Querétaro", "Querétaro", ["Querétaro", "Corregidora"], 10000, 255, 140, 1000, 12,
     "Mauricio Olvera", "QRO-118", 9, "Lun–Sáb", "07:00–19:00", 20.5930, -100.3920, "potable", (4.60, 36)),
    ("demo_qro_2", "Aguas El Pueblito", "Corregidora", ["Corregidora", "Querétaro"], 5000, 235, 100, 750, 10,
     "Teresa Uribe", "QRO-364", 3, "Lun–Vie", "08:00–17:00", 20.5200, -100.4380, "tratada", (4.20, 10)),
    ("demo_qro_3", "Hidro Marqués Industrial", "El Marqués", ["El Marqués", "Querétaro"], 20000, 330, 260, 1800, 16,
     "Gerardo Ledesma", "QRO-905", 13, "Lun–Dom", "06:00–22:00", 20.5600, -100.2900, "tratada", (4.75, 29)),
    # ---- Mérida, Yucatán
    ("demo_mid_1", "Agua Maya Express", "Mérida", ["Mérida", "Kanasín"], 10000, 190, 100, 800, 9,
     "Wilberth Canul", "YUC-640", 10, "Lun–Sáb", "06:00–19:00", 20.9700, -89.6200, "potable", (4.70, 44)),
    ("demo_mid_2", "Pipas Kanasín del Sureste", "Kanasín", ["Kanasín", "Mérida"], 6000, 175, 90, 650, 8,
     "Yazmín Pech", "YUC-221", 4, "Lun–Vie", "07:00–17:00", 20.9380, -89.5580, "tratada", (4.15, 11)),
    ("demo_mid_3", "Aguas Umán 24/7", "Umán", ["Umán", "Mérida"], 15000, 210, 150, 1100, 11,
     "Jorge Chan", "YUC-873", 6, "Lun–Dom", "00:00–24:00", 20.8850, -89.7480, "potable", (None, 0)),
    # ---- Tijuana, Baja California
    ("demo_tij_1", "Pipas Frontera Zona Río", "Tijuana", ["Tijuana", "Playas de Rosarito"], 10000, 380, 200, 1500, 18,
     "Armando Leyva", "BC-731", 10, "Lun–Sáb", "06:00–20:00", 32.5280, -117.0200, "potable", (4.85, 58)),
    ("demo_tij_2", "Aguas La Mesa Tijuana", "Tijuana", ["Tijuana", "Tecate"], 7000, 330, 150, 1200, 16,
     "Lorena Ibarra", "BC-246", 5, "Lun–Dom", "00:00–24:00", 32.5150, -116.9900, "tratada", (4.50, 26)),
    ("demo_tij_3", "Hidro Otay Mesa", "Tijuana", ["Tijuana"], 20000, 420, 300, 2200, 20,
     "Saúl Quiroz", "BC-908", 12, "Lun–Vie", "07:00–18:00", 32.5400, -116.9600, "potable", (4.30, 19)),
    ("demo_tij_4", "Pipas Playas Cristal", "Tijuana", ["Tijuana", "Playas de Rosarito"], 5000, 360, 140, 1000, 17,
     "Nayeli Ruelas", "BC-377", 2, "Mar–Dom", "09:00–21:00", 32.5300, -117.1100, "tratada", (4.60, 7)),
    # ---- León, Guanajuato
    ("demo_leon_1", "Pipas Zapatero Norte", "León", ["León", "Silao"], 10000, 200, 110, 800, 10,
     "Efraín Gallardo", "GTO-509", 8, "Lun–Sáb", "07:00–19:00", 21.1650, -101.6900, "potable", (4.65, 33)),
    ("demo_leon_2", "Aguas Piletas Leonesas", "León", ["León"], 6000, 215, 100, 700, 11,
     "Brenda Aguirre", "GTO-132", 3, "Lun–Vie", "08:00–17:00", 21.1100, -101.6500, "tratada", (4.10, 8)),
    ("demo_leon_3", "Pipas Rincón del Bajío", "San Francisco del Rincón", ["San Francisco del Rincón", "León"], 12000, 190, 120, 900, 9,
     "Maribel Ortega", "GTO-684", 6, "Lun–Dom", "06:00–22:00", 21.0190, -101.8570, "potable", (4.45, 17)),
    # ---- Hermosillo, Sonora
    ("demo_hmo_1", "Pipas Desierto de Sonora", "Hermosillo", ["Hermosillo"], 10000, 290, 160, 1200, 14,
     "Ramiro Encinas", "SON-276", 11, "Lun–Sáb", "06:00–19:00", 29.0750, -110.9600, "potable", (4.75, 40)),
    ("demo_hmo_2", "Aguas Villa de Seris", "Hermosillo", ["Hermosillo"], 6000, 260, 120, 900, 13,
     "Julieta Moreno", "SON-815", 4, "Lun–Vie", "07:00–17:00", 29.0680, -110.9930, "tratada", (4.20, 13)),
    ("demo_hmo_3", "Hidro Pitic 24/7", "Hermosillo", ["Hermosillo"], 20000, 340, 250, 1700, 17,
     "Cuauhtémoc Valenzuela", "SON-440", 9, "Lun–Dom", "00:00–24:00", 29.1250, -110.9400, "potable", (4.50, 21)),
    # ---- Pipas nocturnas (turno de noche, cruzan la medianoche)
    ("demo_noche_1", "Pipas Luna Iztapalapa", "Iztapalapa", ["Iztapalapa", "Iztacalco"], 10000, 260, 150, 1000, 13,
     "Leonel Bárcenas", "CDMX-N01", 7, "Lun–Dom", "20:00–06:00", 19.3570, -99.0750, "potable", (4.60, 27)),
    ("demo_noche_2", "Agua Nocturna Coyoacán", "Coyoacán", ["Coyoacán", "Benito Juárez"], 6000, 280, 140, 900, 14,
     "Rocío Almanza", "CDMX-N02", 4, "Lun–Sáb", "21:00–05:00", 19.3460, -99.1580, "potable", (4.45, 15)),
    ("demo_noche_3", "Pipas Búho GAM", "Gustavo A. Madero", ["Gustavo A. Madero", "Azcapotzalco"], 15000, 240, 170, 1200, 12,
     "Fidel Quintana", "CDMX-N03", 10, "Lun–Dom", "19:00–07:00", 19.4870, -99.1100, "tratada", (4.70, 33)),
    ("demo_noche_4", "Hidro Desvelo Tlalpan", "Tlalpan", ["Tlalpan", "Xochimilco"], 8000, 270, 130, 950, 13,
     "Abril Sotelo", "CDMX-N04", 3, "Mar–Dom", "22:00–06:00", 19.2900, -99.1650, "potable", (None, 0)),
    ("demo_noche_5", "Pipas Medianoche Regia", "Monterrey", ["Monterrey", "Guadalupe"], 10000, 300, 160, 1150, 14,
     "Óscar Saldívar", "NL-N05", 6, "Lun–Sáb", "20:00–06:00", 25.6800, -100.3000, "potable", (4.50, 18)),
    ("demo_noche_6", "Agua Lunar Tapatía", "Guadalajara", ["Guadalajara", "Tlaquepaque"], 8000, 250, 120, 900, 12,
     "Vanessa Ochoa", "JAL-N06", 5, "Lun–Dom", "21:00–06:00", 20.6600, -103.3400, "tratada", (4.35, 12)),
]

PROVIDER_KEYS = ("clerk_user_id", "name", "zone", "zones", "capacity_l", "price_per_1000", "fixed_fee", "min_total",
                 "price_per_km", "driver_name", "plate", "years_active", "work_days", "work_hours",
                 "base_lat", "base_lng", "water_type", "rating")
PROVIDERS = []
for _i, _row in enumerate(_P):
    _d = dict(zip(PROVIDER_KEYS, _row))
    _h = zlib.crc32(_d["clerk_user_id"].encode())      # determinista: misma ruta, periodo y fase siempre
    _d["phone"] = f"55000000{10 + _i:02d}"
    _d["period_s"] = 300 + _h % 600
    _d["phase"] = round((_h % 1000) / 1000, 3)
    _d["seed"] = _h % 100000
    PROVIDERS.append(_d)

CITY_OF = {"mty": "Monterrey, Nuevo León", "gdl": "Guadalajara, Jalisco", "pue": "Puebla, Puebla",
           "qro": "Querétaro, Querétaro", "mid": "Mérida, Yucatán", "tij": "Tijuana, Baja California",
           "leon": "León, Guanajuato", "hmo": "Hermosillo, Sonora"}

# Clientes demo y su solicitud abierta: misma forma que reset_demo.DEMO_CLIENTS
# (clerk_user_id, nombre, rol, litros, tipo de agua, oferta MXN, lat, lng, dirección, zona)
CLIENTS = [
    ("demo_cliente_mty_1", "Ximena", "solicitante", 5000, "potable", 1300, 25.6290, -100.2840,
     "Av. Eugenio Garza Sada 2410, Col. Contry, Monterrey", "Monterrey"),
    ("demo_cliente_mty_2", "Gerardo", "solicitante", 3000, "tratada", 700, 25.6740, -100.4500,
     "Calle Nogal 120, Col. Santa Catarina Centro, Santa Catarina", "Santa Catarina"),
    ("demo_cliente_gdl_1", "Paola", "solicitante", 4000, "potable", 1000, 20.7000, -103.4100,
     "Av. Patria 1500, Col. Jardines Vallarta, Zapopan", "Zapopan"),
    ("demo_cliente_gdl_2", "Emilio", "solicitante", 6000, "tratada", 1200, 20.6420, -103.3100,
     "Calle Hidalgo 85, Col. Centro, Tlaquepaque", "Tlaquepaque"),
    ("demo_cliente_pue_1", "Citlali", "solicitante", 3000, "potable", 800, 19.0450, -98.2000,
     "Calle 5 Poniente 310, Col. Centro, Puebla", "Puebla"),
    ("demo_cliente_qro_1", "Octavio", "solicitante", 5000, "potable", 1250, 20.6350, -100.4350,
     "Av. Juriquilla 1200, Col. Jurica, Querétaro", "Querétaro"),
    ("demo_cliente_mid_1", "Yamile", "solicitante", 4000, "potable", 750, 20.9910, -89.6330,
     "Calle 60 #512, Col. García Ginerés, Mérida", "Mérida"),
    ("demo_cliente_tij_1", "Joaquín", "solicitante", 5000, "potable", 1700, 32.5260, -117.0250,
     "Blvd. Salinas 1800, Col. Zona Río, Tijuana", "Tijuana"),
    ("demo_cliente_tij_2", "Alondra", "vecino", 3000, "tratada", 900, 32.5000, -116.9700,
     "Calle Sexta 760, Col. Libertad, Tijuana", "Tijuana"),
    ("demo_cliente_leon_1", "Fátima", "solicitante", 4000, "tratada", 700, 21.1180, -101.6700,
     "Blvd. Campestre 301, Col. San Juan de Dios, León", "León"),
    ("demo_cliente_hmo_1", "Baltazar", "solicitante", 6000, "potable", 1500, 29.0900, -110.9800,
     "Blvd. Kino 450, Col. Modelo, Hermosillo", "Hermosillo"),
]

SEED_RATINGS = {p["clerk_user_id"]: p["rating"] for p in PROVIDERS}


# ---------------------------------------------------------------- SQL (seed_states.sql)
def _q(v) -> str:
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


def _route(p) -> list:
    from services import fleet_logic as fleet
    return fleet.generate_route(p["base_lat"], p["base_lng"], p["seed"])


def sql_text() -> str:
    """Contenido de database/seed_states.sql (idempotente: ON CONFLICT DO NOTHING)."""
    rows = []
    for p in PROVIDERS:
        rating = p["rating"]
        rows.append(
            "  ({name}, {zone}, {cap}, {p1000}, {fee}, {mn}, NULL, {cid}, {drv}, {plate}, {pkm}, {yrs}, {days}, {hrs},\n"
            "   {lat}, {lng}, {route}::jsonb, {period}, {phase}, {avg}, {cnt}, true, {water}, {zones}::jsonb, {phone},\n"
            "   {owner}, 'independiente', now(), now(), now())".format(
                name=_q(p["name"]), zone=_q(p["zone"]), cap=p["capacity_l"], p1000=p["price_per_1000"],
                fee=p["fixed_fee"], mn=p["min_total"], cid=_q(p["clerk_user_id"]), drv=_q(p["driver_name"]),
                plate=_q(p["plate"]), pkm=p["price_per_km"], yrs=p["years_active"], days=_q(p["work_days"]),
                hrs=_q(p["work_hours"]), lat=p["base_lat"], lng=p["base_lng"],
                route=_q(json.dumps(_route(p), separators=(",", ":"))), period=p["period_s"], phase=p["phase"],
                avg="NULL" if rating[0] is None else rating[0], cnt=rating[1], water=_q(p["water_type"]),
                zones=_q(json.dumps(p["zones"], ensure_ascii=False)), phone=_q(p["phone"]),
                owner=_q(p["driver_name"])))
    clients = ",\n".join(f"  ({_q(c[0])}, {_q(c[1])}, {_q(c[2])}, {_q(c[8])})" for c in CLIENTS)
    return (
        "-- GENERADO por `python scripts/state_demos.py --write-sql`. No editar a mano.\n"
        "-- Pipas y clientes demo de otras ciudades (Monterrey, Guadalajara, Puebla, Querétaro, Mérida,\n"
        "-- Tijuana, León y Hermosillo). Datos ficticios. Idempotente: ON CONFLICT DO NOTHING.\n"
        "-- Las solicitudes abiertas de los clientes las crea scripts/add_state_demos.py (o reset_demo.py).\n"
        "INSERT INTO providers (name, zone, capacity_l, price_per_1000, fixed_fee, min_total, wallet_address, clerk_user_id,\n"
        "                       driver_name, plate, price_per_km, years_active, work_days, work_hours,\n"
        "                       base_lat, base_lng, route, period_s, phase, rating_avg, rating_count, interview_done,\n"
        "                       water_type, zones, phone, owner_full_name, work_mode,\n"
        "                       onboarding_completed_at, tariff_confirmed_at, rules_accepted_at)\n"
        "VALUES\n" + ",\n".join(rows) + "\nON CONFLICT (clerk_user_id) DO NOTHING;\n\n"
        "INSERT INTO households (clerk_user_id, name, role, address, role_locked_at, client_at)\n"
        "SELECT v.cid, v.name, v.role, v.address, now(), now()\n"
        "  FROM (VALUES\n" + clients + "\n  ) AS v(cid, name, role, address)\n"
        "ON CONFLICT (clerk_user_id) DO NOTHING;\n"
    )


# ---------------------------------------------------------------- alta en una base
def apply_seed(conn) -> dict:
    """Inserta pipas y clientes que falten (no toca los existentes). Devuelve qué había y qué se agregó."""
    pids = [p["clerk_user_id"] for p in PROVIDERS]
    cids = [c[0] for c in CLIENTS]
    had_p = {r["clerk_user_id"] for r in conn.execute(
        "SELECT clerk_user_id FROM providers WHERE clerk_user_id = ANY(%s)", (pids,)).fetchall()}
    had_c = {r["clerk_user_id"] for r in conn.execute(
        "SELECT clerk_user_id FROM households WHERE clerk_user_id = ANY(%s)", (cids,)).fetchall()}
    conn.execute(sql_text())
    return {"providers_new": [p for p in PROVIDERS if p["clerk_user_id"] not in had_p],
            "providers_existing": [p for p in PROVIDERS if p["clerk_user_id"] in had_p],
            "clients_new": [c for c in CLIENTS if c[0] not in had_c],
            "clients_existing": [c for c in CLIENTS if c[0] in had_c]}


def valid_offer(conn, liters, lat, lng, t, water, offer):
    """La app rechaza ofertas por debajo del 50 % de la cotización más barata (depende de la hora y de
    las pipas disponibles): si la de ejemplo queda abajo, se sube al mínimo aceptado (múltiplo de $10)."""
    from services.fleet_service import build_quotes

    quotes = build_quotes(conn, liters, lat, lng, t, water_type=water)
    if not quotes:
        return offer
    floor = min(Decimal(str(q["total"])) for q in quotes) / 2
    return max(offer, int((floor / 10).to_integral_value(rounding="ROUND_CEILING")) * 10)


def create_missing_requests(conn, t) -> tuple:
    """Crea la solicitud abierta (oferta propia, 'draft') de cada cliente demo que aún no la tenga.
    Sin red para el clima. Devuelve (creadas, ya_existían) como listas de dicts."""
    from services import bid_service, weather_service

    created, skipped = [], []
    weather_service.reset_cache()
    saved = weather_service.fetcher
    weather_service.fetcher = lambda lat, lng: None
    try:
        for cid, name, _role, liters, water, offer, lat, lng, address, zone in CLIENTS:
            hid = conn.execute("SELECT id FROM households WHERE clerk_user_id = %s", (cid,)).fetchone()["id"]
            info = {"client": name, "zone": zone, "liters": liters, "water_type": water}
            if conn.execute("SELECT 1 FROM orders WHERE organizer_id = %s AND mode = 'bid' AND status = 'draft'",
                            (hid,)).fetchone():
                skipped.append(info)
                continue
            offer = valid_offer(conn, liters, lat, lng, t, water, offer)
            oid = bid_service.create_bid_order(conn, hid, liters, lat, lng, address, Decimal(offer),
                                               None, t, water_type=water)
            created.append({**info, "order_id": oid, "offer": offer})
    finally:
        weather_service.fetcher = saved
        weather_service.reset_cache()
    return created, skipped


def main(argv=None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--write-sql"]:
        SQL_PATH.write_text(sql_text(), encoding="utf-8")
        print(f"Escrito {SQL_PATH}")
        return 0
    print("Uso: python scripts/state_demos.py --write-sql", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
