-- =====================================================================
-- Agua en tu Casa · usuarios de la demo + orden de respaldo ya "funded".
-- Correr DESPUÉS de seed.sql. Solo para la demo (no producción real).
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed_demo.sql
--
-- Los clerk_user_id "demo_*" sirven con el header X-User-Id cuando
-- ALLOW_DEV_AUTH=1. Para entrar con Clerk de verdad, cambia el
-- clerk_user_id por el "sub" (user_xxx) de cada cuenta de Clerk.
-- =====================================================================

INSERT INTO households (clerk_user_id, name, role, address) VALUES
  ('demo_lupita', 'Lupita',          'solicitante', 'Calle Cedro 12, Iztapalapa'),
  ('demo_ariana', 'Ariana',          'vecino',      'Calle Cedro 14, Iztapalapa'),
  ('demo_beto',   'Pipas Don Beto',  'proveedor',   'Av. Ermita 300, Iztapalapa')
ON CONFLICT (clerk_user_id) DO NOTHING;
UPDATE households SET role_locked_at = now() WHERE clerk_user_id LIKE 'demo_%' AND role_locked_at IS NULL;

-- Orden de respaldo: 5,000 L, Don Beto, $950, ambas pagaron (simulado).
DO $$
DECLARE
  v_lupita INT; v_ariana INT; v_beto INT; v_order INT;
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE invite_code = 'DEMO01') THEN
    RETURN;
  END IF;
  SELECT id INTO v_lupita FROM households WHERE clerk_user_id = 'demo_lupita';
  SELECT id INTO v_ariana FROM households WHERE clerk_user_id = 'demo_ariana';
  SELECT id INTO v_beto   FROM providers  WHERE clerk_user_id = 'demo_beto';

  INSERT INTO orders (organizer_id, raw_text, liters_total, zone, time_window, max_budget,
                      status, provider_id, version, provider_accepted_version, total_price, invite_code)
  VALUES (v_lupita, 'Necesitamos 5000 litros hoy en Iztapalapa, máximo 1000 pesos',
          5000, 'Iztapalapa', 'hoy 4-7pm', 1000, 'funded', v_beto, 1, 1, 950, 'DEMO01')
  RETURNING id INTO v_order;

  INSERT INTO order_members (order_id, household_id, liters, share, accepted_version,
                             payment_status, payment_mode, idem_key, tx_hash, paid_amount, paid_at)
  VALUES
    (v_order, v_lupita, 2500, 475, 1, 'confirmed', 'simulated', 'demo-lupita-1', 'SIM-DEMO-LUPITA', 475, now()),
    (v_order, v_ariana, 2500, 475, 1, 'confirmed', 'simulated', 'demo-ariana-1', 'SIM-DEMO-ARIANA', 475, now());

  INSERT INTO negotiation_log (order_id, provider_id, round, offer, message) VALUES
    (v_order, v_beto, 1, 1100, 'Precio inicial'),
    (v_order, v_beto, 2,  990, 'El agente pidió 10% menos; el proveedor aceptó 990'),
    (v_order, v_beto, 3,  950, 'El agente pidió 10% menos; el proveedor llegó a su mínimo (950)');
END $$;

-- Ubicación de la demo (Lupita y Ariana en Iztapalapa): el destino de la orden DEMO01,
-- para que /api/orders/<id>/tracking tenga a dónde mandar la pipa. Idempotente.
UPDATE orders
   SET lat = 19.3562, lng = -99.0881, address = 'Calle Cedro 12, Iztapalapa', mode = COALESCE(mode, 'negotiated')
 WHERE invite_code = 'DEMO01' AND lat IS NULL;

-- ---------------------------------------------------------------------
-- Solicitudes abiertas de clientes demo (nadie las ha tomado): las pipas
-- con cuenta real las ven en su mapa y pueden ofertar. Si una ya se tomó,
-- al siguiente arranque se publica otra igual (siempre hay demanda en la demo).
-- ---------------------------------------------------------------------
INSERT INTO households (clerk_user_id, name, role, address) VALUES
  ('demo_carmen', 'Carmen', 'solicitante', 'Calle Jacarandas 45, Iztapalapa'),
  ('demo_rosa',   'Rosa',   'solicitante', 'Av. Tláhuac 1200, Iztapalapa'),
  ('demo_luis',   'Luis',   'solicitante', 'Calle Fresno 8, Coyoacán'),
  ('demo_marta',  'Marta',  'solicitante', 'Calle Cedro 30, Iztapalapa')
ON CONFLICT (clerk_user_id) DO NOTHING;
UPDATE households SET role_locked_at = now() WHERE clerk_user_id LIKE 'demo_%' AND role_locked_at IS NULL;

DO $$
DECLARE
  r RECORD; v_h INT; v_o INT;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('demo_carmen', 5000,  1300::numeric, 'Iztapalapa', 19.3641, -99.0752, 'Calle Jacarandas 45, Iztapalapa', 'hoy en la tarde'),
      ('demo_rosa',   3000,   900::numeric, 'Iztapalapa', 19.3483, -99.0598, 'Av. Tláhuac 1200, Iztapalapa',    'mañana temprano'),
      ('demo_luis',   10000, 2600::numeric, 'Coyoacán',   19.3331, -99.1502, 'Calle Fresno 8, Coyoacán',        'hoy antes de las 6pm'),
      ('demo_marta',  2500,   450::numeric, 'Iztapalapa', 19.3590, -99.0890, 'Calle Cedro 30, Iztapalapa',      'lo antes posible')
    ) AS t(cid, liters, budget, zone, lat, lng, address, win)
  LOOP
    SELECT id INTO v_h FROM households WHERE clerk_user_id = r.cid;
    IF NOT EXISTS (SELECT 1 FROM orders WHERE organizer_id = v_h AND status IN ('draft', 'no_offer')) THEN
      INSERT INTO orders (organizer_id, raw_text, liters_total, zone, time_window, max_budget,
                          status, version, invite_code, lat, lng, address, mode)
      VALUES (v_h, format('Necesito %s litros en %s, máximo %s pesos', r.liters, r.zone, r.budget),
              r.liters, r.zone, r.win, r.budget, 'no_offer', 0,
              'D' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 5)),
              r.lat, r.lng, r.address, 'negotiated')
      RETURNING id INTO v_o;
      INSERT INTO order_members (order_id, household_id, liters) VALUES (v_o, v_h, r.liters);
    END IF;
  END LOOP;
END $$;
