# Agua en tu Casa · API v3 (roles separados, contrato y amonestaciones, chat del pipero)

Se suma a `API_V2.md`, que sigue vigente. Este documento es el contrato compartido entre backend y frontend. Los errores siguen el formato actual: errores planos `{error: code, message}` y, cuando hay `details`, la forma anidada.

## 1. Roles separados (una cuenta = un rol, para siempre)

- **Elección del rol:** el rol se elige **una sola vez** en el onboarding.
  - `cliente`: en la base de datos se guarda `households.role = 'solicitante'`. Si una cuenta ya tenía `vecino`, también cuenta como cliente.
  - `proveedor`: el pipero.
- **Nueva columna:**
  ```sql
  ALTER TABLE households ADD COLUMN IF NOT EXISTS role_locked_at TIMESTAMPTZ;
  ```
  Si es `NULL`, la cuenta todavía no eligió rol y el frontend la manda al onboarding.
- **`POST /api/me/role`** (mismo body de hoy):
  - Si `role_locked_at` es `NULL`: guarda el rol y fija `role_locked_at = now()`.
  - Si ya está fijado y piden el **mismo lado**: se permite, para actualizar datos como el nombre o la dirección.
  - Si ya está fijado y piden **el otro lado**: responde **409 `role_locked`** con el mensaje: "Esta cuenta ya está registrada como {cliente|pipero}. Para usar Agua en tu Casa como {pipero|cliente} crea otra cuenta con otro correo."
- **`GET /api/me`** agrega estos campos:
  - `role_locked: bool`
  - `side: 'cliente' | 'proveedor' | null`. Es `null` mientras no haya rol fijado.
  - `penalties: { pending_count, pending_total, blocked_until: string | null, overdue_count, overdue_total, suspended, next_due_at }` (para la pipa, basado en liquidaciones: ver API_V5.md)
- **Cumplimiento en el backend:**
  - Nuevo decorador `require_client`: la cuenta debe tener rol fijado del lado cliente. Si no, responde 403 `role_mismatch`, "Esta cuenta es de pipero; los pedidos se hacen desde una cuenta de cliente."
  - Endpoints que lo usan: crear pedido (`POST /api/orders`, `/api/orders/direct`, `/api/orders/bid`), unirse (`/api/orders/join`), `/api/quotes`, `/api/fleet/quotes`, negociar, aceptar, pagar o cobrar CoDi como miembro, calificar y reportar.
  - Endpoints que siguen abiertos a cualquier sesión: leer una orden donde se participa, `/api/fleet` y `/api/weather`.
  - `require_provider` además exige `households.role = 'proveedor'`.

## 2. Contrato del pedido (precio fijo una vez acordado)

- **Cuándo nace:** cuando todos los hogares y la pipa aceptaron la **misma versión** (status `accepted`).
  - Se guarda una foto inmutable en `orders.contract JSONB` y se registra `orders.contract_signed_at TIMESTAMPTZ`.
  - Contenido de la foto:
    - `folio`: "CT-" + id
    - `version`, `total`, `liters_total`, `scheduled_at` / `time_window`, `address`
    - `provider`: `{id, name, driver, plate}`
    - `members`: `[{household_id, name, liters, share}]`
    - `cancel_policy` (ver abajo)
    - `signed_at`
- **Aceptación explícita:** para aceptar se debe aceptar el contrato.
  - `POST /api/orders/<id>/accept` y `POST /api/provider/orders/<id>/accept` reciben ahora `{version, accept_contract: true}`.
  - Sin `accept_contract: true` responden **400 `contract_not_accepted`**.
  - Las pipas demo aceptan solas, igual que hoy.
- **Precio bloqueado:** desde que hay contrato y hasta el final, ya no se puede cambiar el precio, los litros, la pipa ni el reparto. Esto aplica a PATCH de la orden, PATCH `members/me`, join, leave, negociar, ofertas y elegir puja. Todos responden **409 `contract_locked`**, "Ya hay un contrato firmado: el precio y los litros no se pueden cambiar."
- **`GET /api/orders/<id>/contract`** (miembros o la pipa de la orden):
  ```ts
  { contract: Contract | null, signed: boolean, phase: 'sin_contrato'|'firmado'|'en_camino'|'entregado'|'cancelado',
    terms: string[],                      // cláusulas en español, ver §2.1
    cancel_quote: { client: CancelQuote, provider: CancelQuote } }   // lo que costaría cancelar AHORA
  CancelQuote = { allowed: boolean, penalty: number, refund: number, explanation: string }
  ```

### 2.1 Política de cancelación (`cancel_policy`; los montos se calculan sobre `total`)

No hay cuenta concentradora: el cliente paga directo a la pipa por CoDi y la pipa solo sale con el pedido **pagado completo** (`funded`). Por eso el dinero solo se "cobra" si ya se movió, y una amonestación nunca queda como deuda sin cobrar.

| Momento | Cancela el cliente (organizador) | Cancela la pipa |
|---|---|---|
| Sin contrato (draft, offered o no_offer) | Gratis | Gratis: rechaza o no acepta |
| **A. Antes de pagar.** Firmado, pedido **sin pago completo** (`accepted`; el viaje aún no está confirmado) | **Sin costo y sin sanción para nadie.** $0, **no** cuenta para el bloqueo. Quien ya pagó recibe el 100 %, que reembolsa la pipa. | **$0**, **sin strike** y reembolso del 100 % de lo ya pagado. |
| **B.** Pagado completo, la pipa aún no sale (`dispatched_at` null) | Amonestación del **10 %**, mínimo **$50**, nunca más de lo pagado. Se **descuenta del reembolso** y la pipa se la queda. | Reembolsa el **100 %**, **strike** y amonestación del **20 %**, mínimo **$150**, a su liquidación semanal. |
| **B.** Pagado completo, pipa en camino | Cargo de traslado (`fixed_fee` más distancia), mínimo 25 % del total, nunca más de lo pagado. Se descuenta del reembolso y la pipa se lo queda. | Reembolsa el 100 %, strike y amonestación del **30 %**, mínimo **$250**, a su liquidación semanal. |
| Entregado o liquidado | No se puede cancelar. Para quejas se usa un reporte. | No se puede cancelar. |
| Retraso: la pipa no llegó 60 min después de la hora pactada o de su ETA | **Gratis** (100 % de reembolso), no cuenta para el bloqueo. La amonestación se carga a la **pipa** (30 %, mín. $250). | — |

Reglas de cobro:

- Nunca se cobra una amonestación por pey/CoDi desde la plataforma; no se hacen llamadas reales.
  - **Cliente, pedido pagado:** el monto se descuenta del reembolso y se reparte entre los hogares **en proporción a lo que pagó cada uno**. La pipa se queda con ese monto por su tiempo y traslado. `penalty_status = 'aplicada'` desde el primer momento ("cobrada al descontarla del reembolso").
  - **Cliente, pedido sin pago completo:** `penalty = 0`, `penalty_status = 'condonada'`, `after_payment = false`. **No** cuenta para el bloqueo: solo cuentan las cancelaciones con el pedido ya pagado (`after_payment = true` y `phase` `firmado` o `en_camino`; las de retraso, las sin pago y las sin contrato no cuentan).
  - **Pipa, pedido pagado:** reembolsa el 100 % y la amonestación (`penalty_status = 'pendiente'`) se suma a su **liquidación semanal** con la plataforma (ver API_V5.md): al cerrar la semana queda ligada a su `settlements` y se paga con ella. Aparece en `/api/provider/earnings` como `penalties` (línea "Amonestaciones") mientras la semana está en curso y se resta del neto. El dinero se queda en la plataforma y financia el soporte y la verificación de reportes.
  - **Pipa, sin pago completo o sin contrato:** `penalty = 0` y **sin strike**. Solo con el pedido pagado suma strike (`reputation_service.add_strike`).
- Liquidación de la pipa vencida sin pagar: suspende a la pipa por adeudo (cotizaciones, solicitudes, ofertas y aceptaciones nuevas). Ver API_V5.md.
- Bloqueo del cliente: con 2 cancelaciones con el pedido ya pagado en 30 días, el cliente no puede crear pedidos por **7 días**. `POST` de pedidos responde **403 `client_blocked`** con `details: {blocked_until}`.
- **Reembolsos:**
  - Como no hay cuenta concentradora, el reembolso lo hace la pipa.
  - Se registra cada obligación de reembolso: los miembros con pago confirmado quedan con `refund_due` (monto, ya sin la amonestación) y `refund_status` en `'pendiente'` o `'hecho'`.
  - La pipa marca cada reembolso como hecho con `POST /api/provider/orders/<id>/refunds/<member_id>/done`.
- `GET /api/orders/<id>/contract` agrega `policy` (la política firmada, o la que se firmaría si aún no hay contrato) y cada `CancelQuote` suma: `phase`, `funded`, `paid_total`, `kept_by` (`'provider' | 'platform' | null`), `collected_via` (`'refund_deduction' | 'weekly_settlement' | 'none'`), `counts_toward_block`, `cancel_count` (contando esta), `block_limit`, `strike`, `late`.
- `Cancellation` suma `penalty_status`, `collected_via` y `counts_toward_block`.

### 2.2 Endpoints de cancelación

- `POST /api/orders/<id>/cancel` (solo el organizador): `{reason?}`.
  - Aplica la política del cliente.
  - Responde `{order: Order, cancellation: Cancellation}`. El cliente actual de frontend acepta también un Order solo; mantener `order` en la raíz no es necesario.
  - Sin contrato se comporta igual que hoy.
- `POST /api/provider/orders/<id>/cancel` (la pipa de la orden): `{reason}`. El `reason` es obligatorio y tiene mínimo 5 caracteres.
- Tipo de respuesta:
  ```ts
  Cancellation = { id, by: 'client'|'provider', phase, penalty, refund_total, reason, penalty_status,
                   collected_via, counts_toward_block, created_at }
  ```

### 2.3 Esquema

```sql
ALTER TABLE orders ADD COLUMN IF NOT EXISTS contract JSONB;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS contract_signed_at TIMESTAMPTZ;
ALTER TABLE order_members ADD COLUMN IF NOT EXISTS refund_due NUMERIC(12,2);
ALTER TABLE order_members ADD COLUMN IF NOT EXISTS refund_status TEXT CHECK (refund_status IN ('pendiente','hecho'));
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
```

### 2.4 Cambios en `serialize_order`

Campos nuevos:

- `contract_signed: bool`
- `contract_folio: string | null`
- `cancellation: Cancellation | null`
- En cada miembro: `refund_due` y `refund_status`.

## 3. Chat del pipero con el agente

### `POST /api/provider/agent/chat` (`require_provider`)

Body:

```json
{ "message": "string (máx 600)", "history": [{"role": "user|agent", "text": "..."}] }
```

`history` es opcional y se usan solo los últimos 10 mensajes.

Respuesta:

```ts
{ reply: string, suggestions: string[] }
```

`suggestions` son de 2 a 4 preguntas rápidas.

- **Contexto que recibe el agente**, armado en el servidor:
  - Tarifa actual y su Advice (`tariff_service`).
  - Clima de su zona.
  - Reputación.
  - Ganancias de la semana.
  - Solicitudes abiertas cercanas.
  - Pedidos activos y contratos firmados.
  - Amonestaciones pendientes.
- **Con `GEMINI_API_KEY`:** Gemini responde en español, breve (≤ 120 palabras), solo con cifras del contexto y sin inventar datos.
- **Sin Gemini, o si falla:** responden reglas por intención, con las cifras reales. Las intenciones son:
  - precio o tarifa
  - clima
  - IVA, ISR o impuestos
  - comisión o ganancias
  - reputación o calificación
  - solicitudes o pedidos
  - cancelación, contrato o amonestación
  - saludo o ayuda
- El chat **no cambia** la tarifa ni nada en la base de datos: solo aconseja.

## 4. Reinicio de usuarios (solo script, no endpoint)

`Backend/scripts/reset_users.py`:

- Borra los datos de la app de las cuentas reales, es decir, las que tienen `clerk_user_id LIKE 'user_%'`:
  - sus pedidos y lo que cuelga de ellos
  - sus membresías
  - sus calificaciones, reportes y cancelaciones
  - las pipas ligadas a esas cuentas y sus pujas
  - sus households
- **Conserva** las pipas demo sembradas.
- Por defecto hace un **dry-run**: imprime conteos y no borra nada. Solo borra con `--yes`.
- Lee `DATABASE_URL` del entorno o de `Backend/.env`.
