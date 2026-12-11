# Agua en tu Casa — Frontend

SPA (React 19 + Vite + TypeScript + Tailwind v4) para pedir pipas de agua entre vecinos y pagar con CoDi.

## Estructura

- `src/api/` cliente HTTP (`client.ts`), adaptador del backend real (`backend.ts`), mocks locales (`mock.ts`) y funciones tipadas de endpoints (`endpoints.ts`).
- `src/hooks/` hooks de dominio (`useOrder`, `useCodiCharge`, `useFleet`, ...).
- `src/components/` componentes de presentación (`CodiPayCard`, `ProviderBankCard`, ...).
- `src/pages/` pantallas; `src/context/` autenticación (Clerk o modo demo).

## Desarrollo

```bash
pnpm install
cp .env.example .env   # VITE_CLERK_PUBLISHABLE_KEY, VITE_API_URL, VITE_USE_MOCKS
pnpm dev
pnpm lint && pnpm build   # genera dist/
```

`VITE_USE_MOCKS=true` usa datos locales (incluye un cobro CoDi simulado que se "paga" a los ~12 s).

## Despliegue (AWS Amplify)

Es una SPA estática: `pnpm build` -> `dist/`. En Amplify agrega una regla de rewrite
`</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>` -> `/index.html` (200).
Variables de entorno: `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_API_URL`, `VITE_USE_MOCKS=false`.
