# Consulta a legal@pey.mx — RESPONDIDA

> **Estado: respondida por pey el 15-dic-2026.** Las cuatro respuestas están al final de este documento y ya se aplicaron en la app.

**Para:** legal@pey.mx
**Asunto:** Consulta de cumplimiento – proyecto "Agua en tu Casa" (Hackatón México 2026)

---

Hola, equipo legal de pey:

Somos el equipo de "Agua en tu Casa", un proyecto del Hackatón México 2026 que usa su API de CoDi. Antes de la entrega queremos confirmar por escrito que nuestro flujo es compatible con sus Términos. Les describimos cómo funciona hoy y les hacemos cuatro preguntas concretas.

## Cómo funciona

- Un hogar (o varios vecinos juntos) pide una pipa de agua. La pipa es un transportista independiente con su propia cuenta CLABE.
- Cada hogar paga **su parte** con un cobro CoDi (QR o notificación al celular) generado con su API. En producción, el cobro se genera hacia la CLABE de la pipa registrada en pey. **La plataforma no recibe, no retiene y no mueve ese dinero**, y no tenemos cuenta concentradora.
- En la demo, todos los cobros son de $0.01 MXN y llegan a la cuenta demo de pey cuyo titular es Ramón, porque las CLABE de los piperos de demostración aún no están activas en CoDi.
- La plataforma solo registra estados internos: pagado, en camino, entregado y confirmado por el cliente. El pago a la pipa no depende de que el cliente confirme la entrega.
- Cada semana, la plataforma le cobra a la pipa una comisión de 6 % + IVA y, en su caso, amonestaciones por cancelar. Este cobro se hace **fuera de CoDi**, en una "liquidación semanal" que la pipa paga a la plataforma.
- Si un pedido se cancela después de pagado, **la pipa** reembolsa directamente a cada hogar. La plataforma no hace los reembolsos.

## Preguntas

1. **Custodia del pago.** En la pantalla aparecía "En custodia hasta confirmar la entrega", pero era solo un estado interno de la plataforma (ya corregimos el texto): el dinero va directo a la cuenta receptora del cobro. ¿Nos confirman que este flujo no equivale a operar una cuenta concentradora?
2. **Compra conjunta entre vecinos.** Cada hogar paga su parte directamente a la CLABE del pipero, con su propio cobro CoDi, y el pedido solo se confirma si se junta el total en el plazo. Si no, se cancela y la pipa reembolsa a quien ya pagó. ¿Esto cae en "financiamiento colectivo" u otra actividad regulada?
3. **Comisión y amonestaciones.** ¿Es compatible con sus Términos cobrarle a la pipa una comisión de 6 % + IVA y amonestaciones en una liquidación semanal fuera de CoDi?
4. **Reembolsos.** ¿Hay algún problema con que la pipa haga los reembolsos directamente a los hogares, como dice la cláusula 7 de nuestro contrato?

Si alguno de estos puntos fuera un giro regulado, les agradeceríamos que nos lo dijeran para declararlo al postular.

Gracias,
Equipo "Agua en tu Casa"
José Manuel Cisneros · Ernesto Bautista Romero

---

## Respuestas de pey (recibidas el 15-dic-2026)

1. **Custodia del pago:** correcto, el flujo no equivale a una cuenta concentradora, siempre que se diga claramente que cada pipa tendrá su propia cuenta de pey y que la cuenta única de ahora es solo para fines demostrativos. → Lo indicamos en el aviso de demo, el contrato, la tarjeta de pago y la cuenta del pipero.
2. **Compra conjunta entre vecinos:** cumple.
3. **Comisión y amonestaciones:** por ahora, sin comisiones. → La comisión de la plataforma quedó en 0; las amonestaciones por cancelar se mantienen.
4. **Reembolsos que hace la pipa:** no hay problema.
