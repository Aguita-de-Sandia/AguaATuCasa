# Agua en tu Casa · API v2 (oferta propia, litros por hogar, tarifas, clima, impuestos, reputación)

Contrato compartido entre backend y frontend. Todo en JSON, montos en MXN como `number` con 2 decimales.
Autenticación igual que hoy (JWT de Clerk). Errores con la forma actual `{error:{code,message,details?}}`.

## 0. Decisiones de negocio (fijas)

> **Actualización (15-dic-2026):** pey respondió que, por ahora, la plataforma no cobra comisión (`COMMISSION_RATE = 0`). La comisión de 6 % + IVA descrita abajo es el diseño original, hoy **inactivo** (ver `../MODELO_NEGOCIO.md`).

- **Hogares no pagan comisión.** El precio que ve el cliente es el final, **IVA incluido**.
- **Comisión al pipero: 6 % + IVA** sobre el total sin IVA de cada pedido cobrado (status funded/delivered/settled).
  - Primeros **30 días** desde el alta de la pipa: sin comisión (promo).
  - **Tope mensual de $1,500** de comisión (sin IVA). La pipa que vende mucho paga como una suscripción.
  - Cobro: corte semanal con un QR CoDi a la cuenta de la plataforma. **No se implementa el cobro real**; solo se calcula y se muestra.
- **Impuestos (orientativo, no es asesoría fiscal):**
  - Agua para uso doméstico en pipa: **IVA 0 %** (Art. 2-A LIVA).
  - Traslado, cargo fijo y ajuste al mínimo: **IVA 16 % incluido** en el precio.
    - `iva = servicio * 16 / 116`, donde `servicio = total - agua`.
  - Pipero persona física en RESICO: ISR mensual sobre ingresos sin IVA, según estos tramos:

    | Ingreso mensual sin IVA | Tasa ISR |
    |---|---|
    | Hasta $25,000 | 1.0 % |
    | Hasta $50,000 | 1.1 % |
    | Hasta $83,333.33 | 1.5 % |
    | Hasta $208,333.33 | 2.0 % |
    | Más de $208,333.33 | 2.5 % |

  - La plataforma no cobra por cuenta del pipero (CoDi va directo a su CLABE), así que no retiene. El pipero declara por su cuenta.
- **Clima:**
  - El factor de clima solo se aplica si la pipa tiene `weather_auto = true` (default `true`). Siempre se le muestra al cliente.
  - Ajustes que se suman al factor:

    | Condición | Ajuste |
    |---|---|
    | Temperatura máxima hoy ≥ 30 °C | +8 % ("Ola de calor") |
    | Temperatura máxima hoy ≥ 27 °C (y menos de 30 °C) | +4 % ("Calor") |
    | Lluvia hoy ≥ 10 mm o probabilidad ≥ 70 % | −4 % ("Lluvias: baja la demanda") |
    | Mes de marzo a mayo | +3 % ("Temporada de estiaje") |

  - El total se limita a **−5 % … +10 %**. Si el servicio de clima falla, el factor es 1.0 y `source: "none"`.
  - Fuente: Open-Meteo (sin API key) en `https://api.open-meteo.com/v1/forecast`, con `daily=temperature_2m_max,precipitation_sum,precipitation_probability_max` y `timezone=America/Mexico_City`.
  - Caché en memoria de 30 min por celda de ~0.1° (lat/lng redondeados a 1 decimal). Timeout de 3 s.
- **Reputación y castigo automático:**
  - Una pipa entra en **observación** si se cumple cualquiera de estas condiciones:
    - En los últimos 30 días tiene ≥ 3 calificaciones con promedio < 3.5.
    - Tiene ≥ 2 calificaciones de ≤ 2 estrellas con quejas de calidad o de no llegó. Se detectan por palabras clave: sucia, turbia, olor, mala calidad, no llegó, nunca llegó, incompleta, menos litros.
    - Tiene un reporte **verificado** por soporte de las categorías `calidad_agua` o `no_llego`.
  - Al entrar en observación sube `strikes` en 1, solo si no estaba castigada ya. La duración depende de los strikes:

    | Strikes | Duración | Efecto adicional |
    |---|---|---|
    | 1 | 7 días | — |
    | 2 | 15 días | — |
    | 3 o más | 30 días | La pipa no aparece en cotizaciones ni ofertas mientras dure |

  - Mientras `penalty_until > now()`:
    - El nivel efectivo es `observacion` (va al final de la lista, factor 0.95).
    - El cliente ve la insignia "Observación".
    - El pipero ve un aviso con el motivo y la fecha de fin.
  - Una pipa con `rating_count == 0` es **"Nuevo"**: no se muestran estrellas ni "Sin calificaciones", solo la insignia "Nuevo".
- **Reportes:**
  - Solo puede reportar un hogar miembro del pedido que **pagó** (`payment_status = confirmed`). Hay un reporte por hogar y pedido.
  - Nacen como `pendiente`. **No afectan la reputación hasta que soporte los marca `verificado`** después de la visita o de revisar la evidencia.
  - Correo de soporte: `holahihola5@gmail.com`. El backend devuelve un `mailto` prellenado con el folio.
  - Cómo se valida un reporte:
    - Solo reporta quien pagó (comprobante CoDi).
    - Se cruza con los datos del sistema: rastreo, litros confirmados y evidencia de entrega.
    - Si varios hogares distintos reportan lo mismo, el reporte sube de prioridad.
    - Un técnico visita y mide cloro residual y turbidez con tiras reactivas.
    - La pipa tiene derecho de réplica.

## 1. Cambios en esquema (idempotentes, en `database/schema.sql`)

```sql
ALTER TABLE providers ADD COLUMN IF NOT EXISTS weather_auto   BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS penalty_until  TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS penalty_reason TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS strikes        INTEGER NOT NULL DEFAULT 0;
-- orders.mode ahora: negotiated | direct | bid
CREATE TABLE IF NOT EXISTS bids (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  total NUMERIC(12,2) NOT NULL CHECK (total > 0),
  kind TEXT NOT NULL CHECK (kind IN ('accept','counter')),   -- accept = toma el precio del cliente
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','chosen','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, provider_id)
);
CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  folio TEXT NOT NULL UNIQUE,                 -- "AC-" + 6 caracteres
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  household_id INTEGER NOT NULL REFERENCES households(id),
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  category TEXT NOT NULL CHECK (category IN ('calidad_agua','no_llego','litros_incompletos','cobro_indebido','trato','otro')),
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','verificado','descartado')),
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (order_id, household_id)
);
```

## 2. Objetos compartidos

```ts
Weather = { factor: number /* 0.95..1.10 */, pct: number /* -5..10 */, label: string /* "Ola de calor · +8 %" o "Clima normal" */,
            reasons: string[], temp_max: number|null, rain_mm: number|null, rain_prob: number|null, source: 'open-meteo'|'none' }
Taxes   = { water: number, service: number, iva: number, subtotal: number /* total - iva */, total: number,
            note: string /* "Agua para uso doméstico: IVA 0 % (Art. 2-A LIVA). Traslado y servicio: IVA 16 % incluido." */ }
ProviderBrief = { id, name, driver, plate, rating: number, rating_count: number, tier: 'oro'|'plata'|'bronce'|'nuevo'|'observacion',
                  is_new: boolean /* rating_count == 0 */, penalized: boolean }
```

## 3. Cotizaciones (cambio en `GET /api/fleet/quotes` y en cada pipa de `GET /api/fleet`)

Cada cotización agrega estos campos:

- `is_new: boolean`
- `penalized: boolean`
- `weather: Weather`. Es el clima aplicado; si la pipa tiene `weather_auto = false`, trae `factor: 1` y `label: "Precio fijo"`.
- `taxes: Taxes`
- `breakdown.weather_adj`: el monto que sumó o restó el clima.

El total ya trae el factor de clima aplicado sobre el agua.

La respuesta completa también agrega `weather: Weather` con el clima general del punto.

## 4. Oferta propia del cliente (estilo DiDi)

### `POST /api/orders/bid`

Body:

```json
{ "liters": 2500, "lat": 19.4, "lng": -99.1, "address": "?", "offer_total": 800, "scheduled_at": "ISO?" }
```

Crea una orden con `mode='bid'`, `status='draft'`, `max_budget = offer_total` y el organizador como miembro con esos litros.

- Si `offer_total` es menor al 50 % de la cotización más barata, responde **400** `offer_too_low` con `details: {min_suggested, cheapest}`.
- Si sale bien, responde **201** con el objeto Order (ver §7).

### `GET /api/orders/<id>/bids` (miembros de la orden)

Respuesta:

```ts
{ offer_total, status, suggested: { low: number, median: number },
  bids: [{ id, provider: ProviderBrief, total, kind:'accept'|'counter', distance_km, eta_min, status, created_at }] }
```

**Pipas simuladas (demo):** las pipas sembradas cuyo `clerk_user_id` no empieza con `user_` generan sus pujas de forma perezosa en este GET.

- Condiciones: la pipa está a 25 km o menos, está abierta y tiene capacidad.
- Calendario: la pipa número i, ordenada por distancia, puja cuando pasaron `3 + 4*i` segundos desde que se creó la orden. Hay máximo 4 pujas simuladas.
- Precio:
  - Si `offer_total` es al menos el 92 % de su cotización, la puja es `accept` por `offer_total`.
  - Si no, la puja es `counter` por la cotización × 0.97, redondeada a 10.
- Las pujas se ordenan por `total` y después por `eta`.

### `POST /api/orders/<id>/bids/<bid_id>/choose` (solo el organizador)

- La orden pasa a `offered` con `provider_id` y `total_price = bid.total`. `version` sube y `provider_accepted_version = version`, porque la pipa ya aceptó ese precio.
- Las partes se reparten por litros. La puja elegida queda `chosen` y las demás `rejected`. Se agrega una línea a `negotiation_log`.
- Responde con Order.

### Lado pipero

`GET /api/provider/requests`: cada item agrega estos campos:

- `mode`
- `client_offer` (es el `max_budget` si `mode == 'bid'`)
- `my_bid: {total, kind, status} | null`

`POST /api/provider/requests/<id>/offer {total?}`: el comportamiento depende del modo de la orden.

- Si `mode == 'bid'`, crea o actualiza su puja.
  - Sin `total`, o con `total == client_offer`, la puja es `accept`.
  - Con otro `total`, es `counter`.
  - **No** toma la orden: el cliente elige.
  - Responde `{ok:true, bid:{...}}`.
- Si la orden es de otro modo (`no_offer` legado), sigue igual que hoy.

## 5. Litros por hogar

### `PATCH /api/orders/<id>/members/me`

Body: `{ "liters": 1200 }`. Lo usa un miembro para cambiar **sus** litros.

- Solo se puede si la orden es editable (`draft`, `offered`, `no_offer`) y el miembro todavía no pagó.
- Si el total de litros supera la capacidad de la pipa asignada, responde **409** `capacity_exceeded`.
- Efecto según el modo de la orden:

  | Modo | Qué pasa |
  |---|---|
  | `direct` | Se vuelve a cotizar con la misma pipa (`requote_direct`). |
  | `bid` sin pipa elegida | Se actualiza `liters_total`. `max_budget` se escala en proporción a los litros nuevos y las pujas abiertas se borran. |
  | `bid` con pipa elegida | `total_price` se escala en proporción y sube `version`. La pipa debe volver a aceptar: las simuladas aceptan solas con `auto_accept`. |
  | `negotiated` | Igual que el join actual: `reset_to_draft` y `recalc_liters`. |

- Responde con Order.

`POST /api/orders/join` ya recibe `liters` y no cambia.

## 6. Tarifas que pone el pipero y el agente solo recomienda

### `GET /api/provider/tariff`

Respuesta:

```ts
{ tariff: { price_per_1000, price_per_km, fixed_fee, min_total, capacity_l, zone, weather_auto }, advice: Advice }
```

### `PUT /api/provider/tariff`

Body: los mismos campos editables, `{price_per_1000, price_per_km, fixed_fee, min_total, weather_auto?}`.

- Guarda **exactamente** lo que manda el pipero, sin recortarlo. Solo valida rangos de cordura:

  | Campo | Rango válido |
  |---|---|
  | `price_per_1000` | Mayor a 0 y hasta 5,000 |
  | `price_per_km` | De 0 a 200 |
  | `fixed_fee` | De 0 a 5,000 |
  | `min_total` | De 0 a 50,000 |

- Responde igual que el GET.

### `POST /api/provider/tariff/advice`

Body: un borrador de tarifa. Devuelve un `Advice` sin guardar nada; sirve para dar retroalimentación en vivo.

```ts
Advice = {
  verdict: 'muy_bajo'|'bajo'|'competitivo'|'alto'|'muy_alto',
  diff_pct: number,                       // vs mediana ajustada por nivel
  market: { median_1000: number|null, median_km: number|null, scope: 'zona'|'global'|null, providers: number },
  weather: Weather,
  reputation: { tier, rating_avg, rating_count, penalized: boolean, penalty_until: string|null },
  items: [{ level: 'ok'|'info'|'warn', text: string }],   // recomendaciones del agente, en español
  example: { liters: number, distance_km: 5, total, iva, isr_estimate, commission, commission_iva, net },  // pedido ejemplo con su capacidad (máx 10,000 L)
  summary: string                          // 1-3 frases (Gemini opcional, sin cambiar cifras)
}
```

Así se decide el `verdict`. La mediana se toma de la zona si hay al menos 2 pipas; si no, global. Se divide entre el factor del nivel y se compara:

| `diff_pct` contra la mediana | `verdict` |
|---|---|
| Menor a −25 % | `muy_bajo` |
| De −25 % a menos de −10 % | `bajo` |
| De −10 % a +10 % | `competitivo` |
| Más de +10 % y hasta +25 % | `alto` |
| Más de +25 % | `muy_alto` |

`items` incluye avisos sobre:

- El precio por km.
- Un mínimo por viaje demasiado alto respecto a 2,500 L.
- El clima: "hoy hace calor, tu precio sube X % automáticamente" o la sugerencia de activar `weather_auto`.
- La reputación: está en observación, o es nueva y conviene un precio de entrada.
- Los impuestos: el IVA que va incluido y que debe reservar el ISR.

**Entrevista** (`/api/provider/interview`): sigue capturando los datos por chat, pero al terminar guarda el precio que **pidió** el pipero tal cual. El mensaje final es el `summary` y los `items` del Advice. Ya no recorta al ±15 % del mercado.

### `GET /api/weather?lat=&lng=` (requiere sesión)

Responde `Weather`. Si no llegan `lat` y `lng`, usa el centro de la CDMX (19.4326, -99.1332).

## 7. Order (cambios en `serialize_order`)

Campos nuevos:

- `offer.provider` ahora es un `ProviderBrief` completo, así que incluye `is_new` y `penalized`.
- `offer.taxes: Taxes | null`. Para calcularlo, el agua se estima como `min(total, liters_total/1000 * price_per_1000)`.
- `offer.weather_label: string | null`.
- `bids_open: number`. Es la cantidad de pujas abiertas; solo tiene sentido si `mode == 'bid'`.
- `my_report: { folio, category, status } | null`.
- `can_report: boolean`. Es verdadero si soy miembro, pagué, hay pipa y no he reportado.
- `mode` ahora puede valer `'bid'`.

## 8. Reportes y soporte

### `POST /api/orders/<id>/report`

Body: `{category, description}`. La `description` es opcional y se recorta a 1,000 caracteres.

Responde 201:

```ts
{ report: { id, folio, category, status, created_at },
  support: { email: 'holahihola5@gmail.com', mailto: string } }
```

El `mailto` trae `subject` "Reporte AC-XXXXXX · Pedido #id" y un `body` con la categoría, el pedido, la pipa y la descripción, todo URL-encoded.

| Caso | Respuesta |
|---|---|
| El hogar no es miembro | 403 |
| El hogar no pagó | 409 `payment_required` |
| El hogar ya reportó este pedido | 409 `already_reported` |

### Admin

Solo existen si está definida la variable de entorno `ADMIN_TOKEN`; si no, responden 404. Se autentican con el header `X-Admin-Token`.

- `GET /api/admin/reports?status=pendiente`: lista los reportes con el pedido, la pipa y el hogar.
- `POST /api/admin/reports/<id>/resolve`: recibe `{status:'verificado'|'descartado', note?}`. Si queda verificado, ejecuta la evaluación de reputación. Responde con el reporte.

### `GET /api/provider/reputation`

Respuesta:

```ts
{ tier, rating_avg, rating_count, is_new, penalized, penalty_until, penalty_reason, strikes,
  recent: [{ stars, comment, created_at }],   // últimas 10
  reports: { pendiente: n, verificado: n, descartado: n },
  advice: string[] }
```

La reputación también se evalúa en `POST /api/orders/<id>/rate`, que ya existe.

## 9. Modelo de negocio: `GET /api/provider/earnings?period=week|month` (default `week`)

Respuesta:

```ts
{ period, from, to, orders: number, gross: number /* totales cobrados con IVA */, iva: number, subtotal: number,
  commission_rate: 0.06, commission: number, commission_iva: number, commission_capped: boolean,
  promo_active: boolean, promo_until: string|null,
  isr_rate: number, isr_estimate: number, net_estimate: number /* subtotal - commission - commission_iva - isr */,
  note: "Cálculo orientativo. Confirma con tu contador." }
```
