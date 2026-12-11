# API v8 · plazo para juntar el pago, "cuándo" al pagar y contrato vigente

Errores: `{"error": "<code>", "message": "..."}`; los de `details` usan `{"error": {"code","message","details"}, "message"}`.
Todo el tiempo sale de `fleet_logic.now` (las pruebas lo mueven).

## 1. Plazo de pago (`funding_deadline`)

- Al crear (`POST /api/orders`, `/api/orders/direct`, `/api/orders/bid`, `/api/orders/<id>/negotiate`) se acepta
  `funding_hours` opcional ∈ `{2, 6, 12, 24, 48}`; otro valor → `400 invalid_funding_hours`
  (`{"error":{"code":"invalid_funding_hours","message":"funding_hours debe ser 2, 6, 12, 24 o 48","details":{"allowed":[2,6,12,24,48]}}}`).
- Sin valor: **24 h si es compra en conjunto (más de un hogar) y 2 h si es solo**. No existe un campo "solo/conjunto"
  al crear (un pedido puede recibir vecinos después), así que el default se decide **al aceptarse**, según los
  hogares que tiene en ese momento. Antes de aceptarse, `funding_hours` muestra el default actual como vista previa.
- `funding_deadline = momento en que el pedido pasa a 'accepted' + funding_hours`. Ese es el instante en que ya se
  puede pagar (todos los hogares y la pipa firmaron). En pedidos directos con pipa que acepta sola, corre desde que el
  último hogar firma. Pedidos que ya estaban `accepted` antes de aplicar v8 no tienen plazo (nunca expiran).
- Campos nuevos en el JSON de la orden (`serialize_order`, también en `/api/provider/orders*`):

```json
{"funding_hours": 24, "funding_deadline": "2026-12-12T18:00:00+00:00", "funding_extended": false,
 "seconds_to_deadline": 86400,
 "delivery_mode": "asap", "scheduled_at": null, "funded_at": null,
 "contract_status": "firmado_pendiente_pago",
 "cancel_reason": null, "cancel_message": null}
```
`funding_deadline` y `seconds_to_deadline` son `null` fuera de `status = "accepted"` (antes de aceptarse y una vez pagada o cancelada);
`seconds_to_deadline` nunca es negativo. `GET /api/orders/mine` agrega por fila `funding_deadline`, `seconds_to_deadline`,
`delivery_mode`, `scheduled_at`, `cancel_reason`.

### Expiración automática
Con `now > funding_deadline` y la orden sin pagar completo (`accepted`), la orden pasa a `cancelled` con
`cancel_reason: "funding_expired"` y
`cancel_message: "No se juntó el pago a tiempo. Nadie fue sancionado y se devuelve lo pagado."`.
- Sin amonestación, sin strike, no cuenta para el bloqueo del cliente (igual que cancelar antes del pago completo).
- Quien ya pagó queda `payment_status: "refunded"`, `refund_due = lo pagado`, `refund_status: "pendiente"`; la pipa lo marca
  con `POST /api/provider/orders/<id>/refunds/<member_id>/done` (mecanismo existente).
- Se registra en `cancellations` con `by_party = 'system'`, `phase = 'firmado'`, `penalty = 0`, `penalty_status = 'condonada'`,
  `after_payment = false`, `reason = 'funding_expired'`. En el JSON:
```json
"cancellation": {"id": 9, "by": "system", "phase": "firmado", "penalty": 0, "refund_total": 237.5,
  "reason": "funding_expired", "penalty_status": "condonada", "collected_via": "none",
  "counts_toward_block": false, "created_at": "2026-12-11T20:00:01+00:00"}
```
- Perezosa, idempotente y con bloqueo de fila: cada lectura de la orden (`serialize_order`, `GET /api/orders/<id>`,
  `/contract`, listas y detalle de la pipa) la revisa; además un barrido global (una vez cada 5 min por proceso) corre
  en `GET /api/orders/mine`, `GET /api/provider/orders` y `GET /api/provider/requests`.
- Pagar con el plazo vencido (`POST .../pay`, `.../codi/charge`, `.../codi/push`) → `409 funding_expired`. Un pago CoDi que ya
  estaba en curso y llega por webhook antes de que la orden se haya cancelado sí se acepta.

### POST /api/orders/<id>/funding/extend  (solo organizador)
Suma 24 h al plazo, una sola vez. Devuelve la orden. `403 not_organizer`; `409 already_extended`;
`409 order_not_pending_funding` (no está `accepted`, ya está pagada/cancelada o el plazo ya venció; en ese caso además queda cancelada).
```json
{"id": 12, "status": "accepted", "funding_hours": 24, "funding_extended": true,
 "funding_deadline": "2026-12-13T18:00:00+00:00", "seconds_to_deadline": 172800, "...": "..."}
```

## 2. Cuándo se entrega: se elige al pagar

### PUT /api/orders/<id>/schedule  (solo organizador)
Body `{"mode": "asap"}` o `{"mode": "scheduled", "scheduled_at": "2026-12-12T10:00:00-06:00"}`. Devuelve la orden.
- Estados permitidos: `accepted` (pendiente de pago) o `funded` con la pipa sin salir. Otros → `409 order_not_schedulable`;
  con la pipa ya despachada → `409 already_dispatched`.
- `scheduled_at` debe estar entre ahora + 1 h y ahora + 7 días → `400 invalid_scheduled_at`. `mode` inválido → `400 invalid_mode`. No organizador → `403 not_organizer`.
- `asap` borra `scheduled_at` (queda `null`) y, si ya está pagada, despacha de inmediato. También actualiza `time_window` ("lo antes posible" o "dd/mm HH:MM").
- Al quedar **pagada completa**: si `delivery_mode = scheduled` y `scheduled_at < ahora + 30 min` pasa a `asap` (`scheduled_at = null`) y la pipa sale.
  `funded_at` guarda el momento del pago completo.
- Compatibilidad: `scheduled_at` en `POST /api/orders`, `/direct` y `/bid` se sigue aceptando (futuro; si no, `400 invalid_scheduled_at`) y deja `delivery_mode = "scheduled"`.
  Sin él, `delivery_mode = "asap"` (default).
- Retraso (`contract_service.is_late`): referencia = `scheduled_at` si es programada; si es `asap`, `funded_at` mientras la pipa no haya salido
  (una vez en camino manda su ETA de viaje, como antes). Retraso = referencia + 60 min.
- Vistas de la pipa: `GET /api/provider/orders[/<id>]` trae `delivery_mode`, `scheduled_at`, `funding_deadline`, `funding_hours`, `seconds_to_deadline`;
  cada item de `GET /api/provider/requests` trae `delivery_mode`, `scheduled_at`, `funding_hours`, `funding_deadline` (null mientras no hay oferta aceptada).
  `GET /api/orders/<id>/tracking` agrega `delivery_mode`.

## 3. Contrato vigente solo con pago completo

`contract_status` (en el JSON de la orden y en `GET /api/orders/<id>/contract`, desde el punto de vista de quien consulta):

| Valor | Cuándo |
|---|---|
| `pendiente_firma` | el hogar que mira aún no aceptó la versión vigente (la pipa u otras vistas sin hogar: aún no está `accepted`) |
| `firmado_pendiente_pago` | el hogar ya aceptó (o la orden está `accepted`) pero no está pagada completa |
| `vigente` | `funded`, `delivered`, `settled` |
| `cancelado` | `cancelled` |

Cancelar antes del pago completo sigue siendo gratis para cliente, pipa y sistema (`penalty: 0`, sin strike, sin bloqueo); cubierto por tests.

## 4. SQL de producción (todo en `database/schema.sql`, idempotente)

```sql
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funding_hours     INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funding_deadline  TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funding_extended  BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_mode     TEXT NOT NULL DEFAULT 'asap';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funded_at         TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason     TEXT;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_funding_hours_check;
ALTER TABLE orders ADD CONSTRAINT orders_funding_hours_check CHECK (funding_hours IS NULL OR funding_hours IN (2, 6, 12, 24, 48));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_delivery_mode_check;
ALTER TABLE orders ADD CONSTRAINT orders_delivery_mode_check CHECK (delivery_mode IN ('asap', 'scheduled'));
ALTER TABLE cancellations DROP CONSTRAINT IF EXISTS cancellations_by_party_check;
ALTER TABLE cancellations ADD CONSTRAINT cancellations_by_party_check CHECK (by_party IN ('client', 'provider', 'system'));
CREATE INDEX IF NOT EXISTS idx_orders_funding_deadline ON orders (funding_deadline) WHERE status = 'accepted';
UPDATE orders SET delivery_mode = 'scheduled' WHERE scheduled_at IS NOT NULL AND delivery_mode = 'asap';
UPDATE orders SET funded_at = updated_at WHERE funded_at IS NULL AND status IN ('funded', 'delivered', 'settled');
```
