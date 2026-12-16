# API v8 · plazo para juntar el pago, "cuándo" al pagar y contrato vigente

Errores: `{"error": "<code>", "message": "..."}`; los de `details` usan `{"error": {"code","message","details"}, "message"}`.
Todo el tiempo sale de `fleet_logic.now` (las pruebas lo mueven).

## 1. Plazo de pago (`funding_deadline`)

- **El plazo es automático**: el cliente ya no lo elige. `funding_hours` (que antes aceptaban `POST /api/orders`,
  `/direct`, `/bid` y `/negotiate`) se ignora en silencio por compatibilidad; la columna `orders.funding_hours` queda sin uso (NULL).
- Pedido "lo antes posible" (`scheduled_at` NULL): **30 min** para pagar.
- Pedido con cita: **la mitad del tiempo que falta hasta la entrega**, medido desde que corre el plazo (p. ej. corre a las
  10:00 y la cita es a las 20:00 → 5 h, vence 15:00). Mínimo 30 min y nunca después de la cita.
- `funding_deadline = momento en que el pedido pasa a 'accepted' + ese plazo`. Es el instante en que ya se puede pagar
  (todos los hogares y la pipa firmaron). En pedidos directos con pipa que acepta sola, corre desde que el último hogar
  firma. Pedidos que ya estaban `accepted` antes de aplicar v8 no tienen plazo (nunca expiran).
  Antes de aceptarse, `funding_minutes` muestra el plazo que tendría con la hora actual (vista previa); luego es `null`.
- Campos nuevos en el JSON de la orden (`serialize_order`, también en `/api/provider/orders*`):

```json
{"funding_minutes": null, "funding_deadline": "2026-12-12T18:00:00+00:00",
 "seconds_to_deadline": 1800,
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

### POST /api/orders/<id>/funding/extend  (retirado)
Ya no se puede extender el plazo: siempre responde `409 extension_disabled`
("El plazo para pagar ya no se puede extender."). La ruta se conserva solo para clientes viejos.

## 2. Cuándo se entrega: se elige al pedir

### PUT /api/orders/<id>/schedule  (obsoleto)
Ya no se elige al pagar: la entrega (`scheduled_at` / `delivery_mode`) se decide al crear el pedido y la pipa la acepta con él.
Siempre responde `409 schedule_locked` (no organizador → `403 not_organizer`).

## Aceptación de la pipa antes de firmar y pagar
- Pedido nuevo (`offered`) → `provider_response: "pending"`; `POST /accept`, `/pay` y `/codi/*` → `409` (`provider_not_accepted` al firmar).
- La pipa real acepta con `POST /api/provider/orders/<id>/accept`; la pipa demo contesta sola a los 20 s → `provider_response: "accepted"`. Luego el cliente firma (`status: accepted`, arranca el plazo de pago) y paga.
- La pipa rechaza con `POST /api/provider/orders/<id>/reject` → `status: cancelled`, `cancel_reason: provider_rejected`, `provider_response: "rejected"`, `can_search_another: true`.
- `POST /api/orders/<id>/search-another` (organizador): clona la solicitud (ubicación, litros, agua, horario, plazo y precio) como oferta abierta a todas las pipas y devuelve la nueva orden (201). Válido con pedido rechazado o aún sin respuesta.

- Al quedar **pagada completa**: si `delivery_mode = scheduled` y `scheduled_at < ahora + 30 min` pasa a `asap` (`scheduled_at = null`) y la pipa sale.
  `funded_at` guarda el momento del pago completo.
- Compatibilidad: `scheduled_at` en `POST /api/orders`, `/direct` y `/bid` se sigue aceptando (futuro; si no, `400 invalid_scheduled_at`) y deja `delivery_mode = "scheduled"`.
  Sin él, `delivery_mode = "asap"` (default).
- Retraso (`contract_service.is_late`): referencia = `scheduled_at` si es programada; si es `asap`, `funded_at` mientras la pipa no haya salido
  (una vez en camino manda su ETA de viaje, como antes). Retraso = referencia + 60 min.
- Vistas de la pipa: `GET /api/provider/orders[/<id>]` trae `delivery_mode`, `scheduled_at`, `funding_deadline`, `funding_minutes`, `seconds_to_deadline`;
  cada item de `GET /api/provider/requests` trae `delivery_mode`, `scheduled_at`, `funding_deadline` (null mientras no hay oferta aceptada).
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
