# API v5: sin sanción antes del pago y liquidación semanal pagable

## 1. Sin sanción antes del pago

El viaje solo se confirma con el pedido **pagado completo** (`funded`). Si hay contrato firmado pero no está todo pagado y cancela **cualquiera** de las partes: $0, **sin strike** para la pipa, **no cuenta** para el bloqueo del cliente (2 en 30 días), y reembolso del 100 % a quien ya pagó (lo hace la pipa). Solo las cancelaciones con el pedido ya pagado (fase `firmado` o `en_camino`) cuentan para el bloqueo y llevan amonestación o strike.

- `cancellations.after_payment BOOLEAN`: `true` solo si la cancelación ocurrió con el pedido pagado. El bloqueo cuenta únicamente las de `after_payment`.
- `GET /api/orders/<id>/contract` → `policy.before_payment = {penalty: 0, strike: false, counts_toward_block: false, refund_pct: 100}`; las cláusulas (`terms`) y los `CancelQuote` reflejan la regla (`counts_toward_block=false`, `cancel_count=0`, `strike=false` antes del pago).

## 2. Liquidación semanal (`settlements`)

Cada semana (lunes a domingo, `America/Mexico_City`) la pipa debe a la plataforma sus amonestaciones (la comisión de 6 % + IVA del diseño original está en $0 por ahora, respuesta de pey del 15-dic-2026). **No se crea ningún cobro pey/CoDi ni se llama a ninguna API externa**: la pipa paga por SPEI/CoDi a la plataforma y lo reporta.

- Cierre perezoso: `GET /api/provider/earnings`, `GET /api/provider/settlements`, `GET /api/me` (lado pipero) y las cotizaciones (`build_quotes`) crean las filas de las semanas terminadas que aún no existen, solo con `total > 0`. `providers.settlements_closed_until` evita recalcular. Cada amonestación pendiente de la pipa se liga a su semana (`cancellations.settlement_id`).
- Plazo: `due_at` = fin de la semana + 7 días (domingo 23:59:59 CDMX). Si la semana se cierra tarde (nadie abrió la app), `due_at` es al menos 3 días después del cierre.
- Estados: `pendiente` → `reportada` (la pipa dice que pagó) → `pagada` (soporte verifica) | `condonada`. Soporte puede regresar `reportada`/`pagada` a `pendiente`.

### Endpoints

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/provider/settlements` | pipa | `{settlements[], payment{clabe, support_email, instructions}, suspended, suspension|null, pending_total, overdue_total, next_due_at}`. Cada liquidación: `id, period_start, period_end, commission, commission_iva, penalties, total, status, due_at, overdue, days_left, reported_at, reference, paid_at, verified_by, penalty_items[]`. |
| `POST /api/provider/settlements/<id>/report` `{reference}` | pipa | `reference` (folio o clave de rastreo, 4 a 80 caracteres) → `reportada`. 409 `settlement_closed` si ya está `pagada`/`condonada`. |
| `GET /api/admin/settlements?status=` | admin | Lista con `provider_id` y `provider_name`. |
| `POST /api/admin/settlements/<id>/verify` `{paid: true\|false}` | admin | `true` → `pagada` (y sus amonestaciones pasan a `aplicada`); `false` → `pendiente`. |
| `POST /api/admin/settlements/<id>/waive` | admin | → `condonada` (sus amonestaciones también). |

Los endpoints de admin usan `X-Admin-Token` (`ADMIN_TOKEN`; si no está definido responden 404). La CLABE sale de la variable de entorno `PLATFORM_CLABE`; si no está definida, `payment.instructions` dice "Pídele los datos a soporte: holahihola5@gmail.com".

### Suspensión por adeudo

Una pipa con una liquidación `pendiente` y `due_at` vencido está **suspendida por adeudo**:

- No sale en `/api/quotes`, `/api/fleet/quotes`, pujas simuladas ni pedidos directos (el cliente ve "Esta pipa no está disponible por ahora"; no se le revela el adeudo).
- `GET /api/provider/requests` responde `requests: []`, `suspended: true` y `suspension`.
- `POST /api/provider/requests/<id>/offer` y `POST /api/provider/orders/<id>/accept` responden **409 `provider_suspended`** con el monto, la fecha y cómo pagar (`error.details = {overdue_total, overdue_count, since, clabe, support_email}`).
- `reportada` **no** bloquea. Si soporte la rechaza vuelve a `pendiente` y bloquea otra vez si ya venció.
- Los pedidos ya aceptados siguen su curso normal.

### `GET /api/me` → `penalties`

`{pending_count, pending_total, blocked_until, overdue_count, overdue_total, suspended, next_due_at}`. Del lado pipero se basa en liquidaciones: `pending_*` suma las abiertas (`pendiente` y `reportada`) más amonestaciones aún sin cerrar en semana; `overdue_*` solo las `pendiente` vencidas; `next_due_at` el próximo vencimiento `pendiente`. Del lado cliente `suspended=false`, `next_due_at=null`.

## 3. Esquema y limpieza de datos legados

Todo está en `database/schema.sql` (idempotente). SQL que debe aplicarse en producción:

```sql
CREATE TABLE IF NOT EXISTS settlements (
  id SERIAL PRIMARY KEY,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  period_start DATE NOT NULL, period_end DATE NOT NULL,
  commission NUMERIC(12,2) NOT NULL DEFAULT 0, commission_iva NUMERIC(12,2) NOT NULL DEFAULT 0,
  penalties NUMERIC(12,2) NOT NULL DEFAULT 0, total NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','reportada','pagada','condonada')),
  due_at TIMESTAMPTZ NOT NULL, reported_at TIMESTAMPTZ, reference TEXT, paid_at TIMESTAMPTZ,
  verified_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider_id, period_start)
);
CREATE INDEX IF NOT EXISTS idx_settlements_provider ON settlements (provider_id);
CREATE INDEX IF NOT EXISTS idx_settlements_open ON settlements (status, due_at);
ALTER TABLE cancellations ADD COLUMN IF NOT EXISTS settlement_id INTEGER REFERENCES settlements(id) ON DELETE SET NULL;
ALTER TABLE cancellations ADD COLUMN IF NOT EXISTS after_payment BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS settlements_closed_until TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_cancellations_settlement ON cancellations (settlement_id);
```

Limpieza (se corre en el mismo archivo, segura de repetir): marca `after_payment = true` en lo que sí ocurrió con el pedido pagado (amonestación del cliente `aplicada`, las de la pipa con monto en fase `firmado`/`en_camino`/`retraso`, y las de retraso); pasa a `condonada` toda amonestación `pendiente` del cliente (nunca se descontó) y toda `pendiente` con `after_payment = false` en fase `firmado`/`en_camino` (se conserva el monto para el historial). Los strikes viejos de la pipa **no son rastreables** (`providers.strikes` es un contador sin referencia a la cancelación) y se dejan como están.
