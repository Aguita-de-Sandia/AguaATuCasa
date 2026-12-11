<div align="center">

<img src="Frontend/public/brand/aguaflow-gota-color-claro.svg" alt="Agua en tu Casa" width="88" />

# Agua en tu Casa

**Pide una pipa de agua como pides un auto, coopera con tus vecinos y paga tu parte con CoDi en segundos.**

React 19 · Flask · PostgreSQL · Clerk · **API CoDi de pey** · AWS Amplify

</div>

---

## El problema

En muchas colonias de México el agua no llega por la llave: llega en pipa. Pedirla es un proceso a ciegas:

- **No sabes quién viene ni cuándo.** Se llama por teléfono a un número conocido y se espera.
- **Una pipa completa es cara para una sola casa**, y repartirla entre vecinos significa juntar efectivo, perseguir a cada quien y confiar en que alguien guarde el dinero.
- **El efectivo es riesgoso** para el piparo y para las familias, y no deja ningún registro.
- **El precio se negocia a gritos**, sin referencia y sin comparar.

El resultado: hogares que pagan de más, piperos que pierden viajes y vecinos que no se organizan aunque quieran.

## La solución

**Agua en tu Casa** junta en una sola app lo que hoy pasa en cinco llamadas y un grupo de WhatsApp:

1. **Ves las pipas en el mapa**, con nivel por calificación, precio y tiempo estimado de llegada.
2. **Armas un pedido de grupo** e invitas a tus vecinos por WhatsApp con un enlace.
3. **Un agente de IA negocia por ti** con la pipa y reparte el total de forma justa entre los hogares.
4. **Cada hogar paga solo su parte con CoDi**: escanea el QR desde la app de su banco y listo.
5. **La pipa sale en cuanto el grupo junta el 100 %**, y la sigues en vivo hasta tu puerta.
6. **Calificas el servicio** y la pipa sube o baja de nivel.

> Nadie guarda el dinero de nadie. Cada vecino le paga **directo a la cuenta del piparo**, sin intermediarios, sin comisión y en tiempo real.

## Por qué CoDi es el corazón del proyecto

CoDi no es un botón decorativo aquí: **es el mecanismo que hace posible la cooperación entre vecinos.**

| Lo que CoDi aporta | Cómo lo usamos |
|---|---|
| **Sin comisión** | Una cooperación de $150 por casa no pierde dinero en tarjetas ni en terminales. |
| **Inmediatez (SPEI 24/7)** | El pago se confirma en segundos y la pipa se despacha en automático al completar el 100 %. |
| **QR desde cualquier banco** | Cualquier vecino con app bancaria puede pagar: no hace falta otra cartera ni otra cuenta. |
| **Pago directo al beneficiario** | Cada piparo registra **su propia CLABE** y el QR cobra a su cuenta, no a la nuestra. |

### Flujo de cobro con la API de pey

```
Vecino toca "Pagar con CoDi"
      │
      ▼
Backend calcula SU parte (nunca confía en el monto del navegador)
      │  POST /codi/qr  { amount, concept, numRef, expiration: 900,
      │                   bankAccountId: <CLABE del piparo>, metadata }
      ▼
QR en pantalla: monto, quién recibe, concepto y cuenta regresiva
      │
      ▼
El vecino paga desde la app de su banco
      │
      ├──► Webhook firmado  codi.qr.payment_received  (Standard Webhooks)
      │       verificación de firma · idempotencia por webhook-id
      │
      └──► Conciliación de respaldo  GET /transaction/codi/qr/:id
      │
      ▼
Se registra el pago (único por transactionId) → al llegar al 100 % el pedido
queda "fondeado" y la pipa se despacha sola
```

Endpoints de pey que usamos: `POST /codi/qr`, `GET /transaction/codi/qr/:id`, `POST /bank-account`, `GET /bank-account/:id` y los webhooks `codi.qr.payment_received` y `bank.account.updated`.

**Decisiones de solidez:**

- El monto siempre lo calcula el servidor a partir de la parte de cada hogar.
- Un QR vigente se reutiliza; no se crean cobros duplicados si el usuario recarga.
- El webhook se verifica sobre el cuerpo crudo y se deduplica en la misma transacción que aplica el pago.
- Si el webhook no llega, la app concilia sola consultando las transacciones del QR.
- Los pagos parciales se acumulan y los sobrepagos quedan marcados para revisión.
- Nunca guardamos la CLABE completa (solo los últimos 4 dígitos) ni escribimos datos sensibles en logs.
- La API key y el secreto del webhook viven solo en el backend, como variables de entorno.

## Para quién es

- **Familias en colonias con servicio intermitente**, que hoy compran agua por pipa.
- **Grupos de vecinos, unidades habitacionales y edificios**, que comparten cisterna o tinaco.
- **Piperos independientes**, que ganan clientes, llenan rutas completas y cobran al instante sin manejar efectivo.

## Qué lo hace distinto

- **Compra colectiva + pago dividido**: cada hogar paga su parte y la pipa sale cuando el grupo completa.
- **Un agente que negocia**: entrevista al piparo para fijar sus tarifas y negocia el pedido por el grupo.
- **Confianza visible**: niveles por calificación, rastreo en vivo y comprobante bancario de cada pago.
- **Cumplimiento desde el diseño**: el dinero va directo a la cuenta de cada piparo, sin cuenta concentradora.

## Arquitectura

```
┌──────────────────────┐   HTTPS + JWT (Clerk)   ┌───────────────────────────┐
│ Frontend (Amplify)   │ ──────────────────────► │ Backend Flask (por capas) │
│ React 19 · Vite · TS │                         │  api/  → services/        │
│ Tailwind · Leaflet   │ ◄────────────────────── │  → repositories/ → clients│
└──────────────────────┘                         └──────┬─────────────┬──────┘
                                                        │             │
                                          PostgreSQL (Neon)     API CoDi de pey
                                                                (QR, cuentas, webhooks)
```

| Carpeta | Contenido |
|---|---|
| [`Frontend/`](Frontend/README.md) | SPA en React 19 + Vite + TypeScript + Tailwind v4 (pnpm). |
| [`Backend/`](Backend/ARQUITECTURA.md) | API Flask por capas: `api/` (HTTP), `services/` (negocio), `repositories/` (SQL), `clients/` (pey y Gemini), `core/` (configuración, base de datos y autenticación). |
| [`Backend/DEPLOY.md`](Backend/DEPLOY.md) | Ejecución local, Neon, despliegue y configuración de pey. |
| [`amplify.yml`](amplify.yml) | Build del frontend en AWS Amplify (monorepo, pnpm). |

## Cómo probarlo

**Demo pública:** _(URL de Amplify)_
**Credenciales de prueba:** _(correo y contraseña de la cuenta de prueba)_

1. Inicia sesión y elige el rol **Solicitante**.
2. En el mapa elige una pipa y arma un pedido; invita a un vecino con el enlace (o paga tú solo).
3. Acepta la oferta y toca **Pagar con CoDi**.
4. Escanea el QR desde la app de tu banco (**CoDi → Escanear**) y paga.
5. Mira cómo el pedido pasa a **fondeado** y la pipa sale hacia tu casa.

> Para pruebas usa montos simbólicos. Mientras un piparo no tenga su CLABE activa ante Banxico, la app indica claramente que el cobro va a la **cuenta de pruebas de pey** y que esos pagos no son reembolsables.

### Correr en local

```bash
# Backend
cd Backend
python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cp .env.example .env              # DATABASE_URL, CLERK_*, PEY_API_KEY, PEY_WEBHOOK_SECRET
.venv/bin/python scripts/init_db.py --demo
.venv/bin/flask --app app run --port 8000
.venv/bin/python -m pytest -q     # 60 pruebas, sin llamadas reales a pey

# Frontend
cd Frontend
pnpm install
cp .env.example .env              # VITE_CLERK_PUBLISHABLE_KEY, VITE_API_URL
pnpm dev
```

## Equipo

| Integrante | Rol |
|---|---|
| **José Manuel Cisneros** | Backend: API, base de datos e integración CoDi con pey |
| **Ernesto Bautista Romero** | Frontend: experiencia de usuario, mapa y momento de pago |

## Componentes previos y de terceros

Ver [COMPONENTES_PREVIOS.md](COMPONENTES_PREVIOS.md).

---

<div align="center">

Proyecto para el **Hackatón México 2026**. Agua en tu Casa es un proyecto independiente: no está afiliado ni respaldado por pey, Banco de México ni los organizadores del hackatón.

</div>
