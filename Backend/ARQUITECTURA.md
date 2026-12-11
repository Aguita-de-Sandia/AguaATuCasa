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

## Módulos heredados

`api/orders.py`, `api/fleet.py`, `api/delivery.py`, `api/requests.py`, `api/interview.py` y
`services/fleet_service.py`, `services/agent_service.py` se movieron casi tal cual: parte del SQL
sigue en línea en los handlers y servicios. `services/order_view.py` (`serialize_order`) es el contrato
de la orden que usan todos los endpoints.

## Pruebas

`pytest` (usa Postgres embebido `pgserver` o `TEST_DATABASE_URL`). El cliente de pey se simula
siempre y `tests/conftest.py` bloquea cualquier llamada HTTP real.
