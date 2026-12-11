# Reglas del Hackatón México 2026 (resumen operativo para Claude Code)

> Fuente: Reglas oficiales, actualizadas el 4-nov-2026 (https://hackatonmexico.com/reglas).
> Esto es un resumen. Ante cualquier duda manda el texto oficial.
> Prelación: ley > Términos del API de pey > Reglas > Documento de Premios > guías y FAQ.
>
> Referencias no incluidas aquí:
> - Documentación del API: https://docs.pey.mx/
> - Términos del API: https://pey.mx/legal/terminos-api
> - Portal: https://pey.build/

## Cómo debes usar este archivo (guía de trabajo, no son reglas oficiales)

- Antes de proponer o implementar una funcionalidad, revisa las secciones "Prohibido" y "Seguridad".
- Si algo cae en una zona gris o en un giro regulado, avísame antes de escribir código.
- No inventes endpoints ni comportamientos del API: consulta https://docs.pey.mx/.
- Prioriza el trabajo según los pesos de evaluación.
- Mantén actualizado `COMPONENTES_PREVIOS.md`: qué existía antes del 14-nov, qué es de terceros y qué se construyó en el hackatón.

## Fechas (hora de Ciudad de México, UTC−6)

| Fecha | Hito |
|---|---|
| 14-nov-2026 | Inicia el periodo de construcción |
| 14-dic-2026 | Entran en vigor las nuevas reglas nacionales de CoDi |
| **15-dic-2026 23:59** | **Cierre de postulación Y de entrega** (no hay entregas tardías) |
| 15 a 19-dic-2026 | Evaluación; el jurado puede pedir demo en vivo (máx. 20 min) |
| 19-dic-2026 | Resultados |
| 31-ene-2027 | Recomendado: mantener demo, video y repo accesibles hasta aquí |

El proyecto se debe crear (postular) en el Portal antes del cierre, con nombre, descripción, categoría (si aplica) e integrantes. Sin postulación no hay entrega.

## Requisitos obligatorios del proyecto

1. Integrar el API de pey de forma **funcional y demostrable**.
2. Generar al menos un Mensaje de Cobro CoDi (QR, push o enlace de pago) **a través del API**.
3. **Reaccionar al resultado** del cobro (por ejemplo, con webhooks de estatus).
4. Funcionar en **ambiente productivo**.
5. Ser legal.
6. La integración con CoDi debe ser **nueva**, construida durante el hackatón.

No cuenta una integración decorativa, simulada o prometida.

El tema y la forma son libres: app, negocio, arte, juego, herramienta cívica, hardware, etc.

## Seguridad y uso del API (aplica al código)

- Las credenciales **nunca** van en repositorios públicos ni en código del lado del cliente.
- No almacenar los datos que la documentación marque como no almacenables.
- Apps móviles: seguir los lineamientos de seguridad de la documentación.
- Notificar a pey cualquier compromiso de credenciales o incidente en un máximo de 24 h.
- Las credenciales son de un integrante mayor de edad, que responde por su uso. No compartirlas fuera del equipo ni reutilizarlas en otro proyecto.
- Respetar los límites de solicitudes: no eludirlos, no generar carga artificial, no hacer pruebas de estrés sin permiso escrito.
- No probar vulnerabilidades del API, del Portal ni de CoDi. Un hallazgo accidental se reporta a legal@pey.mx sin explotarlo.
- El ambiente productivo requiere cumplir la cláusula 3.2 de los Términos del API y una cuenta CLABE en una institución participante del SPEI. pey no garantiza aprobarlo antes del cierre.
- pey puede cambiar el API; las funciones beta pueden cambiar sin aviso.

## Prohibido

### Con el API
- Engañar al pagador sobre quién cobra, cuánto, por qué o la naturaleza del cobro.
- Cobros masivos no solicitados, phishing o suplantación.
- Cuentas concentradoras: no recibir pagos de terceros en una cuenta propia. La dispersión directa a terceros sí se permite.
- Ingeniería inversa, extracción automatizada de datos o benchmarking competitivo.
- Afectar la seguridad, estabilidad o disponibilidad del API o de CoDi.
- Revender el acceso al API o crear infraestructura de cobros CoDi que lo sustituya o compita con él. (POS, e-commerce, conciliadores y sistemas de gestión **sí** se permiten.)

### Giros prohibidos
- Contenido o servicios sexuales o para adultos.
- Drogas, sustancias controladas, cannabis no autorizado.
- Armas, municiones, explosivos.
- Pirámides, multinivel no regulado, inversiones de alto rendimiento.
- Compraventa o intermediación de criptoactivos.
- Venta de datos personales, documentos o identidades.
- Falsificaciones o infracción de propiedad intelectual.

### Prohibido salvo permiso de la autoridad Y autorización previa escrita de pey (legal@pey.mx)
- Apuestas, sorteos, casinos.
- Casas de cambio, remesas, transmisión de dinero.
- Préstamos, crédito, captación, financiamiento colectivo.
- Farmacias y venta de medicamentos.
- Entidades financieras y sus agentes.
- Actividades vulnerables sobre los umbrales legales (joyería, inmuebles, vehículos, arte, etc.).

Estos giros deben declararse al postular. No declararlos descalifica.

### Con condiciones
- Donativos: solo para organizaciones autorizadas para recibirlos y respetando la ley electoral.
- Alcohol, tabaco y productos con regulación sanitaria: licencias vigentes y verificación de mayoría de edad.

### Contenido y marcas
- Nada de odio, discriminación, acoso, violencia, sexualización de menores, datos de terceros sin consentimiento, suplantación ni desinformación.
- El nombre del proyecto no puede usar "pey" o "CoDi" como si fuera un producto oficial (mal: "CoDi Pagos", "pey Wallet").
- No presentar el proyecto como aliado o respaldado por pey, Banco de México, SpaceXAI, AI Builders México, SEDECO o patrocinadores.
- Métricas, usuarios, ingresos y alianzas declarados deben ser reales y comprobables.

## Datos personales

- Si el proyecto tiene usuarios o pagadores: aviso de privacidad propio, consentimientos, cumplimiento de la LFPDPPP y de la cláusula 9 de los Términos del API.
- En pruebas, demos, videos y repos: solo datos ficticios o propios. Nunca CLABE, cuentas o teléfonos reales de terceros.

## Código previo, IA y terceros

- Se permite usar herramientas de IA **sin restricción y sin declararlo**. El equipo responde por el resultado.
- Se permite código, productos y librerías previos o de terceros si hay derecho a usarlos y se **declaran** en la entrega.
- Respetar licencias (incluidas copyleft y atribución).
- La parte sustancial y la integración CoDi se construyen entre el 14-nov y el cierre.
- El jurado puede pedir repo, historial o demo en vivo; hay 48 h para responder.

## Checklist de entrega (todo obligatorio salvo lo indicado)

- [ ] Nombre y descripción (máx. 500 palabras): problema, qué hace y **cómo usa el API de pey**.
- [ ] Demo pública funcional, accesible sin invitación (con credenciales de prueba si pide login). En hardware o proyectos físicos se sustituye por video.
- [ ] Video de máx. 3 min con el flujo completo: generar cobro → pago → reacción del proyecto.
- [ ] Declaración de componentes previos y de terceros (o decir que no hay).
- [ ] Instrucciones de prueba (máx. 1,000 palabras).
- [ ] Lista final de integrantes, igual a la del Portal.
- [ ] Opcional: repositorio (público, o privado con acceso de lectura), pitch deck, sitio, métricas.

Notas:
- Materiales en español o inglés.
- Si la demo o el video no funcionan al cierre, se considera **no entregado**.
- Después del cierre, no desplegar cambios sustanciales hasta los resultados.
- Subir una primera versión completa pronto; se puede editar hasta el cierre.

## Evaluación (cada criterio de 1 a 10)

| Criterio | Peso | Qué se busca |
|---|---|---|
| Uso de CoDi y API de pey | 30% | Cobro real, central, claro para quien paga; aprovecha sin comisión, inmediatez, QR/push/enlace |
| Impacto y relevancia | 25% | A quién sirve, cuánto, y viabilidad |
| Ejecución técnica | 15% | Calidad, solidez y seguridad |
| Experiencia y diseño | 15% | Fácil, claro y agradable, incluido el momento de pagar |
| Originalidad | 15% | Novedad frente a lo que existe en México |

Desempate: uso de CoDi, luego impacto, luego presidencia del jurado.

## Equipo, premios y propiedad intelectual

- Equipos de 1 a 10. La lista queda congelada al cierre de postulación.
- El representante (quien crea el proyecto) entrega y cobra los premios.
- Recomendado: acordar por escrito el reparto de premios y derechos.
- Un proyecto se entrega una sola vez; no puede duplicarse con otro nombre.
- La propiedad intelectual es del equipo; los organizadores solo tienen licencia de difusión.
- **Excepción, bounties:** si se ganan, se ceden al patrocinador los derechos patrimoniales de ese entregable. Conviene construirlo como componente separable.

## Contacto

- Hackatón: hola@aibuilders.lat y preguntas del Portal.
- Legal, API, giros regulados y reportes: legal@pey.mx
