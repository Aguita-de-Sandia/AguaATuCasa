# API v6 · Alta de pipero (onboarding obligatorio)

Hasta que `providers.onboarding_completed_at` tenga fecha, la pipa **no aparece** a los clientes
(`/api/fleet`, `/api/quotes`, pujas, negociación, catálogo) y los endpoints de acción del pipero
responden `409 onboarding_required`: `GET /api/provider/requests`, `POST .../requests/<id>/offer`,
`POST .../orders/<id>/accept|reject|cancel|refunds/.../done`, `POST .../orders/<id>/deliveries`.
Siguen funcionando `/api/me`, onboarding, tarifa, bank-account, earnings, reputation, settlements, agent/chat.

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/provider/onboarding` | `{completed, current_step, steps[{key,title,done}], answers{persona,pipa,tarifa,cobros,reglas}, catalog}` |
| PUT | `/api/provider/onboarding/<step>` | Valida y guarda un paso (`persona`, `pipa`, `tarifa`, `cobros`, `reglas`). 400 `validation_error` (`fields`), 409 `step_locked` / `bank_required` / `onboarding_done` |
| POST | `/api/provider/onboarding/finish` | Exige los 5 pasos (tarifa confirmada, CLABE registrada, reglas aceptadas). 409 `onboarding_incomplete` con `missing` |
| POST | `/api/provider/onboarding/tariff-recommendation` | `{goal: competitivo\|equilibrado\|margen, current_price?}` -> tarifa recomendada + `advice`. No guarda nada |
| POST | `/api/provider/tariff/simulate` | `{liters, distance_km, price_per_1000?...}` -> cobro, IVA, comisión, ISR y neto |

Cuerpos: `persona` {owner_full_name, phone, work_mode, years_active, company_name?, company_role?, fleet_size?};
`pipa` {name, capacity_l, plate, water_type: potable|no_potable, zones[], work_days[0-6], work_hours{from,to}};
`tarifa` {price_per_1000, price_per_km, fixed_fee, min_total, weather_auto}; `cobros` {} (la CLABE se registra con
`POST /api/provider/bank-account`); `reglas` {accepted: true}.

Respaldo en schema.sql: pipas que nunca tocaron el asistente (`onboarding_step IS NULL`) quedan completas si son
demo (`clerk_user_id` sin prefijo `user_`) o si tienen `interview_done` y cuenta CoDi. El resto pasa por el asistente.
