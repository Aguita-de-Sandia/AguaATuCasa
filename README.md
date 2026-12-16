<div align="center">

# Agua en tu Casa

[![CI](https://github.com/Aguita-de-Sandia/AguaATuCasa/actions/workflows/ci.yml/badge.svg)](https://github.com/Aguita-de-Sandia/AguaATuCasa/actions/workflows/ci.yml)

**Marketplace de pipas de agua en la CDMX: pide una pipa, compártela con tus vecinos y paga solo tu parte con CoDi.**

<img src="Frontend/src/assets/pey-codi.svg" alt="Pagos con pey | CoDi" width="220" />

*Pagos con pey | CoDi*

Hackatón México 2026

</div>

---

## Qué es

Agua en tu Casa conecta hogares con pipas (camiones cisterna) de la Ciudad de México.

- **Marketplace de pipas**: ves las pipas disponibles, su tarifa y su reputación, y pides la tuya.
- **Compra compartida**: varios vecinos juntan una pipa; **cada hogar paga su propia parte** con CoDi, por **QR** o por **notificación push** al celular, generado con la API de **pey**.
- **Agente de IA** que negocia el precio entre el hogar y la pipa.
- **Tipo de agua**: potable o tratada.

## Demo en vivo

| Parte | URL | Servicio |
|---|---|---|
| Frontend | https://aguaatucasa.amplify.app | AWS Amplify |
| API | https://agua-en-tu-casa-api.onrender.com | Render (plan Free) |
| Base de datos | Neon Postgres | Neon |
| Autenticación | Clerk: correo y contraseña; recuperación con código enviado por correo | Clerk |

**Acceso para el jurado:** la cuenta de demostración se entrega en las instrucciones de prueba de la postulación (no se publica aquí).

## Aviso de demostración

- **Cada cobro es un cobro CoDi real, con tope de $0.01 MXN** (`DEMO_CHARGE_CAP`), sin importar el monto del pedido.
- **En producción cada pipa tendrá su propia cuenta de pey** y los pagos irán directo a ella. **Por ahora, solo para demostración**, los cobros de $0.01 llegan a una única cuenta demo de pey (titular: Ramón), porque las CLABE de los piperos de demostración aún no están activas en CoDi.
- **La plataforma nunca recibe ni retiene dinero.** No hay cuenta concentradora.
- **Sin comisión de la plataforma por ahora**; solo existen amonestaciones por cancelar. Hoy el proyecto se sostiene con costos de operación bajos. Los próximos pasos de ingreso son contratos B2B con condominios y alcaldías, datos agregados de demanda por colonia y el sello de "Pipa verificada", siempre con la aprobación de pey. El detalle está en [MODELO_NEGOCIO.md](MODELO_NEGOCIO.md).
- Las pipas son de demostración y **las entregas son simuladas**.

## Cumplimiento: respuesta de pey

Consultamos a legal@pey.mx y respondieron el 15-dic-2026 (detalle en [CONSULTA_LEGAL_PEY.md](CONSULTA_LEGAL_PEY.md)):

1. **Custodia del pago**: el flujo no equivale a una cuenta concentradora, siempre que se diga con claridad que cada pipa tendrá su propia cuenta de pey y que la cuenta única actual es solo demostrativa. Lo indicamos en el aviso de demo, el contrato, la tarjeta de pago y la cuenta del pipero.
2. **Compra conjunta entre vecinos**: cumple.
3. **Comisión y amonestaciones**: por ahora sin comisiones (la comisión de la plataforma quedó en 0); las amonestaciones por cancelar se mantienen.
4. **Reembolsos hechos por la pipa**: sin problema.

## Flujos principales

### Cliente

1. Pide una pipa **solo o en grupo** (tipo de agua, litros por hogar, ubicación) y deja que el agente negocie.
2. Invita a vecinos con un enlace `#/unirse/<código>`.
3. **Firma y paga en un solo paso**, eligiendo QR o notificación CoDi. Cada hogar paga su parte.
4. **Plazo para juntar el pago** (automático: 30 min si es lo antes posible; con cita, la mitad del tiempo que falta para la entrega). Si no se junta, el pedido se **cancela solo, sin sanción**, y la pipa reembolsa a quien ya pagó. No se puede extender.
5. **Agenda la entrega** (lo antes posible o programada) al pagar.
6. Seguimiento en el mapa, **confirmación de entrega**, calificación o reporte.

### Pipero

1. **Alta paso a paso** (onboarding).
2. **Tarifa** fijada por el pipero, con consejo del agente (el agente aconseja; no cambia cifras).
3. **Registro de su CLABE en CoDi** a través de pey.
4. **Acepta o contraoferta** solicitudes.
5. **Ganancias y amonestaciones**; reembolsa a los hogares cuando un pedido pagado se cancela.

## Arquitectura

```
Frontend (Amplify)  --HTTPS + JWT de Clerk-->  Backend Flask (Render)  -->  Postgres (Neon)
React 19 / Vite / TS                           api -> services ->          API CoDi de pey
Tailwind v4 / HashRouter                       repositories -> clients     Gemini (agente)
                                               (+ core)
```

- **Backend** (Flask, en capas): `api/` (HTTP) → `services/` (reglas de negocio) → `repositories/` (SQL) → `clients/` (pey, Gemini, clima, geocodificación), más `core/` (config, base de datos, errores, auth). Detalle en [Backend/ARQUITECTURA.md](Backend/ARQUITECTURA.md).
- **Frontend**: React 19, Vite, TypeScript y Tailwind v4, con **HashRouter** para que Amplify no responda 404 al recargar. Ver [Frontend/README.md](Frontend/README.md).
- **Webhooks de pey** (`POST /api/webhooks/pey`): firma Standard Webhooks verificada sobre el cuerpo crudo y pago idempotente. Un pago solo se confirma con un webhook verificado o con una transacción consultada a pey.
- **El monto lo calcula el servidor** a partir de la parte de cada hogar, nunca el navegador.
- **QR con vigencia de 15 minutos**, con expiración perezosa; el frontend consulta el estado por *polling*.
- **Keep-warm**: una GitHub Action (`.github/workflows/keep-warm.yml`) llama a `/api/health` cada 5 minutos para que Render Free no se duerma durante la evaluación.
- Despliegue y configuración de pey: [Backend/DEPLOY.md](Backend/DEPLOY.md). Contratos de API: `Backend/API_V2.md` a `API_V8.md` y `API_PIPAS.md`.

## Ejecutar en local

### Backend

```bash
cd Backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env            # llena los valores en tu archivo local; no se versiona
python scripts/init_db.py --demo
flask --app app run --port 8000
```

Variables de entorno (solo nombres): `DATABASE_URL`, `INIT_DB_ON_START`, `SEED_DEMO`, `CLERK_JWKS_URL`, `CLERK_ISSUER`, `ALLOW_DEV_AUTH`, `DEMO_CLAIM_PROVIDERS`, `FRONTEND_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `PEY_API_KEY`, `PEY_WEBHOOK_SECRET`, `DEMO_CHARGE_CAP`, `ALLOW_SIMULATED_PAYMENTS`, `ADMIN_TOKEN`, `PLATFORM_CLABE`. Su descripción está en [Backend/DEPLOY.md](Backend/DEPLOY.md).

También hay `docker compose up --build` (ver DEPLOY.md).

### Pruebas

```bash
cd Backend && .venv/bin/python -m pytest -q
```

Usan Postgres embebido (`pgserver`), simulan siempre el cliente de pey y bloquean cualquier llamada HTTP real. **pey no tiene sandbox**: nunca apuntes pruebas manuales a producción con montos reales.

### Frontend

```bash
cd Frontend
pnpm install
cp .env.example .env            # VITE_CLERK_PUBLISHABLE_KEY, VITE_API_URL
pnpm dev
pnpm lint
pnpm build
```

## Equipo

| Integrante | Rol |
|---|---|
| **José Manuel Cisneros** | Backend |
| **Ernesto Bautista Romero** | Frontend |

Los commits aparecen con el usuario de GitHub Lstrappare, que es la cuenta de José Manuel Cisneros; el equipo (José Manuel Cisneros y Ernesto Bautista Romero) subió los cambios desde esa cuenta.

## Más documentos

- [CONSULTA_LEGAL_PEY.md](CONSULTA_LEGAL_PEY.md): consulta y respuestas de pey.
- [MODELO_NEGOCIO.md](MODELO_NEGOCIO.md): modelo de negocio.
- [COMPONENTES_PREVIOS.md](COMPONENTES_PREVIOS.md): componentes previos y de terceros.
- [amplify.yml](amplify.yml): build del frontend en Amplify (monorepo, pnpm).

---

<div align="center">

Proyecto para el **Hackatón México 2026**. Agua en tu Casa es un proyecto independiente: no está afiliado ni respaldado por pey, Banco de México ni los organizadores del hackatón.

</div>
