# Declaración de componentes previos y de terceros

Requisito de las reglas del Hackatón México 2026 ("Código previo, IA y terceros").

## Construido durante el hackatón (desde el 14-nov-2026)

- **Integración CoDi con la API de pey (nueva)**: creación de QR, conciliación de transacciones, registro de CLABE de cada pipero, webhooks firmados (`Backend/clients/pey_client.py`, `Backend/services/codi_service.py`, `Backend/services/bank_account_service.py`, `Backend/api/codi.py`, `Backend/api/webhooks.py`, `Backend/api/bank_account.py`, `Frontend/src/components/CodiPayCard.tsx`, `Frontend/src/components/ProviderBankCard.tsx`).
- Reorganización del backend por capas y del frontend en `api/`, `hooks/`, `components/` y `pages/`.
- Identidad "Agua en tu Casa" y configuración de despliegue en AWS Amplify.

## Código previo del equipo

Ninguno. Todo el código (backend, frontend, integración CoDi con pey y agente) se desarrolló desde el 9-dic-2026, dentro del periodo de construcción del hackatón (que empezó el 14-nov-2026). "AguaFlow" fue el nombre de trabajo anterior del mismo proyecto. El repositorio se inicializó el 10-dic-2026 y su primer commit sube lo trabajado el 9-dic.

## Autoría de los commits

Los commits aparecen con el usuario de GitHub Lstrappare, que es la cuenta de José Manuel Cisneros; el equipo (José Manuel Cisneros y Ernesto Bautista Romero) subió los cambios desde esa cuenta.

## Servicios de terceros

| Servicio | Uso |
|---|---|
| pey (API CoDi, https://docs.pey.mx) | Cobros CoDi por QR, cuentas bancarias y webhooks |
| Clerk | Registro e inicio de sesión |
| Google Gemini (`google-genai`) | Agente que interpreta pedidos, entrevista al pipero y aconseja tarifas |
| Open-Meteo (`Backend/clients/weather_client.py`) | Pronóstico del clima del punto de entrega (sin API key; solo recibe coordenadas aproximadas) |
| Nominatim (OpenStreetMap) | Geocodificación inversa de coordenadas a dirección (backend: `Backend/clients/geocode_client.py`; respaldo en el navegador: `Frontend/src/lib/geocodeFallback.ts`) |
| Photon (komoot) | Búsqueda y sugerencias de direcciones mientras se escribe (backend: `Backend/clients/photon_client.py`; respaldo en el navegador) |
| OpenStreetMap | Mosaicos del mapa (vía Leaflet) |
| Google Fonts | Tipografía Plus Jakarta Sans (cargada desde el navegador) |
| Neon | PostgreSQL administrado |
| Render | Hospedaje del backend (Web Service con Docker, plan Free) |
| AWS Amplify | Hospedaje del frontend |
| GitHub Actions | Ping periódico para mantener despierta la API (`.github/workflows/keep-warm.yml`) |

Enlaces de salida sin envío de datos (se abren en otra app): WhatsApp (`wa.me`, compartir el enlace de invitación) y Google Maps (ruta hacia el punto de entrega).

## Librerías de terceros (licencias permisivas)

- **Frontend:** React, React DOM, React Router, Vite, TypeScript, Tailwind CSS, Leaflet, React Leaflet, lucide-react, qrcode.react, @clerk/react, @clerk/localizations, ESLint (MIT / ISC / BSD).
- **Backend:** Flask, Flask-CORS, psycopg, python-dotenv, PyJWT, requests, google-genai, gunicorn, standardwebhooks (BSD / MIT / Apache-2.0 / LGPL-3.0 para psycopg, usado como dependencia sin modificar).

## Herramientas de IA

Se usaron asistentes de IA durante el desarrollo (permitido por las reglas sin restricción).
