# API v4 — Perfil doble (cliente + pipero con el mismo correo)

Una cuenta de Clerk puede tener **perfil de cliente y perfil de pipero**, pero cada
petición actúa con **un solo lado**. Nada se mezcla.

## Modo por petición
- Header `X-Agua-Side: cliente | proveedor`. El front lo fija **por pestaña**
  (sessionStorage `agua_side`); otra pestaña puede estar en el otro modo.
- Sin header: si la cuenta tiene un solo perfil se usa ese; si tiene los dos,
  `409 side_required`.
- `@require_client` / `@require_provider` exigen el lado correcto:
  `403 role_mismatch` ("Estás en modo pipero. Cambia a modo cliente…").

## Registro de perfiles
- `households.client_at` / `households.provider_at` (schema.sql, con backfill desde v3).
- `POST /api/me/role` con el lado que ya tiene: actualiza datos.
- Con el otro lado: `409 role_locked` salvo que mande `add_side: true` (confirmación
  explícita desde el front). `role` conserva el subrol de cliente si lo tiene.
- `GET /api/me` agrega `sides: [...]`; `side` es el modo activo (o null).
  `penalties` corresponde al modo activo.

## Sin autoservicio
- La pipa no ve ni oferta en pedidos de su propio hogar (`403 own_order`).
- El cliente no ve su propia pipa en cotizaciones ni puede pedirle (`403 own_provider`).
