-- =====================================================================
-- Agua en tu Casa · esquema de base de datos (PostgreSQL 16 / Neon)
-- Se ejecuta sobre una base vacía:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema.sql
-- Es idempotente: se puede correr de nuevo sin borrar datos.
-- Diagrama ER en texto: database/diagrama_ER.txt
-- =====================================================================

-- ---------------------------------------------------------------------
-- households: cada usuario de Clerk (hogar). role decide qué interfaz ve:
--   solicitante / vecino  -> app de clientes
--   proveedor             -> app de la pipa
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS households (
    id              SERIAL PRIMARY KEY,
    clerk_user_id   TEXT NOT NULL UNIQUE,
    name            TEXT,
    role            TEXT NOT NULL DEFAULT 'vecino'
                    CHECK (role IN ('solicitante', 'vecino', 'proveedor')),
    address         TEXT,
    wallet_address  TEXT,                       -- sin uso en pagos (columna heredada)
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- providers: pipas. clerk_user_id liga al dueño/repartidor que entra a la
-- interfaz de proveedor. min_total = piso al que baja negociando.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS providers (
    id              SERIAL PRIMARY KEY,
    name            TEXT NOT NULL,
    zone            TEXT NOT NULL,
    capacity_l      INTEGER NOT NULL CHECK (capacity_l > 0),
    price_per_1000  NUMERIC(12,2) NOT NULL CHECK (price_per_1000 >= 0),
    fixed_fee       NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (fixed_fee >= 0),
    min_total       NUMERIC(12,2) NOT NULL CHECK (min_total >= 0),
    wallet_address  TEXT,
    clerk_user_id   TEXT UNIQUE,
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_providers_zone ON providers (lower(zone));

-- ---------------------------------------------------------------------
-- orders: el pedido (individual o colectivo).
-- status: draft -> offered | no_offer -> accepted -> funded -> delivered
--         -> settled   (o cancelled antes de funded)
-- version sube cada vez que cambia lo que se acepta (precio, litros,
-- reparto). Aceptar con una versión vieja -> 409.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
    id                          SERIAL PRIMARY KEY,
    organizer_id                INTEGER NOT NULL REFERENCES households(id),
    raw_text                    TEXT,
    liters_total                INTEGER NOT NULL DEFAULT 0 CHECK (liters_total >= 0),
    zone                        TEXT,
    time_window                 TEXT,
    max_budget                  NUMERIC(12,2) CHECK (max_budget IS NULL OR max_budget >= 0),
    status                      TEXT NOT NULL DEFAULT 'draft'
                                CHECK (status IN ('draft','offered','no_offer','accepted',
                                                  'funded','delivered','settled','cancelled')),
    provider_id                 INTEGER REFERENCES providers(id),
    version                     INTEGER NOT NULL DEFAULT 0,
    provider_accepted_version   INTEGER,
    total_price                 NUMERIC(12,2),
    invite_code                 TEXT NOT NULL UNIQUE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_provider ON orders (provider_id);
CREATE INDEX IF NOT EXISTS idx_orders_organizer ON orders (organizer_id);

-- ---------------------------------------------------------------------
-- order_members: la parte de cada hogar. Cada hogar acepta, paga y
-- confirma SOLO lo suyo.
-- payment_status:  none | confirmed | refunded
-- delivery_status: pending | delivered | confirmed | disputed
-- payment_mode: simulated (solo con ALLOW_SIMULATED_PAYMENTS=1) | codi (pey).
-- idem_key: llave de idempotencia del pago simulado (/pay).
-- tx_hash: "SIM-..." en modo simulado; con CoDi, el transactionId de pey.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_members (
    id                  SERIAL PRIMARY KEY,
    order_id            INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    household_id        INTEGER NOT NULL REFERENCES households(id),
    liters              INTEGER NOT NULL CHECK (liters > 0),
    share               NUMERIC(12,2),
    accepted_version    INTEGER,
    payment_status      TEXT NOT NULL DEFAULT 'none'
                        CHECK (payment_status IN ('none','confirmed','refunded')),
    payment_mode        TEXT CHECK (payment_mode IN ('simulated','codi')),
    idem_key            TEXT UNIQUE,
    tx_hash             TEXT,
    paid_amount         NUMERIC(12,2),
    paid_at             TIMESTAMPTZ,
    delivered_liters    INTEGER CHECK (delivered_liters IS NULL OR delivered_liters >= 0),
    evidence_url        TEXT,
    delivery_status     TEXT NOT NULL DEFAULT 'pending'
                        CHECK (delivery_status IN ('pending','delivered','confirmed','disputed')),
    confirmed_liters    INTEGER,
    note                TEXT,
    UNIQUE (order_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_members_household ON order_members (household_id);

-- ---------------------------------------------------------------------
-- negotiation_log: cada ronda de la negociación del agente.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS negotiation_log (
    id           SERIAL PRIMARY KEY,
    order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    provider_id  INTEGER NOT NULL REFERENCES providers(id),
    round        INTEGER NOT NULL,
    offer        NUMERIC(12,2) NOT NULL,
    message      TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_neglog_order ON negotiation_log (order_id);

-- ---------------------------------------------------------------------
-- Pipas en el mapa (contrato: API_PIPAS.md). Todo idempotente: se puede
-- re-aplicar sobre una base con datos.
-- providers: datos del pipero, ruta simulada (route = lista cerrada de
-- [lat,lng]; posición = f((t/period_s)+phase)), calificación y entrevista.
-- ---------------------------------------------------------------------
ALTER TABLE providers ADD COLUMN IF NOT EXISTS driver_name     TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS plate           TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS price_per_km    NUMERIC(12,2);
ALTER TABLE providers ADD COLUMN IF NOT EXISTS years_active    INTEGER;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS work_days       TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS work_hours      TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS base_lat        DOUBLE PRECISION;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS base_lng        DOUBLE PRECISION;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS route           JSONB;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS period_s        INTEGER;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS phase           DOUBLE PRECISION;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS rating_avg      NUMERIC(3,2);
ALTER TABLE providers ADD COLUMN IF NOT EXISTS rating_count    INTEGER DEFAULT 0;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS interview_done  BOOLEAN DEFAULT false;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS interview       JSONB;

-- orders: pedido directo con cita y destino. mode: negotiated | direct.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS lat             DOUBLE PRECISION;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS lng             DOUBLE PRECISION;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS address         TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS scheduled_at    TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatched_at   TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatched_from JSONB;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS mode            TEXT DEFAULT 'negotiated';
-- Oferta propia: cuándo se fijó la oferta vigente (las pipas demo pujan contando desde aquí).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS offer_at        TIMESTAMPTZ;

-- ratings: una calificación por hogar y pedido (1 a 5 estrellas).
CREATE TABLE IF NOT EXISTS ratings (
    id            SERIAL PRIMARY KEY,
    order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    household_id  INTEGER NOT NULL REFERENCES households(id),
    provider_id   INTEGER NOT NULL REFERENCES providers(id),
    stars         INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
    comment       TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (order_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ratings_provider ON ratings (provider_id);

-- ---------------------------------------------------------------------
-- Pagos CoDi con pey (docs: https://docs.pey.mx). Idempotente.
-- ---------------------------------------------------------------------
-- order_members.payment_mode: 'tangem' desapareció; 'codi' lo reemplaza.
UPDATE order_members SET payment_mode = 'simulated' WHERE payment_mode = 'tangem';
ALTER TABLE order_members DROP CONSTRAINT IF EXISTS order_members_payment_mode_check;
ALTER TABLE order_members ADD CONSTRAINT order_members_payment_mode_check
    CHECK (payment_mode IS NULL OR payment_mode IN ('simulated','codi'));

-- providers: cuenta bancaria propia registrada en pey (nunca se guarda la CLABE completa).
-- codi_status: PENDING | PROCESSING | ACTIVE | ERROR. Los QR llevan bankAccountId
-- solo cuando está en ACTIVE; si no, cobran a la cuenta por defecto de la API key.
ALTER TABLE providers ADD COLUMN IF NOT EXISTS pey_bank_account_id TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS codi_status         TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS clabe_last4         TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS bank_alias          TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS bank_holder         TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS bank_entity         TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS bank_error          TEXT;
CREATE INDEX IF NOT EXISTS idx_providers_pey_bank ON providers (pey_bank_account_id);

-- codi_charges: un QR CoDi por miembro (qr_id = IDC de Banxico).
CREATE TABLE IF NOT EXISTS codi_charges (
    id                  SERIAL PRIMARY KEY,
    order_id            INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    member_id           INTEGER NOT NULL REFERENCES order_members(id) ON DELETE CASCADE,
    qr_id               TEXT NOT NULL UNIQUE,
    qr_string           TEXT NOT NULL,
    amount              NUMERIC(12,2),
    concept             TEXT,
    num_ref             TEXT,
    bank_account_id     TEXT,                    -- NULL = cuenta por defecto de la API key
    expires_at          TIMESTAMPTZ,
    status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','paid','expired')),
    last_reconciled_at  TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_codi_charges_member ON codi_charges (member_id);
CREATE INDEX IF NOT EXISTS idx_codi_charges_order ON codi_charges (order_id);

-- codi_payments: cada pago recibido (un QR admite varios). transaction_id UNIQUE
-- hace idempotente el webhook y la conciliación.
CREATE TABLE IF NOT EXISTS codi_payments (
    id              SERIAL PRIMARY KEY,
    transaction_id  TEXT NOT NULL UNIQUE,
    charge_id       INTEGER NOT NULL REFERENCES codi_charges(id) ON DELETE CASCADE,
    member_id       INTEGER NOT NULL REFERENCES order_members(id) ON DELETE CASCADE,
    amount          NUMERIC(12,2),
    date_paid       TIMESTAMPTZ,
    tracking_key    TEXT,
    source          TEXT CHECK (source IN ('webhook','reconcile')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_codi_payments_member ON codi_payments (member_id);

-- webhook_events: webhook-id ya procesados (idempotencia de /api/webhooks/pey).
CREATE TABLE IF NOT EXISTS webhook_events (
    webhook_id   TEXT PRIMARY KEY,
    type         TEXT,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- API v2 (API_V2.md): clima, reputación/castigos, oferta propia y reportes. Idempotente.
-- orders.mode ahora: negotiated | direct | bid
-- ---------------------------------------------------------------------
ALTER TABLE providers ADD COLUMN IF NOT EXISTS weather_auto   BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS penalty_until  TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS penalty_reason TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS strikes        INTEGER NOT NULL DEFAULT 0;

-- bids: pujas de las pipas a una oferta propia del cliente (mode = 'bid').
-- kind: accept = toma el precio del cliente; counter = contraoferta.
CREATE TABLE IF NOT EXISTS bids (
    id           SERIAL PRIMARY KEY,
    order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    provider_id  INTEGER NOT NULL REFERENCES providers(id),
    total        NUMERIC(12,2) NOT NULL CHECK (total > 0),
    kind         TEXT NOT NULL CHECK (kind IN ('accept','counter')),
    status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','chosen','rejected')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (order_id, provider_id)
);
CREATE INDEX IF NOT EXISTS idx_bids_order ON bids (order_id);

-- reports: quejas de un hogar que pagó. No afectan la reputación hasta que soporte
-- las marca 'verificado'.
CREATE TABLE IF NOT EXISTS reports (
    id               SERIAL PRIMARY KEY,
    folio            TEXT NOT NULL UNIQUE,
    order_id         INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    household_id     INTEGER NOT NULL REFERENCES households(id),
    provider_id      INTEGER NOT NULL REFERENCES providers(id),
    category         TEXT NOT NULL CHECK (category IN ('calidad_agua','no_llego','litros_incompletos',
                                                       'cobro_indebido','trato','otro')),
    description      TEXT,
    status           TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','verificado','descartado')),
    resolution_note  TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at      TIMESTAMPTZ,
    UNIQUE (order_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_reports_provider ON reports (provider_id);

-- ---------------------------------------------------------------------
-- API v3 (API_V3.md): roles separados, contrato y amonestaciones. Idempotente.
-- households.role_locked_at: NULL = aún no elige rol (va al onboarding).
-- orders.contract: foto inmutable al quedar 'accepted'.
-- order_members.refund_*: reembolsos que debe hacer la pipa (no hay cuenta concentradora).
-- ---------------------------------------------------------------------
ALTER TABLE households ADD COLUMN IF NOT EXISTS role_locked_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS contract JSONB;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS contract_signed_at TIMESTAMPTZ;
ALTER TABLE order_members ADD COLUMN IF NOT EXISTS refund_due NUMERIC(12,2);
ALTER TABLE order_members ADD COLUMN IF NOT EXISTS refund_status TEXT
    CHECK (refund_status IN ('pendiente','hecho'));
CREATE TABLE IF NOT EXISTS cancellations (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  by_party TEXT NOT NULL CHECK (by_party IN ('client','provider')),
  household_id INTEGER REFERENCES households(id),
  provider_id INTEGER REFERENCES providers(id),
  phase TEXT NOT NULL, penalty NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_total NUMERIC(12,2) NOT NULL DEFAULT 0, reason TEXT,
  penalty_status TEXT NOT NULL DEFAULT 'pendiente' CHECK (penalty_status IN ('pendiente','aplicada','condonada')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cancellations_order ON cancellations (order_id);
CREATE INDEX IF NOT EXISTS idx_cancellations_household ON cancellations (household_id);
CREATE INDEX IF NOT EXISTS idx_cancellations_provider ON cancellations (provider_id);

-- ---------------------------------------------------------------------
-- API v4 (API_V4.md): una cuenta puede tener lado cliente y lado pipero.
-- client_at / provider_at: cuándo se registró en cada lado. role guarda el
-- subrol de cliente (solicitante/vecino) o 'proveedor' si solo es pipero.
-- ---------------------------------------------------------------------
ALTER TABLE households ADD COLUMN IF NOT EXISTS client_at TIMESTAMPTZ;
ALTER TABLE households ADD COLUMN IF NOT EXISTS provider_at TIMESTAMPTZ;
UPDATE households SET client_at = role_locked_at
 WHERE client_at IS NULL AND provider_at IS NULL AND role_locked_at IS NOT NULL AND role <> 'proveedor';
UPDATE households SET provider_at = role_locked_at
 WHERE provider_at IS NULL AND client_at IS NULL AND role_locked_at IS NOT NULL AND role = 'proveedor';

-- ---------------------------------------------------------------------
-- API v5 (API_V5.md): sin sanción antes del pago y liquidación semanal pagable. Idempotente.
-- settlements: corte semanal (lun-dom, hora de CDMX) de la pipa con la plataforma: amonestaciones
-- (la comisión está en $0 por ahora; las columnas quedan por compatibilidad). status: pendiente | reportada (la pipa dice que pagó) | pagada (soporte lo verificó)
-- | condonada. Con una 'pendiente' vencida (due_at) la pipa queda suspendida por adeudo.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settlements (
  id SERIAL PRIMARY KEY,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  commission NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_iva NUMERIC(12,2) NOT NULL DEFAULT 0,
  penalties NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pendiente'
         CHECK (status IN ('pendiente','reportada','pagada','condonada')),
  due_at TIMESTAMPTZ NOT NULL,
  reported_at TIMESTAMPTZ,
  reference TEXT,
  paid_at TIMESTAMPTZ,
  verified_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider_id, period_start)
);
CREATE INDEX IF NOT EXISTS idx_settlements_provider ON settlements (provider_id);
CREATE INDEX IF NOT EXISTS idx_settlements_open ON settlements (status, due_at);
ALTER TABLE cancellations ADD COLUMN IF NOT EXISTS settlement_id INTEGER REFERENCES settlements(id) ON DELETE SET NULL;
-- after_payment: la cancelación ocurrió con el pedido pagado completo (solo esas cuentan para el
-- bloqueo del cliente y llevan amonestación/strike).
ALTER TABLE cancellations ADD COLUMN IF NOT EXISTS after_payment BOOLEAN NOT NULL DEFAULT false;
-- providers.settlements_closed_until: lunes (CDMX) hasta el que ya se cerraron las semanas.
ALTER TABLE providers ADD COLUMN IF NOT EXISTS settlements_closed_until TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_cancellations_settlement ON cancellations (settlement_id);

-- Limpieza de datos de la política anterior (seguro de repetir):
-- 1) after_payment = true para lo que sí ocurrió con el pedido pagado: la amonestación del cliente
--    descontada del reembolso, las de la pipa con dinero y las de retraso.
UPDATE cancellations SET after_payment = true
 WHERE NOT after_payment AND penalty > 0
   AND ((by_party = 'client' AND penalty_status = 'aplicada')
        OR (by_party = 'provider' AND phase IN ('firmado','en_camino','retraso'))
        OR phase = 'retraso');
-- 2) Amonestaciones del cliente que nunca se descontaron: ya no se cobran.
UPDATE cancellations SET penalty_status = 'condonada'
 WHERE by_party = 'client' AND penalty_status = 'pendiente';
-- 3) Cancelaciones con contrato firmado pero sin pago completo (de cualquier lado): el monto se
--    conserva para el historial, pero quedan condonadas y fuera del bloqueo (after_payment = false).
UPDATE cancellations SET penalty_status = 'condonada'
 WHERE penalty_status = 'pendiente' AND NOT after_payment AND phase IN ('firmado','en_camino');

-- Índices de rendimiento (idempotentes). Consultas calientes: solicitudes abiertas por estado,
-- viajes activos por pipa (cotizar) y ofertas por pipa (solicitudes de la pipa).
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_active_trip ON orders (provider_id, dispatched_at DESC)
    WHERE status = 'funded' AND dispatched_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bids_provider ON bids (provider_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders (created_at DESC);

-- ---------------------------------------------------------------------
-- Alta de pipero (onboarding obligatorio, API_V6.md). Idempotente.
-- Mientras onboarding_completed_at sea NULL la pipa no aparece a los clientes (flota, cotizaciones,
-- ofertas) y los endpoints de acción del pipero (solicitudes, ofertar, aceptar...) responden
-- 409 onboarding_required. onboarding_step = pasos consecutivos ya completos (0-5).
-- ---------------------------------------------------------------------
ALTER TABLE providers ADD COLUMN IF NOT EXISTS phone                   TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS owner_full_name         TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS work_mode               TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS company_name            TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS company_role            TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS fleet_size              INTEGER;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS water_type              TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS zones                   JSONB;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS onboarding_step         INTEGER;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS tariff_confirmed_at     TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS rules_accepted_at       TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;

-- Respaldo (solo pipas que nunca tocaron el asistente: onboarding_step IS NULL):
-- 1) pipas demo/simuladas (clerk_user_id que no empieza con "user_") quedan completas;
-- 2) pipas reales que ya hicieron la entrevista y tienen cuenta CoDi registrada quedan completas.
UPDATE providers SET onboarding_completed_at = now(), tariff_confirmed_at = COALESCE(tariff_confirmed_at, now()),
                     rules_accepted_at = COALESCE(rules_accepted_at, now())
 WHERE onboarding_completed_at IS NULL AND onboarding_step IS NULL
   AND (clerk_user_id IS NULL OR clerk_user_id NOT LIKE 'user\_%');
UPDATE providers SET onboarding_completed_at = now(), tariff_confirmed_at = COALESCE(tariff_confirmed_at, now()),
                     rules_accepted_at = COALESCE(rules_accepted_at, now())
 WHERE onboarding_completed_at IS NULL AND onboarding_step IS NULL
   AND interview_done AND pey_bank_account_id IS NOT NULL;


-- ---------------------------------------------------------------------
-- API v7 (API_V7.md): tope demo, cobro push CoDi, tipo de agua. Idempotente.
-- ---------------------------------------------------------------------
-- codi_charges: `amount` = parte real del miembro; `charged_amount` = lo que se le pidió a pey
-- (min(parte, DEMO_CHARGE_CAP)). kind = 'qr' | 'push'. Un push no tiene QR (qr_id/qr_string NULL)
-- y se identifica con pey_transaction_id; solo se guardan los últimos 4 dígitos del teléfono.
ALTER TABLE codi_charges ADD COLUMN IF NOT EXISTS charged_amount       NUMERIC(12,2);
ALTER TABLE codi_charges ADD COLUMN IF NOT EXISTS kind                 TEXT NOT NULL DEFAULT 'qr';
ALTER TABLE codi_charges ADD COLUMN IF NOT EXISTS pey_transaction_id   TEXT;
ALTER TABLE codi_charges ADD COLUMN IF NOT EXISTS phone_last4          TEXT;
ALTER TABLE codi_charges ALTER COLUMN qr_id DROP NOT NULL;
ALTER TABLE codi_charges ALTER COLUMN qr_string DROP NOT NULL;
UPDATE codi_charges SET charged_amount = amount WHERE charged_amount IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_codi_charges_pey_tx ON codi_charges (pey_transaction_id)
    WHERE pey_transaction_id IS NOT NULL;

-- Tipo de agua: 'potable' (consumo humano) | 'tratada' (lavado, riego, construcción).
UPDATE providers SET water_type = 'tratada' WHERE water_type = 'no_potable';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS water_type TEXT;
-- Pipas demo sin tipo: 1 de cada 3 (por id) tratada, el resto potable. Las reales con NULL no se tocan.
UPDATE providers SET water_type = 'tratada'
 WHERE water_type IS NULL AND clerk_user_id LIKE 'demo\_%' AND id % 3 = 0;
UPDATE providers SET water_type = 'potable'
 WHERE water_type IS NULL AND clerk_user_id LIKE 'demo\_%';

-- ---------------------------------------------------------------------
-- API v8 (API_V8.md): plazo para juntar el pago, entrega "cuándo" al pagar y contrato vigente
-- hasta que el pedido esté pagado completo. Idempotente.
-- funding_hours: plazo elegido (2|6|12|24|48); NULL = default según miembros al aceptarse.
-- funding_deadline: se fija cuando el pedido pasa a 'accepted' (ya se puede pagar).
-- delivery_mode: 'asap' | 'scheduled' (se elige al pagar); scheduled_at ya existía.
-- funded_at: instante en que el pedido quedó pagado completo (referencia de retraso en 'asap').
-- cancel_reason: 'funding_expired' cuando el plazo venció (cancelación automática sin sanción).
-- ---------------------------------------------------------------------
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funding_hours     INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funding_deadline  TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funding_extended  BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_mode     TEXT NOT NULL DEFAULT 'asap';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funded_at         TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason     TEXT;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_funding_hours_check;
ALTER TABLE orders ADD CONSTRAINT orders_funding_hours_check
    CHECK (funding_hours IS NULL OR funding_hours IN (2, 6, 12, 24, 48));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_delivery_mode_check;
ALTER TABLE orders ADD CONSTRAINT orders_delivery_mode_check
    CHECK (delivery_mode IN ('asap', 'scheduled'));
-- La cancelación automática por plazo vencido la registra el sistema.
ALTER TABLE cancellations DROP CONSTRAINT IF EXISTS cancellations_by_party_check;
ALTER TABLE cancellations ADD CONSTRAINT cancellations_by_party_check
    CHECK (by_party IN ('client', 'provider', 'system'));
CREATE INDEX IF NOT EXISTS idx_orders_funding_deadline ON orders (funding_deadline)
    WHERE status = 'accepted';
-- Respaldo de datos previos (seguro de repetir): pedidos con cita pasan a 'scheduled'; los ya
-- pagados toman updated_at como momento de pago.
UPDATE orders SET delivery_mode = 'scheduled' WHERE scheduled_at IS NOT NULL AND delivery_mode = 'asap';
UPDATE orders SET funded_at = updated_at
 WHERE funded_at IS NULL AND status IN ('funded', 'delivered', 'settled');

-- Aviso visible cuando el total del pedido cambió por los litros realmente juntados.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_adjustment JSONB;

-- ---------------------------------------------------------------------
-- Oferta estilo DiDi: las pipas pueden rechazar el precio ('reject', con motivo) y la oferta
-- puede dirigirse a una sola pipa (orders.target_provider_id). Idempotente.
-- ---------------------------------------------------------------------
ALTER TABLE bids ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE bids ADD COLUMN IF NOT EXISTS quote  NUMERIC(12,2);   -- tarifa de la pipa simulada usada para decidir
ALTER TABLE bids DROP CONSTRAINT IF EXISTS bids_kind_check;
ALTER TABLE bids ADD CONSTRAINT bids_kind_check CHECK (kind IN ('accept','counter','reject'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS target_provider_id INTEGER REFERENCES providers(id);
