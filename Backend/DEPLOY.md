# Agua en tu Casa · Backend: ejecución y despliegue

Todos los comandos se corren desde la carpeta `Backend/`.

## a) Local con Docker

```bash
docker compose up --build
curl http://localhost:8000/health        # {"db":true,"ok":true}
```

Levanta Postgres 16 (en `127.0.0.1:5434`) con `schema.sql`, `seed.sql`, `seed_states.sql` y `seed_demo.sql` ya cargados, y la API en `:8000` con `ALLOW_DEV_AUTH=1`. Para variables extra (Gemini, pey) crea un `.env` desde `.env.example`; es opcional.

Ejemplos (el header `X-User-Id` simula al usuario):

```bash
curl http://localhost:8000/api/me        -H "X-User-Id: demo_lupita"   # solicitante
curl http://localhost:8000/api/me        -H "X-User-Id: demo_ariana"   # vecino
curl http://localhost:8000/api/me        -H "X-User-Id: demo_beto"     # proveedor (Pipas Don Beto)
curl http://localhost:8000/api/providers
```

Empezar de cero (borra los datos): `docker compose down -v`.

## b) Local sin Docker

Necesitas un Postgres propio (o el de Neon) y su URL.

```bash
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env                      # pon DATABASE_URL y ALLOW_DEV_AUTH=1
python scripts/init_db.py --demo
flask --app app run --port 8000
```

Pruebas: `pytest`.

## c) Neon Free (base de datos)

1. En https://neon.tech crea un proyecto (plan Free).
2. En **Connect** activa **Connection pooling** y copia la connection string: el host debe llevar `-pooler` y terminar en `?sslmode=require`. Esa es la `DATABASE_URL` para la app.
3. Crea el esquema (elige una opción):
   - `psql`: 
     ```bash
     export DATABASE_URL='postgresql://...-pooler.../neondb?sslmode=require'
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema.sql
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed.sql
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed_states.sql
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed_demo.sql
     ```
   - **SQL Editor** de Neon: pega y ejecuta, en ese orden, `schema.sql`, `seed.sql`, `seed_states.sql` y `seed_demo.sql`.
   - Sin psql: `DATABASE_URL='...' python scripts/init_db.py --demo`.
4. Opcional: en Render con `INIT_DB_ON_START=1` y `SEED_DEMO=1` esto se hace solo al arrancar (los archivos son idempotentes), así que el paso 3 no es obligatorio.

Neon Free suspende el cómputo tras unos minutos sin uso; la primera consulta tarda un poco más.

## d) Render Free (solo la API)

La API corre en Render como un **Web Service creado a mano** (no hay `render.yaml`). El
frontend **no** va en Render: se despliega en AWS Amplify (ver `amplify.yml` en la raíz y
`Frontend/amplify.jsonc`).

1. Render > **New > Web Service** > conecta el repo de Agua en tu Casa > rama `main`.
2. Configuración del servicio:
   - **Name**: `agua-en-tu-casa-api` (la URL queda `https://agua-en-tu-casa-api.onrender.com`).
   - **Language / Runtime**: Docker. **Root Directory**: `Backend`. Usa el `Dockerfile` de esa
     carpeta, que arranca con `gunicorn -c gunicorn.conf.py app:app` (el `PORT` lo define Render).
   - **Instance type**: Free. **Health Check Path**: `/health`.
3. En **Environment** captura las variables de la sección g). Como mínimo:
   - `DATABASE_URL`: la cadena de Neon (sección c).
   - `GEMINI_API_KEY`, `PEY_API_KEY` y `PEY_WEBHOOK_SECRET` (secretos).
   - `FRONTEND_URL`: la URL del front en Amplify (sin `/` final; varias con comas).
   - `INIT_DB_ON_START=1` y `SEED_DEMO=1`; las variables de Clerk de la sección e).
4. **Create Web Service**. La API tarda unos minutos (Docker); al arrancar aplica el esquema y
   los datos de demo en Neon (si ya estaban, no los duplica).
5. En Amplify define `VITE_API_URL` con la URL de la API y vuelve a desplegar el front, porque
   `VITE_*` se fija al compilar.
6. Clerk > **Domains / Allowed origins**: agrega la URL del front si Clerk la rechaza.
7. Prueba: `https://<api>/health` -> `{"ok": true, "db": true}` y abre el front.

Notas del plan Free:
- La API se duerme a los 15 min sin tráfico. Abre `/health` un minuto antes de la demo.
- El workflow `.github/workflows/keep-warm.yml` hace un ping periódico a `/api/health` para evitar el arranque en frío durante la evaluación.

## e) Clerk

**Valores de Agua en tu Casa** (app `app_3NFnBQekd0LmJTzQFyc1dPjPUd6`, instancia de desarrollo;
nada de esto es secreto; se captura en el panel de Render y de Amplify):

| Servicio | Variable | Valor |
|---|---|---|
| API | `CLERK_JWKS_URL` | `https://amused-shark-5817.clerk.accounts.dev/.well-known/jwks.json` |
| API | `CLERK_ISSUER` | `https://amused-shark-5817.clerk.accounts.dev` |
| API | `ALLOW_DEV_AUTH` | `0` (solo tokens de Clerk) |
| API | `DEMO_CLAIM_PROVIDERS` | `0` (cada pipero crea su pipa con la entrevista del agente) |
| Front | `VITE_CLERK_PUBLISHABLE_KEY` | `pk_test_YW11c2VkLXNoYXJrLTU4MTcuY2xlcmsuYWNjb3VudHMuZGV2JA` |

La `CLERK_SECRET_KEY` (`sk_test_…`) **no se usa**: el backend valida los tokens con el
JWKS público. No la pongas en el front ni en el repo.

Cómo se comporta con Clerk:
- Sin sesión, cualquier ruta (incluido un link de invitación `/unirse/CODIGO`) manda al
  login y, al entrar, regresa a esa ruta. Quien llega por invitación ve "Vecino" preseleccionado.
- Una cuenta con rol **Proveedor** crea su propia pipa y el agente la entrevista para fijar
  su tarifa. Sus pedidos los acepta y entrega a mano.
- Las 12 pipas sembradas son simuladas: aceptan solas, viajan en el mapa y al llegar
  registran la entrega con evidencia; el hogar solo confirma y califica.

## f) Pagos CoDi con pey

El cobro real es un **QR CoDi** creado por la API de pey (`POST /codi/qr`). El backend calcula
el monto de cada miembro, crea el QR, y marca el pago **solo** con un webhook firmado de pey (o
consultando las transacciones del QR). Ver `ARQUITECTURA.md` y la documentación de pey en https://docs.pey.mx.

**Advertencia: pey no tiene sandbox.** Toda llamada va a producción y mueve dinero real.
Las pruebas automáticas (`pytest`) simulan el cliente de pey y bloquean cualquier llamada HTTP real.

1. En https://portal.pey.mx > **Finanzas** crea una cuenta de pago `codi`; en **Desarrollador**
   crea la API key y vincúlala a esa cuenta.
2. En la API key (engrane) crea el webhook con la URL
   `https://<backend>/api/webhooks/pey` y guarda el secreto (`whsec_...`). Una API key = un webhook:
   el mismo endpoint recibe `codi.qr.payment_received` y `bank.account.updated`.
3. Captura en el backend (variables de entorno, nunca en el repo ni en el front):
   `PEY_API_KEY` y `PEY_WEBHOOK_SECRET`.
4. **Cuenta de pruebas:** si la API key solo tiene la cuenta de pruebas de pey, los pagos **no se devuelven**. Úsala solo con montos
   mínimos (p. ej. `0.01` MXN) y no vendas de verdad hasta usar la cuenta propia del negocio.
5. **Sin cuenta concentradora:** cada proveedor registra su propia CLABE desde la app
   (`POST /api/provider/bank-account`). Registrar ante Banxico tarda hasta 5 días hábiles; cuando pey
   avisa `bank.account.updated` (o al consultar `GET /api/provider/bank-account`) el estado pasa a
   `ACTIVE` y los QR de sus pedidos se crean con su `bankAccountId`. Mientras no esté `ACTIVE`
   el QR se crea sin `bankAccountId` (cuenta de pruebas de la API key) y la app lo indica al pagador
   (`charge.payee.kind = "platform_test"`).
6. El pago simulado (`POST /api/orders/<id>/pay`) queda **apagado**; solo se activa con
   `ALLOW_SIMULATED_PAYMENTS=1` (demo/pruebas).

Prueba local del webhook: expón el backend con un túnel HTTPS y apunta el webhook de pey a esa URL;
el historial de entregas está en "Webhook Logs" de la API key.

## g) Variables de entorno

| Variable | Obligatoria | Valor / descripción |
|---|---|---|
| `DATABASE_URL` | Sí | Postgres. En Neon: URL pooled (`-pooler`) con `?sslmode=require`. |
| `INIT_DB_ON_START` | No | `1` aplica `schema.sql` + `seed.sql` + `seed_states.sql` (pipas demo de otras ciudades) al arrancar (Render Free). |
| `SEED_DEMO` | No | `1` (con `INIT_DB_ON_START=1`) carga `seed_demo.sql`. |
| `CLERK_JWKS_URL` | Con Clerk | `https://<dominio-clerk>/.well-known/jwks.json` |
| `CLERK_ISSUER` | Recomendada | `https://<dominio-clerk>`; si se omite no se valida el emisor. |
| `ALLOW_DEV_AUTH` | No | `1` acepta `X-User-Id` (solo demo). Apagar al activar Clerk. |
| `FRONTEND_URL` | Sí en prod | Orígenes CORS separados por comas. Default `http://localhost:5173`. |
| `GEMINI_API_KEY` | Para la IA | Llave de Google AI Studio. |
| `GEMINI_MODEL` | No | Modelo de Gemini a usar. |
| `PEY_API_KEY` | Sí (cobros) | API key de pey (Bearer). Solo en el backend. |
| `PEY_WEBHOOK_SECRET` | Sí (cobros) | Secreto `whsec_...` del webhook; sin él `/api/webhooks/pey` responde 503. |
| `ALLOW_SIMULATED_PAYMENTS` | No | `1` habilita `POST /api/orders/<id>/pay` (pago simulado, demo). Default `0`. |
| `DEMO_CHARGE_CAP` | No | Tope en MXN de cada cobro CoDi de la demo. Si no se define, `0.01`; vacío o `0` = sin tope. |
| `ADMIN_TOKEN` | No | Token del header `X-Admin-Token` para `/api/admin/*`; vacío = esos endpoints responden 404. |
| `PLATFORM_CLABE` | No | CLABE de la plataforma para la liquidación semanal (amonestaciones); vacía = la app pide los datos a soporte. |
| `PORT` | No | Lo define Render; en local 8000. |
