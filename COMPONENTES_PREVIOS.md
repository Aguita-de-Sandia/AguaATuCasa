# Declaración de componentes previos y de terceros

Requisito de las reglas del Hackatón México 2026 ("Código previo, IA y terceros").

## Construido durante el hackatón (desde el 14-nov-2026)

- **Integración CoDi con la API de pey (nueva)**: creación de QR, conciliación de transacciones, registro de CLABE de cada piparo, webhooks firmados (`Backend/clients/pey_client.py`, `Backend/services/codi_service.py`, `Backend/services/bank_account_service.py`, `Backend/api/codi.py`, `Backend/api/webhooks.py`, `Backend/api/bank_account.py`, `Frontend/src/components/CodiPayCard.tsx`, `Frontend/src/components/ProviderBankCard.tsx`).
- Reorganización del backend por capas y del frontend en `api/`, `hooks/`, `components/` y `pages/`.
- Identidad "Agua en tu Casa" y configuración de despliegue en AWS Amplify.

## Código previo del equipo

> **Pendiente de confirmar por el equipo:** indicar qué partes de la base "AguaFlow" (pedidos de grupo, mapa de pipas, agente negociador, rastreo, calificaciones) existían antes del 14-nov-2026 y cuáles se hicieron durante el hackatón. El historial de git disponible empieza el 10-dic-2026.

## Servicios de terceros

| Servicio | Uso |
|---|---|
| pey (API CoDi) | Cobros CoDi por QR, cuentas bancarias y webhooks |
| Clerk | Registro e inicio de sesión |
| Google Gemini | Agente que interpreta pedidos y entrevista al piparo |
| Neon | PostgreSQL administrado |
| AWS Amplify | Hosting del frontend |
| OpenStreetMap | Mosaicos del mapa (vía Leaflet) |

## Librerías de terceros (licencias permisivas)

- **Frontend:** React, React DOM, React Router, Vite, TypeScript, Tailwind CSS, Leaflet, React Leaflet, lucide-react, qrcode.react, @clerk/react, @clerk/localizations, ESLint (MIT / ISC / BSD).
- **Backend:** Flask, Flask-CORS, psycopg, python-dotenv, PyJWT, requests, google-genai, gunicorn, standardwebhooks (BSD / MIT / Apache-2.0 / LGPL-3.0 para psycopg, usado como dependencia sin modificar).

## Herramientas de IA

Se usaron asistentes de IA durante el desarrollo (permitido por las reglas sin restricción).
