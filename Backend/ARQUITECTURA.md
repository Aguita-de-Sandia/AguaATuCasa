# Arquitectura del backend · Agua en tu Casa

API Flask en capas. Cada capa solo conoce a la de abajo:

```
api/  ->  services/  ->  repositories/  ->  (Postgres)
              |
              +------->  clients/  ->  (pey, Gemini)
core/  (config, db, errores, auth) lo usan todas
```

| Capa | Qué hace | Qué NO hace |
|---|---|---|
| `app.py` | `create_app`, `load_dotenv`, CORS, blueprints, manejadores de error. Expone `app` (`gunicorn app:app`, `flask --app app run`). | Lógica de negocio. |
| `core/` | `config.py` (lee variables de entorno), `db.py` (`get_conn`), `errors.py` (`ApiError`), `auth.py` (`require_user`, `require_provider`), `utils.py` (dinero, reparto). | Reglas de negocio. |
| `api/` | Un blueprint por tema: parsea la petición, llama al servicio y devuelve JSON. | SQL nuevo ni llamadas a APIs externas. |
| `services/` | Reglas de negocio (órdenes, flota, entregas, entrevista, CoDi, cuenta bancaria). | Conocer Flask (`request`). |
| `repositories/` | SQL con psycopg por agregado (`orders_repo`, `codi_repo`). | Reglas de negocio. |
| `clients/` | APIs externas: `pey_client.py` (requests, Bearer `PEY_API_KEY`, timeout 30 s, errores tipificados `PeyError`, sin reintentos en POST) y `gemini_client.py`. | Tocar la base de datos. |

## Pagos CoDi (capas completas)

```
api/codi.py            POST/GET /api/orders/<id>/codi/charge
api/webhooks.py        POST /api/webhooks/pey   (firma Standard Webhooks, cuerpo crudo)
api/bank_account.py    POST/GET /api/provider/bank-account
        |
services/codi_service.py          crear/reusar QR, conciliar, apply_payment (idempotente), webhook
services/bank_account_service.py  validación local (CLABE) y registro/estado
        |
repositories/codi_repo.py         codi_charges, codi_payments, webhook_events, cuenta del proveedor
        |
clients/pey_client.py             POST /codi/qr, GET /transaction/codi/qr/:id, /bank-account
```

Reglas clave:
- El monto del cobro sale de `order_members.share`, nunca del cliente.
- Un pago solo se confirma con un webhook verificado o con una transacción `PAID` consultada a pey.
- `codi_payments.transaction_id` es UNIQUE: webhook y conciliación son idempotentes.
- El webhook corre en una sola transacción; si falla responde 500 y pey reintenta.
- Sin cuenta concentradora: cada proveedor registra su CLABE (solo se guardan los últimos 4 dígitos).
  El QR lleva su `bankAccountId` cuando `codi_status = 'ACTIVE'`; si no, se omite y cobra a la
  cuenta por defecto de la API key (cuenta de pruebas de pey), y la API lo expone en `charge.payee`.
- El pago simulado (`POST /api/orders/<id>/pay`) solo existe con `ALLOW_SIMULATED_PAYMENTS=1`.

## API v2 (contrato: `API_V2.md`)

| Tema | API | Servicio | Notas |
|---|---|---|---|
| Clima | `api/weather.py` | `weather_service.py` | `clients/weather_client.py` (Open-Meteo, 3 s, nunca lanza). Caché 30 min por celda de 0.1°; reloj (`fleet_logic.now`) y `fetcher` reemplazables en pruebas. |
| Geocodificación inversa | `api/geocode.py` (`GET /api/geocode/reverse?lat=&lng=`) | `geocode_service.py` | `clients/geocode_client.py` (Nominatim, 4 s, User-Agent genérico, 1 petición/s global). Caché 24 h por coords a 4 decimales. |
| Impuestos y comisión | `api/earnings.py` | `tax_service.py` | IVA 0 % al agua, ISR RESICO por tramo, sin comisión de la plataforma por ahora (respuesta de pey, 15-dic-2026); la liquidación semanal solo lleva amonestaciones. |
| Oferta propia (bids) | `api/bids.py`, `api/requests.py` | `bid_service.py` | Pujas de las pipas; las sembradas pujan de forma perezosa y determinista en `GET /api/orders/<id>/bids`. |
| Litros por hogar | `PATCH /api/orders/<id>/members/me` en `api/orders.py` | `order_service.reset_to_draft` | En modo `bid` delega en `bid_service.liters_changed`. |
| Tarifas | `api/tariff.py`, `api/interview.py` | `tariff_service.py` | El pipero fija sus precios (sin recorte); el agente solo aconseja. Gemini solo redacta el resumen y nunca cambia cifras. |
| Reputación y castigos | `api/reports.py` | `reputation_service.py` | `evaluate()` tras `/rate` y tras verificar un reporte: strikes y castigo de 7/15/30 días; con 3 strikes la pipa sale de cotizaciones y ofertas. |
| Reportes y soporte | `api/reports.py`, `api/admin.py` | `report_service.py` | Solo reporta quien pagó. Pendiente no afecta la reputación. `/api/admin/*` existe solo con `ADMIN_TOKEN` (header `X-Admin-Token`; sin la variable, 404). |

Los errores con `details` (p. ej. `offer_too_low`) usan la forma `{error:{code,message,details}}`; el resto
conserva la forma plana `{error, message}`.

## Módulos heredados

`api/orders.py`, `api/fleet.py`, `api/delivery.py`, `api/requests.py`, `api/interview.py` y
`services/fleet_service.py`, `services/agent_service.py` se movieron casi tal cual: parte del SQL
sigue en línea en los handlers y servicios. `services/order_view.py` (`serialize_order`) es el contrato
de la orden que usan todos los endpoints.

## Pruebas

`pytest` (usa Postgres embebido `pgserver` o `TEST_DATABASE_URL`). El cliente de pey se simula
siempre y `tests/conftest.py` bloquea cualquier llamada HTTP real.
