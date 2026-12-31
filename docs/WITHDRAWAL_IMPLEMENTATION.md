# Botón público de arrepentimiento — implementación para revisión

Fecha: 2026-12-12. Rama: `feat/public-withdrawal`. Base: `e2aea65ccb257cddfd92f834388cbd99967f3610`.
Estado: desarrollo aislado; NO habilitado en producción. Requiere revisión independiente, decisiones operativas y autorización de instalación. La propuesta del 08/12 queda como antecedente de diseño.

## Arquitectura

```mermaid
flowchart TD
  P[Primer acceso / compras cerradas] --> F[Formulario sin cuenta]
  F --> E[Edge withdrawal: validar y limitar]
  E --> T[Transacción: solicitud + fecha + código + auditoría + cola]
  T --> C[Constancia y recuperación con secreto]
  T --> W[Worker withdrawal-emails independiente]
  W --> M[Acuse, verificación, aviso interno, resolución y alerta]
  M --> V[Token de un uso, hash y vencimiento]
  V --> A[Administración AAL2: verificar, tramitar y comunicar]
  A --> O[Vincular pedido con evidencia de identidad]
  O --> R[Vincular movimientos existentes del PR14]
  R --> H[Historial sin cancelación, stock ni transferencias automáticas]
```

El código público aleatorio no autentica consultas. El navegador conserva únicamente UUID y secreto de seguimiento de 256 bits; el servidor guarda su hash. No se guardan correo, descripción, motivos ni información financiera en localStorage. El secreto sí es una credencial limitada: quien acceda al perfil del navegador puede consultar el código, la fecha original y el estado general. La resolución se comunica exclusivamente al correo del expediente verificado. La verificación posterior del correo no amplía la credencial inicial. «Eliminar acceso local» quita el seguimiento de este perfil y conserva el expediente en el servidor. El módulo no carga analítica ni recursos externos; elimina el fragmento de verificación y usa no-referrer/no-store.

La recepción no consulta pedidos, usuarios ni mantenimiento; funciona igual para invitados y clientes. Pedido, comentario y motivo son opcionales. Solo se requiere correo. No se consulta existencia de un pedido hasta la gestión AAL2. Una recepción confirmada permite iniciar otra solicitud mediante confirmación explícita. Un resultado ambiguo conserva el UUID y nunca genera otro automáticamente. Tras recarga se consulta primero; no encontrarlo todavía no prueba que no pueda terminar llegando. Si se reenvía, deben usarse los mismos datos. La pérdida total del almacenamiento requiere atención por correo con el código o datos mínimos, buscando el caso antes de crear duplicados.

## SQL y permisos

Migración completa: `supabase/migrations/20261212180728_public_withdrawal.sql`.
Tablas privadas con RLS y sin permisos directos para PUBLIC, anon, authenticated o service_role:

- `withdrawal_requests`: recepción, identidad, estado, versión y enlace al pedido.
- `withdrawal_history`: auditoría inmutable por trigger.
- `withdrawal_financial_links`: enlaces inmutables a movimientos del PR14.
- `withdrawal_resolutions`: identidades administrativas anuladas; impide llegada tardía tras conciliación.
- `withdrawal_intake_voids`: identidades de recepción externa anuladas antes de una escritura tardía.
- `withdrawal_mail`: cola independiente con lease, contenido congelado y estados del proveedor.
- `withdrawal_limits`: contadores seudonimizados por HMAC; limpieza por lotes de antigüedad mayor a 48 horas al recibir nuevas solicitudes.

Las RPC de recepción, consulta, verificación y correo son exclusivas de service_role dentro de Edge. Nunca se proporciona esa clave al navegador. Seis de las catorce RPC del esquema público son administrativas y exigen la función `private.financial_admin()` ya instalada por PR14: autorización efectiva más AAL2, incluso para lecturas. Todas usan search_path vacío y nombres calificados. La migración no reemplaza funciones existentes ni cambia RLS, pagos, pedidos, stock, configuraciones o correos comerciales.

La mutación administrativa exige versión, UUID y motivo. Un mismo UUID con otro contenido se rechaza. La conciliación toma el mismo bloqueo transaccional que la acción: espera una escritura en curso o registra su anulación definitiva. Una lectura vacía no autoriza repetir con otro UUID. Solo los UUID pendientes, separados por usuario y solicitud, se persisten en el navegador. Los formularios y respuestas tardías quedan sujetos al usuario y generación de sesión, y una respuesta de otra selección no sustituye el detalle actual.

## Identidad y tratamiento

El enlace de correo expira a los siete días y solo puede verificar una vez. El hash se almacena; el token se deriva en memoria del worker mediante HMAC. Una caída del proveedor no borra la recepción. Si el enlace vence, ya fue consumido con respuesta perdida o falla el proveedor, el administrador puede registrar verificación asistida: respuesta efectivamente recibida desde el correo declarado, evidencia y confirmación explícita. No usar esa acción por mera coincidencia de un nombre ni como aprobación discrecional del derecho. Conservar fecha original y no exigir DNI/CBU por defecto.

Al vincular un pedido se exige correo verificado. Si difiere del contacto original, se requiere evidencia independiente documentada, proporcional al caso; no se envía información del pedido para que el solicitante la confirme. Una respuesta verificable desde el correo original o evidencia mínima de compra puede ser suficiente según el caso. No hay rechazo automático por no tener número de pedido, por personalización, impresión 3D, uso o plazo calculado por el software.

Estados de gestión: recibida, en tramitación, resuelta y cerrada. La identidad es independiente. Para cerrar se exige entrega de la resolución informada por el proveedor o comunicación alternativa acreditada de esa resolución. Un rebote posterior sigue visible. Las respuestas deben describir medidas concretas y vías de continuación; registrar una respuesta no demuestra por sí solo que se cumplió el derecho material.

## Finanzas y restitución

No se crea un segundo libro ni obligaciones automáticamente. La administración consulta el pedido y el circuito PR14, reconoce una obligación allí solo si corresponde y vincula el movimiento existente. Solo puede haber un vínculo vigente por movimiento. Ante un error, un administrador AAL2 identifica el movimiento y registra el motivo de desvinculación. Para corregir un pedido primero debe liberar sus vínculos financieros activos. El historial conserva cada asociación y desvinculación. Para solicitudes duplicadas, usar un caso principal, referenciarlo en la respuesta y no crear otra obligación por el mismo hecho. No existe deduplicación semántica automática entre dos obligaciones introducidas manualmente con identidades distintas: se mantienen las validaciones e idempotencia del circuito financiero y revisión humana de saldos.

La recepción del producto para inspección queda registrada, sin incrementar stock. Un pedido entregado conserva su historia; los reintegros se registran en PR14 después de realizarlos realmente por el canal bancario. Cancelaciones de pedidos no entregados siguen el mecanismo existente, nunca el formulario público.

## Correo y protección antispam

Se reutilizan los clientes HTTP/RPC y envío Resend existentes; no se modifican sus workers ni colas. Worker nuevo, secreto propio, sin programador instalado en esta tarea. Envío por lease y clave `withdrawal/<mail UUID>`, plantilla congelada sin token en la cola. El enlace se hidrata en memoria. No rotar la clave de tokens ni la URL del sitio mientras haya mensajes pendientes: alteraría el contenido bajo la misma clave idempotente.

Reintentos cada diez minutos; al superar veinte horas desde el primer intento pasa a atención manual, antes de exceder las 24 horas de retención idempotente del proveedor. La consulta de estado rota lotes y distingue aceptado, entregado y fallido. Se generan alertas a las 18 horas y avisos administrativos de pendientes/fallos; el panel calcula retraso sin depender de cron. Las alertas por correo dependen del mismo proveedor y NO sustituyen la revisión humana. La frecuencia, cobertura de atención y suplencia quedan pendientes de aprobación.

Honeypot, cuerpo máximo 8 KiB, textos limitados y contadores atómicos: 3 nuevas solicitudes por correo/hora y 20 por origen/hora. Reintentos de un mismo UUID no consumen cupo adicional. No hay CAPTCHA obligatorio ni dependencia de Turnstile para este derecho; no se modifica Turnstile del checkout. Un límite o error muestra alternativa, sin fingir aceptación. Los límites por IP requieren verificar que el gateway sobrescribe de forma confiable `x-forwarded-for`; CORS no autentica bots. No se afirma protección contra ataques distribuidos. Caducidad antispam por lotes oportunistas: sin nuevas recepciones no se ejecuta limpieza, aunque los buckets viejos no cuentan.

## Correcciones posteriores a la primera revisión

En el SHA `450aaa6` se reprodujo un caso de más de 24 horas resuelto o cerrado cuyo aviso había sido aceptado por el proveedor. El panel omitía el vencimiento y la cola omitía la alerta. La constancia consultada con la credencial inicial también podía incluir texto de resolución tras verificarse el correo.

El panel muestra por separado la comunicación del código, las medidas documentadas, la entrega de la resolución, la atención por otro canal y el cumplimiento material. El cómputo utiliza la recepción más antigua acreditada. Un cierre conserva las alertas aplicables, incluso ante un rebote posterior. La fecha de entrega usada en el cálculo corresponde a la primera observación del proveedor y puede ser posterior a la entrega efectiva.

Al incorporar un correo u otro canal autorizado, el administrador registra fecha original, referencia de origen, evidencia y motivo. El servidor registra por separado la fecha de incorporación y el operador. Ante una coincidencia revisa los expedientes antes de asociar el contacto o confirmar que se trata de una solicitud independiente. Se puede corregir con evidencia una relación equivocada entre expedientes conservando ambos códigos.

Dos pestañas coordinan la reserva del identificador antes de enviar. La conciliación administrativa usa el identificador original tras una respuesta incierta. Quitar el acceso local descarta la constancia y las respuestas pendientes en ese perfil. Alguien que ya haya copiado la credencial conserva acceso a la constancia mínima. Si el navegador impide coordinar el almacenamiento, el correo alternativo sigue disponible desde la página.

## Seguimiento de compromisos y evidencia

El filtro «Requieren atención» incluye expedientes cerrados con medidas pendientes, una restitución coordinada o saldo por devolver en el pedido asociado. La decisión justificada de que no corresponde otra acción material se distingue del expediente sin evaluar.

- `order_refund_pending` consulta `refund_due` de `private.checkout_financial_summary` del PR14 al leer el expediente. Un saldo positivo muestra la advertencia en todos los expedientes vinculados al pedido, incluso si procede de una cancelación, una transferencia tardía o un excedente. El aviso global por sí solo deja intactos los contadores de compromisos específicos.
- `refund_pending` indica una obligación atribuible al expediente. Requiere saldo positivo y al menos una autorización efectiva vinculada en un pedido vigente. Tras un reintegro parcial, la atribución automática requiere que todas las autorizaciones efectivas correspondan al expediente y que no haya excedente. PR14 registra los pagos salientes a nivel del pedido. Si hay varios orígenes posibles, Administración debe revisar la imputación. En pedidos cancelados el aviso financiero se presenta a nivel del pedido.
- El saldo cero despeja la alerta financiera al volver a consultar. Los compromisos materiales documentados mantienen su propio seguimiento. La constancia pública solo expone código, fecha y estado general.

Las primeras 24 horas se evalúan con la comunicación del código y la adopción de medidas. Registrar el cumplimiento de una medida deja las demás pendientes. Administración indica la fecha efectiva del hecho en la zona horaria mostrada por el formulario. La base asigna la fecha inmutable de incorporación. Una corrección requiere administrador AAL2, evidencia, motivo, versión e identidad de operación. Agrega una fila vinculada al registro original. La proyección utiliza la última corrección válida. PostgreSQL rechaza fechas futuras, anteriores a la recepción y secuencias incompatibles entre una medida y su cumplimiento o entre coordinación y recepción física.

En correo se usa la consulta por identificador del mensaje. Solo se guarda la categoría de evento o de incidencia necesaria. El último evento puede ocultar eventos intermedios. La entrega acredita recepción por el servidor destinatario; una apertura o clic no demuestra lectura personal. Una queja posterior requiere revisión y un rebote posterior sigue visible incluso en un caso cerrado. Un fallo de consulta conserva la evidencia anterior. Si se pierde la respuesta de envío, el mismo sobre y la misma clave protegen los reintentos dentro de la ventana prevista. Tras el límite se deriva a revisión manual. Antes de cualquier envío real se verifican las dos opciones de tracking desactivadas en el dominio. [Consulta del mensaje](https://resend.com/docs/api-reference/emails/retrieve-email) · [Estados del proveedor](https://resend.com/docs/dashboard/emails/manage-emails) · [Privacidad del dominio](https://resend.com/docs/dashboard/domains/tracking) · [Idempotencia](https://resend.com/docs/dashboard/emails/idempotency-keys).

## Evidencia aislada

| Comprobación | Resultado | Naturaleza |
|---|---:|---|
| `withdrawal-postgres17.test.mjs` | 61 casos | PostgreSQL 17.12 real, conexiones independientes, roles y claims sintéticos |
| `withdrawal-upgrade.test.mjs` | 19 casos | Esquema histórico local con PR14, rollback de DDL+historial y conservación de filas sintéticas |
| `withdrawal-edge.test.mjs` | 17 casos | Handlers reales, RPC y proveedor simulados |
| `withdrawal-browser.test.mjs` | 17 grupos | Chrome headless real, 1280 y 390 px, frontend real, RPC sintéticas, red externa bloqueada |
| Recepción externa en la interfaz | 3 casos | DOM y RPC sintéticos, incluido cierre de sesión con respuesta demorada |
| Workers de correo comerciales | 25 casos | HTTP/Resend simulado, sin envíos |
| `pnpm run test:checkout` | 154 casos + comprobación MFA | Regresiones existentes locales |
| `checkout-refunds-postgres17.test.mjs` | 80 casos | PostgreSQL real aislado con datos sintéticos |
| Sesiones y mantenimiento frontend | 22 casos | DOM/servicios simulados |

Los casos nuevos comprueban recepción sin pedido, tokens inválidos/vencidos/reutilizados, correo distinto, permisos/RLS/AAL, versiones, respuestas perdidas, dos conexiones simultáneas, conciliación bloqueante, rollback por fallo de auditoría, enlaces financieros sin mutaciones, correo caído, alertas, limitación y expiración antispam. Browser cubre doble clic, recarga, selección concurrente, cancelación sin RPC, cierre de sesión y privacidad del DOM. No se repitieron los módulos de Etapa C ajenos al cambio.

En el SHA `01a007f7` se reprodujo la omisión de un excedente de 200, una recepción de 500 tras cancelar y una nueva obligación de 300 luego de compensar la anterior. También se reprodujo la atribución del mismo saldo de 100 a dos expedientes. Esta revisión ejecutó `node tests/withdrawal-postgres17.test.mjs`, `node tests/withdrawal-upgrade.test.mjs` y `node tests/withdrawal-browser.test.mjs`. Los resultados locales están en `outputs/withdrawal-finance-pg.log`, `outputs/withdrawal-finance-upgrade.log` y `outputs/withdrawal-finance-browser.log`. Las filas de Edge, formulario de recepción y correo corresponden a la ronda anterior. Las pruebas de checkout, reintegros y sesiones de la revisión anterior se conservan como antecedente. Las regresiones de correo, checkout, reintegros y sesiones se registraron en `outputs/withdrawal-review-0.log` a `outputs/withdrawal-review-4.log`. Estos archivos quedan fuera de Git. Para reproducir los casos del módulo, ejecutar `pnpm run test:withdrawal` y `pnpm run test:withdrawal-browser`.

No se verificaron Auth/PostgREST/Edge desplegados, envío real, reputación del remitente, recepción en casillas, headers IP reales, lector de pantalla ni un sistema Supabase integral. PostgreSQL real no equivale a Supabase productivo; las pruebas locales no son checks de GitHub.

## Riesgos y decisiones previas a producción

1. Aprobar textos y cobertura de atención; horario declarado 9–14 lunes a sábado insuficiente para el mínimo del artículo 6 si la atención es exclusivamente electrónica. Falta área responsable.
2. Aprobar remitente verificado, programación del nuevo worker, monitorización humana y prueba real con casillas propias. No afirmar cumplimiento del plazo solo por tener una cola.
3. Definir y aprobar la retención de solicitudes y auditoría con asesoría. No implementada eliminación automática; los triggers impiden borrado desde el panel.
4. Validar en servicios reales los puntos descritos y los permisos sin usar datos de clientes. Revisar también privacidad del proveedor, no añadir seguimiento de aperturas/clics a los enlaces de verificación.
5. Sin nuevo contrato ni infraestructura adquirida. Consume llamadas Edge, almacenamiento PostgreSQL y cupo de correo del proveedor existente. Volumen, cuotas y eventuales costes dependen del plan real; no se verificaron ni contrataron ampliaciones. Dos mensajes iniciales más resolución y, si corresponde, alerta; consultas de entrega periódicas.

Ver [la validación integral pendiente](WITHDRAWAL_INTEGRATION_QA.md), `WITHDRAWAL_DEPLOYMENT.md` y `WITHDRAWAL_LEGAL_DRAFT.md`. El Draft está preparado para revisión de código, no para merge o despliegue inmediato.
