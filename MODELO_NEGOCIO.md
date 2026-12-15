# Modelo de negocio · Agua en tu Casa

> **Hoy: sin comisión.** pey nos respondió el 15-dic-2026 que, por ahora, la plataforma no cobre comisiones (ver CONSULTA_LEGAL_PEY.md). La app ya cobra $0 de comisión y la liquidación semanal solo lleva amonestaciones por cancelar.
>
> **Cómo se sostiene mientras tanto:** el costo de operar es bajo (CoDi no cobra al pagador ni a la pipa, y la infraestructura es de planes gratuitos o de uso). Las amonestaciones cubren el soporte y la verificación de reportes.
>
> **Próximos pasos de ingreso**, siempre con la aprobación de pey antes de activarlos:
> 1. Contratos B2B con condominios, escuelas y alcaldías (tarifa mensual por punto de entrega).
> 2. Datos agregados y anónimos de demanda por colonia para SACMEX y alcaldías.
> 3. Sello de "Pipa verificada" con inspección anual de calidad del agua.
> 4. Más adelante, la comisión por pedido que se describe abajo (6 % + IVA con tope mensual). Es el diseño propuesto, no está activo.

## Diseño propuesto a futuro (no activo): comisión baja por pedido cobrado, con tope mensual

| Quién | Paga | Cuándo |
|---|---|---|
| **Hogares** | **$0 extra.** El precio que ven es el final, con IVA incluido. | Nunca pagan una comisión. |
| **Pipas (piperos)** | **6 % + IVA** sobre el total sin IVA de cada pedido cobrado. | Solo cuando el pedido se cobra por CoDi. Si no hay venta, no hay comisión. |
| **Pipas nuevas** | **Nada durante sus primeros 30 días.** | Así se incorporan piperos sin riesgo. |
| **Pipas grandes** | Un **tope de $1,500 al mes** de comisión, más IVA. | La pipa que vende mucho paga lo mismo que una suscripción, pero solo si le fue bien ese mes. |

### Por qué no una suscripción

- El pipero típico de la CDMX vende a diario con márgenes chicos y no paga por adelantado por algo que no sabe si le va a traer clientes. Con una suscripción fija, el que más necesita clientes es el primero en irse.
- La comisión alinea los incentivos: solo ganamos cuando el pipero cobra y el hogar recibe su agua.
- El tope mensual le da a la pipa grande la previsibilidad de una suscripción sin cobrarle a la chica.
- Referencias del mercado: DiDi y Uber cobran del 20 % al 30 % por viaje y las apps de comida entre el 25 % y el 35 %. **Un 6 % es fácil de aceptar** para un servicio que hoy se consigue por teléfono y de boca en boca.

### Cómo se cobra sin tocar el dinero del cliente

- El pago CoDi va **directo a la CLABE del pipero**: la plataforma no intermedia los fondos.
- La comisión se acumula y se liquida en una **liquidación semanal** (lunes a domingo, hora de CDMX) que el pipero paga por SPEI o CoDi a la CLABE de la plataforma y reporta con su folio o clave de rastreo; soporte lo verifica. Tiene 7 días para pagar.
- Si una liquidación pasa su fecha límite sin pagarse, la pipa queda **suspendida por adeudo**: no aparece en cotizaciones ni solicitudes y no puede ofertar ni aceptar pedidos nuevos hasta ponerse al corriente. Los pedidos ya aceptados siguen su curso. Mientras soporte verifica un pago reportado, no se bloquea. No se le retiene dinero.
- El pipero ve en "Tus ganancias" sus ventas brutas, el IVA, la comisión, el ISR estimado y su neto.

## Cancelaciones y amonestaciones (sin cuenta concentradora)

La plataforma no guarda dinero: el hogar paga directo a la pipa y esta solo sale con el pedido pagado completo. Por eso una amonestación solo existe donde el dinero ya se movió.

| Situación | Cancela el cliente | Cancela la pipa |
|---|---|---|
| Contrato firmado, pedido sin pago completo (el viaje aún no se confirma) | **Sin costo y sin sanción para nadie.** No cuenta para el bloqueo. Quien ya pagó recibe el 100 %. | **$0, sin strike** y reembolso del 100 %. |
| Pagado, la pipa aún no sale | 10 % (mín. $50), descontado del reembolso; la pipa se lo queda por su tiempo. | Reembolsa el 100 %, strike y 20 % (mín. $150) en su liquidación semanal. |
| Pagado, pipa en camino | Cargo de traslado (mín. 25 %), descontado del reembolso; la pipa se lo queda. | Reembolsa el 100 %, strike y 30 % (mín. $250) en su liquidación semanal. |
| Pipa tarde más de 60 min | Gratis, 100 % de reembolso. | Amonestación de "en camino" y strike. |

- La amonestación del cliente se descuenta del reembolso (proporcional a lo que pagó cada hogar) y nunca excede lo pagado: no hay deudas por cobrar.
- Solo las cancelaciones con el pedido ya pagado cuentan para el bloqueo del cliente (2 en 30 días = 7 días sin pedir) y llevan amonestación o strike.
- La amonestación de la pipa va en su liquidación semanal junto con la comisión, en su propia línea "Amonestaciones". Ese dinero se queda en la plataforma y financia el soporte y la verificación de reportes. Detalle técnico en Backend/API_V5.md.

## Impuestos (orientativo, no es asesoría fiscal)

- **Agua para uso doméstico en pipa: IVA 0 %** (Ley del IVA, Art. 2-A).
- **Traslado, cargo fijo y servicio: IVA 16 %**, incluido en el precio que ve el cliente.
- **Comisión de la plataforma: IVA 16 %**, que se factura al pipero.
- **ISR del pipero (persona física en RESICO):** entre 1 % y 2.5 % mensual sobre sus ingresos sin IVA, según el tramo. El agente le muestra cuánto apartar.
- La plataforma no cobra por cuenta del pipero porque el dinero va directo a su CLABE. Por eso no le aplica la retención de plataformas digitales: cada pipero declara lo suyo. Si en el futuro la plataforma cobrara por cuenta del pipero, aplicarían las retenciones de ISR e IVA para plataformas digitales.

## Ingresos adicionales (fase 2)

1. **Contratos B2B:**
   - Condominios, unidades habitacionales, escuelas y alcaldías.
   - Ofrecemos suministro programado, reportes de consumo y facturación consolidada, con una tarifa mensual por punto de entrega.
2. **Datos agregados y anónimos de demanda por colonia** para SACMEX y las alcaldías:
   - Dónde falta agua, cuándo falta y cuánto se paga.
   - Sirven para planear tandeos y cortes y para detectar abusos de precio.
3. **Pipa verificada:** un sello con inspección de calidad del agua (cloro residual y turbidez), cobrado al pipero una vez al año.

## Confianza: lo que protege el modelo

- Las **calificaciones y opiniones** alimentan al agente:
  - Las pipas con quejas de calidad o de entregas que no llegan entran **en observación** de forma automática:
    - **7 días** la primera vez.
    - **15 días** la segunda vez.
    - **30 días** desde la tercera vez, y además dejan de aparecer mientras dura el castigo.
  - Las pipas nuevas aparecen como **"Nuevo"**, sin estrellas, para no espantar a nadie.
- **Reportes:**
  - Solo puede reportar quien pagó el pedido, porque el comprobante CoDi está ligado al hogar.
  - El reporte no afecta a la pipa hasta que **soporte (holahihola5@gmail.com) lo verifica**. Para eso:
    - Cruza el reporte con el rastreo, los litros confirmados y la evidencia de entrega.
    - Revisa si otros hogares de la misma colonia reportaron lo mismo.
    - Si hace falta, manda una visita con tiras reactivas de cloro y turbidez.
  - La pipa siempre tiene **derecho de réplica**.
