# Pipas en el mapa (tipo DiDi): contrato de la API

Contrato que comparten backend y frontend para: flota en el mapa, cotizaciones,
pedido directo con cita, rastreo, calificación y la entrevista del agente al piparo.
Todo se suma al flujo actual de pedidos (no lo reemplaza): un pedido directo nace
en `offered` con la oferta de la pipa elegida y sigue con aceptar → pagar → entregar.

Coordenadas siempre `lat`, `lng` (WGS84, números). Dinero en MXN con 2 decimales.
Las posiciones de las pipas son **simuladas** y dependen solo del reloj, así que
todos los clientes ven la misma pipa en el mismo lugar.

## Simulación de movimiento (misma fórmula en back y front)

Cada pipa tiene `route` (lista cerrada de puntos `[lat, lng]`), `period_s` (segundos
que tarda una vuelta) y `phase` (0–1). En el instante `t` (segundos epoch):

```
f = ((t / period_s) + phase) mod 1
posición = punto a la fracción f de la longitud total de la polilínea (cerrada)
```

`server_time` viene en las respuestas para que el front corrija el reloj local.

Una pipa **despachada** (pedido `funded` con proveedor aceptado) deja su vuelta y va en
línea por `tracking.route` desde `dispatched_from` hasta el destino en `trip_s` segundos
(demo: 180 s). Al llegar queda `arrived`.

## Niveles por calificación

| Nivel | Regla | `price_factor` | Efecto |
|---|---|---|---|
| `oro` | promedio ≥ 4.8 y ≥ 10 calificaciones | 1.10 | aparece primero, puede cobrar hasta +10 % |
| `plata` | promedio ≥ 4.5 | 1.05 | |
| `bronce` | promedio ≥ 4.0 o < 10 calificaciones nuevas | 1.00 | |
| `observacion` | promedio < 4.0 (con ≥ 5 calificaciones) | 0.95 | aparece al final |

Las pipas nuevas (0 calificaciones) son `nuevo` con factor 1.00.
El orden de la lista: nivel, luego total, luego ETA.

## Endpoints

### `GET /api/fleet` (cualquier usuario autenticado)
```json
{ "server_time": 1765300000.0,
  "trucks": [ { "id": 1, "name": "Pipas Don Beto", "driver": "Beto Ramírez",
    "plate": "AGF-102", "capacity_l": 10000, "rating": 4.9, "rating_count": 132,
    "tier": "oro", "price_per_1000": 220.0, "price_per_km": 12.0, "fixed_fee": 100.0,
    "years_active": 8, "work_days": "Lun–Sáb", "work_hours": "07:00–19:00",
    "status": "disponible", "route": [[19.357,-99.09], ...], "period_s": 600, "phase": 0.3,
    "lat": 19.358, "lng": -99.091 } ] }
```
`status`: `disponible` | `en_servicio` (despachada a un pedido) | `fuera_de_horario`.
Si está `en_servicio`, `lat/lng` es su posición en el viaje.

### `GET /api/quotes?lat=&lng=&liters=`
Lista de pipas activas con capacidad ≥ litros (no `fuera_de_horario`), ordenada:
```json
{ "server_time": 0, "liters": 2500, "origin": {"lat": 0, "lng": 0},
  "quotes": [ { "provider_id": 1, "name": "...", "driver": "...", "plate": "...",
    "rating": 4.9, "rating_count": 132, "tier": "oro", "lat": 0, "lng": 0,
    "distance_km": 2.4, "eta_min": 9,
    "breakdown": { "water": 605.0, "distance": 28.8, "fixed_fee": 100.0 },
    "total": 733.8 } ] }
```
`water = liters/1000 * price_per_1000 * price_factor`; `distance = distance_km * price_per_km`
(distancia haversine desde la posición actual); `eta_min = ceil(distance_km / 25 km/h * 60) + 3`.
Se respeta `min_total`: `total = max(total, min_total)`.

### `POST /api/orders/direct`
```json
{ "provider_id": 1, "liters": 2500, "lat": 19.35, "lng": -99.09,
  "address": "Calle Cedro 12, Iztapalapa", "scheduled_at": "2026-12-10T16:00:00-06:00",
  "max_budget": 1000 }
```
Crea el pedido (organizador = yo, miembro con esos litros), lo deja en `offered` con la
cotización de ese momento (`total_price`, `provider_id`, `version` 1, entrada en
`negotiation_log`: "Elegiste a X: total $Y") y devuelve `serialize_order`.
`scheduled_at` debe ser futura (o vacía = "lo antes posible"). Si `max_budget` falta usa el total.
Los vecinos se unen por invitación y el reparto se recalcula como hoy. La pipa sale
cuando el grupo junta el 100 % (`funded`) **y** el proveedor aceptó.

### `GET /api/orders/<id>/tracking` (miembros del pedido o su proveedor)
```json
{ "order_id": 2, "status": "funded", "phase": "en_camino",
  "provider": { "id": 1, "name": "...", "driver": "...", "plate": "...", "rating": 4.9, "tier": "oro" },
  "destination": { "lat": 0, "lng": 0, "address": "..." },
  "truck": { "lat": 0, "lng": 0 }, "route": [[lat,lng], ...],
  "dispatched_at": "...", "trip_s": 180, "progress": 0.42, "eta_min": 2,
  "scheduled_at": "...", "server_time": 0 }
```
`phase`: `esperando_fondeo` | `programada` (fondeado, cita futura > 15 min) | `en_camino` |
`llego` | `entregada`. El despacho (`dispatched_at`) se fija la primera vez que se consulta
el rastreo o se paga, si el pedido ya está `funded` y la cita está a ≤ 15 min (o no hay cita).

### `POST /api/orders/<id>/rate`
`{ "stars": 1-5, "comment": "opcional" }`. Solo miembros, solo con pedido `delivered` o
`settled`, una vez por hogar (409 si repite). Recalcula `rating` / `rating_count` / `tier`.
`serialize_order` agrega `my_rating` (null o número) y `can_rate` (bool).

### Entrevista del agente al piparo
`GET /api/provider/interview` → estado. `POST /api/provider/interview` con `{ "message": "..." }`
(el primer POST puede ir vacío para obtener la primera pregunta).

Preguntas en orden (el agente puede extraer varias de un solo mensaje):
1. `price_per_liter` — ¿Cuánto cobras por litro (o por cada mil litros)?
2. `price_per_km` — ¿Cuánto cobras por distancia (por km)?
3. `years_active` — ¿Cuánto tiempo llevas trabajando con pipas?
4. `work_days` — ¿Qué días trabajas?
5. `work_hours` — ¿En qué horario?
6. `capacity_l` y `zone` — ¿De cuántos litros es tu pipa y en qué zona trabajas?

```json
{ "status": "in_progress", "next_key": "price_per_km",
  "question": "¿Y cuánto cobras por kilómetro recorrido?",
  "answers": { "price_per_liter": 0.22 },
  "messages": [ {"role": "agent", "text": "..."}, {"role": "provider", "text": "..."} ] }
```
Al completar: `status: "done"` y `pricing` con lo que **decide el agente**:
```json
{ "price_per_1000": 210.0, "price_per_km": 11.0, "fixed_fee": 90.0, "min_total": 600.0,
  "explanation": "Pides $0.22/L; la mediana de tu zona es $0.21/L. Te dejo en $210 por mil..." }
```
El agente toma lo que pide el piparo y lo ajusta al mercado (mediana de las pipas
activas de la zona, ±15 %) y a su nivel; usa Gemini para entender respuestas libres
("como 200 pesos la de mil", "de lunes a sábado de 7 a 7") con respaldo por reglas.
Al terminar se guarda en `providers` y `interview_done = true`.
`GET /api/me` agrega `provider.interview_done` para que el front mande a la entrevista.
