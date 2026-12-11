# API v7 — tope demo, cobro push CoDi, tipo de agua y perfil del pipero

Errores: `{"error": "<code>", "message": "..."}`; los de validación llevan además `"fields": {campo: mensaje}`.
Los que traen `details` usan `{"error": {"code","message","details"}, "message": "..."}`.

## 1. Tope de cobro demo (`DEMO_CHARGE_CAP`)

Variable de entorno, default `"0.01"` (MXN). Vacía o `"0"` = sin tope. Inválida = `0.01`.
Todo cobro CoDi (QR o push) pide a pey `min(parte real, tope)`. La parte real sigue en `order_members.share`.
`codi_charges.amount` = parte real; `codi_charges.charged_amount` = lo pedido a pey.
Al pagar `charged_amount` se confirma al miembro con `paid_amount = parte real` (la orden se fondea normal).

### GET /api/config/payments (público, sin auth)
```json
{"demo": true, "cap": 0.01, "receiver_label": "Cuenta de Ramón · demo"}
```
Sin tope: `{"demo": false, "cap": null, "receiver_label": null}`.

### Objeto `charge` (QR, push y GET)
```json
{"id": 7, "kind": "qr", "qr_id": "35f8361d2b", "qr_string": "{...}", "phone_last4": null,
 "amount": 475, "charged_amount": 0.01,
 "demo": {"cap": 0.01, "receiver": "Ramón (cuenta demo)"},
 "paid_amount": 0, "concept": "Agua en tu Casa · Pedido #12", "expires_at": "2026-12-11T18:15:00+00:00",
 "status": "pending", "payee": {"name": "Cuenta de pruebas pey (demo)", "kind": "platform_test"}}
```
`demo` es `null` si no hay tope. `kind` = `"qr" | "push"`. En push, `qr_id` y `qr_string` son `null`.
`status`: `pending | paid | expired`. `paid_amount` = suma realmente recibida (con tope, p. ej. 0.01).

## 2. Cobro push (notificación CoDi al celular)

### POST /api/orders/<id>/codi/push  (cliente)
Body: `{"phone": "55 1234-5678"}` (acepta +52, espacios y guiones; deben quedar 10 dígitos).
Mismas precondiciones que el QR (409 `order_not_accepted`, `version_conflict`, `already_paid`, `share_not_set`).
Teléfono inválido: 400 `{"error":"validation_error","fields":{"phone":"El teléfono debe tener 10 dígitos (sin lada internacional)"}}`.
- 201 `{"charge": {...kind:"push", "phone_last4":"5678"...}, "order": {...}}` si se creó.
- 200 mismo cuerpo si ya había un push pendiente y vigente al mismo teléfono (mismos últimos 4).
- Un QR y un push pueden coexistir; pedir uno con el otro pendiente crea el nuevo.
Pey: `POST /codi/pn` (sin reintentos). Expira en 900 s. El teléfono completo no se guarda ni se loguea; solo `phone_last4`.

### GET /api/orders/<id>/codi/charge
```json
{"charge": {...}|null, "order": {...}, "last_push_phone_last4": "5678"|null}
```
Concilia con pey cada >5 s todos los cargos pendientes (QR: `/transaction/codi/qr/:id`; push: `GET /transaction/:id`, `status: PAID`).
`last_push_phone_last4` sirve para sugerir «•••• 5678» (el usuario debe reescribir el número completo).

### Webhooks (`POST /api/webhooks/pey`)
Se maneja también `codi.pn.payment_received` (se relaciona por `transactionId`).

## 3. Tipo de agua

Valores: `potable` = "Agua para consumo humano"; `tratada` = "Agua tratada / no potable (lavado de autos, riego, construcción)".
`no_potable` se acepta como alias al ENTRAR (query, body, onboarding) y se guarda como `tratada`.
Pipas con `water_type` NULL se muestran y filtran como `potable` (no aparecen en `tratada`).

- `GET /api/fleet?water_type=potable|tratada` — cada `trucks[]` incluye `water_type`.
- `GET /api/quotes?...&water_type=...` (y `/api/fleet/quotes`) — cada `quotes[]` y `too_small[]` incluye `water_type`; la respuesta añade `"water_type": <filtro|null>`.
- `POST /api/orders`, `POST /api/orders/direct`, `POST /api/orders/bid` aceptan `"water_type"` opcional (inválido → 400 `invalid_water_type`). Se guarda en la orden.
- `serialize_order` (todas las respuestas de orden) incluye `"water_type": "potable"|"tratada"|null`; `offer.provider` (ProviderBrief) incluye `water_type`.
- Directo, oferta de pipa a una solicitud, elegir puja y pujar con la pipa equivocada: 409
  `{"error":{"code":"water_type_mismatch","message":"...","details":{"order_water_type":"tratada","provider_water_type":"potable"}},"message":"..."}`.
  La negociación automática, las pipas demo que pujan y `GET /api/provider/requests` ya filtran por tipo de agua.
- `GET /api/provider/onboarding` → `catalog.water_types = ["potable","tratada"]`, `catalog.water_labels`.

## 4. Perfil del pipero (pantalla Cuenta)

Requiere lado pipero con alta completa (403 si no es pipero; 409 `onboarding_required` si falta el alta).

### GET /api/provider/profile
```json
{"owner_full_name": "Beto Ramírez", "phone": "5512345678"|null, "work_mode": "independiente|empresa|cooperativa"|null,
 "company_name": null, "company_role": null, "fleet_size": null, "years_active": 8,
 "name": "Pipas Don Beto", "capacity_l": 10000, "plate": "AGF-102",
 "water_type": "potable"|"tratada"|null, "water_label": "Agua para consumo humano",
 "zones": ["Iztapalapa"], "work_days": [0,1,2,3,4,5], "work_hours": {"from":"07:00","to":"19:00"},
 "tariff": {"price_per_1000":200,"price_per_km":12,"fixed_fee":100,"min_total":950,"capacity_l":10000,
            "zone":"Iztapalapa","weather_auto":true,"confirmed_at":"...|null"},
 "bank": {"clabe_last4":"5713"|null, "codi_status":"ACTIVE"|null, "registered": true},
 "reputation": {"rating":4.9,"rating_count":132,"tier":"oro","is_new":false,"penalized":false,"strikes":0},
 "settlements": {"pending_count":0,"pending_total":0,"overdue_count":0,"overdue_total":0,"suspended":false,"next_due_at":null},
 "onboarding_completed_at": "...", "interview_done": true, "tariff_confirmed_at": "...|null", "rules_accepted_at": "...|null",
 "catalog": {"zones":{"cdmx":[...],"edomex":[...]}, "work_modes":[...], "company_roles":[...],
             "water_types":["potable","tratada"], "water_labels":{...}}}
```
`work_days` = 0 (lunes) a 6 (domingo). `tier`: nuevo | plata | oro | observacion.

### PATCH /api/provider/profile
Cuerpo parcial; solo se cambia lo enviado: `phone`, `work_mode`, `company_name`, `company_role`, `fleet_size`,
`name` (nombre comercial), `capacity_l`, `plate`, `water_type`, `zones`, `work_days`, `work_hours`
(mismos formatos y validaciones que el onboarding). Al enviar `work_mode` se revalidan los campos de empresa
(`independiente` los borra). Responde 200 con el mismo JSON del GET.
Errores: 400 `{"error":"validation_error","message":"Revisa los datos marcados","fields":{"phone":"...","capacity_l":"..."}}`
(junta todos los campos con error; no se guarda nada). Cuerpo sin campos editables: 400 con `fields.body`.

## SQL de producción
Ver el bloque «API v7» al final de `database/schema.sql` (idempotente; se aplica con `INIT_DB_ON_START=1` o `psql -f`).
