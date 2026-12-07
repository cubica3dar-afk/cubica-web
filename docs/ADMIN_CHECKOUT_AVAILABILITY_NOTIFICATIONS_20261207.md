# Disponibilidad administrativa y notificaciones — 2026-12-07

Rama: fix/admin-checkout-availability. Base: 09be41506f6a8f9458ab790140ec36d978e1a402.
Preparado para integración mediante Draft PR. No cambia SQL ni Edge Functions.

## Interfaz
Sección al comienzo de Administración → Entregas, independiente de la carga del formulario bancario. Utiliza admin_checkout_maintenance_status y admin_set_checkout_maintenance existentes. Muestra abierto/cerrado/desconocido, versión y último motivo/fecha. Motivo obligatorio (1–500 caracteres). Cierre con una acción; reapertura requiere confirmación que advierte acceso para TODO EL PÚBLICO. La versión enviada es la leída, sin forzar conflictos. No hay apertura exclusiva de prueba.

Bloqueo contra doble clic; AAL2 y rol administrativo exigidos en UI y por backend existente. Respuestas obsoletas tras cambios de cuenta/sesión no repintan el componente. Las lecturas y transiciones no reconstruyen los formularios bancarios o de retiro. Ante conflicto o respuesta perdida relee, no repite escritura. Si falla la relectura, declara estado desconocido y exige Actualizar estado: NO afirma que compras estén cerradas. Ninguna reapertura automática ni TTL.

La RPC de estado solo entrega el último cambio; no existe RPC pública autorizada de historial de mantenimiento completo. Se muestra esta limitación y se conserva auditoría transaccional existente; no se otorgan accesos directos a la tabla privada ni se confunde su historial con el de configuración bancaria.

Referencia de caché: checkout-commercial-admin.js?v=maintenance-admin1.

## Pruebas
- pnpm run test:checkout: 139 pruebas aprobadas + comprobación MFA adicional.
- tests/checkout-maintenance-postgres17.test.mjs: 31 comprobaciones, PostgreSQL aislado y conexiones independientes. AAL1/AAL2, versiones, bloqueo/drenaje, concurrencia, auditoría, reversión, recuperación idempotente y conservación de datos.
- tests/order-emails.test.mjs y tests/delivery-emails.test.mjs: 23 pruebas sintéticas aprobadas, sin correos reales.
- Chrome headless local: 13 comprobaciones, escritorio 1280 y móvil 390 px; apertura/cierre/cancelación, formularios, privacidad y cero solicitudes externas. Capturas inspeccionadas. outputs/checkout-browser-i8bC7C.
- Sintaxis y git diff --check aprobados.
Auth/claims/PostgREST/Turnstile simulados en pruebas; concurrencia PostgreSQL real. No se probaron transiciones reales productivas. No se repitió auditoría general.

## Notificaciones: lecturas productivas
Edge order-emails versión 21 revisada. Envía mediante API Resend; remitente obtenido de ORDER_EMAIL_FROM. Los 27 payloads históricos enviados muestran Cúbica <pedidos@cubica3d.ar>. No se leyeron secretos actuales: evidencia histórica efectiva, no garantía de que una variable no pueda cambiar después.
Destinatario interno fijo en plantilla desplegada: pedidos@cubica3d.ar. Reply-to: contacto@cubica3d.ar. Customer y ready usan order.customer_email. Comparación agregada: 15/15 destinatarios históricos de customer/ready coinciden con el correo de su pedido. No se extrajeron correos de clientes.
12 customer, 12 internal y 3 ready, todos sent y con provider_id. Ninguno contiene cc/bcc. Evidencia de aceptación registrada por el worker; no prueba de entrega a bandeja, lectura, rebote o spam. No acceso al panel de Resend ni eventos de entrega del proveedor en esta revisión.

La creación encola customer/internal sin enviar HTTP dentro de su transacción. El worker reclama hasta tres trabajos con FOR UPDATE SKIP LOCKED, lease de cinco minutos y token de bloqueo. Conserva payload y usa Idempotency-Key cubica-order/{order_id}/{kind}/v1. Reintentos ante red, 429/5xx y conflicto concurrente reconocido; esperas exponenciales hasta 60 minutos. Diez intentos o antigüedad de 23 horas desde primer envío pasan a review; no deben reintentarse manualmente sin conciliación con proveedor. Idempotencia de correo separada de la del pedido: no equivale a entrega exactamente una vez garantizada.

## Compatibilidad y límites comerciales
Retiro y transferencia: plantillas reconocen pedido recibido y aclaran que no confirma pago. El correo no incorpora el snapshot bancario ni instrucciones privadas liberadas; el comprobante autenticado sigue siendo la fuente comercial. El enlace dirige a Mis pedidos; la prueba con cliente registrado evita depender de recuperación invitada por correo.
Uber: la plantilla antigua convierte charged_ars nulo en $0 y trata otros modos como envío, sin expresar aprobación/cotización pendiente. No modificar en esta tarea. Bloqueante para activar Uber, que permanece deshabilitado; no bloquea la prueba de retiro gratuito.

## Compra controlada propuesta, pendiente de autorización
Antes de abrir, el usuario debe confirmar que controla el correo exacto de la cuenta compradora, pedidos@cubica3d.ar y los reenvíos/alias de esa casilla. Revisar también destino de respuestas a contacto@cubica3d.ar. No iniciar si existen destinatarios/reenvíos internos no autorizados. Esa titularidad no se deduce del código ni de los registros de envío.
Usar perfiles de navegador separados para administrador AAL2 y comprador; resolver intento previo por lectura; registrar precio/stock/estado inicial. Tras revisión y despliegue autorizados del control, usuario abre con motivo y advertencia, confirma un pedido de retiro una sola vez y cierra inmediatamente aun si respuesta ambigua. La apertura admite terceros. Los correos automáticos al comprador controlado y casilla interna deben quedar expresamente aceptados antes de esta prueba. No ejecutar worker, tocar cron, purgar/reintentar colas ni forzar estados para disparar correo de pedido listo.
Verificar pedido único, reserva de stock, comprobante, pago pendiente, auditoría y aislamiento. Revisar cola/ID del proveedor y recepción en las casillas controladas; no simular acreditación ni marcar preparado/entregado sin hechos reales.

## Integración futura
No requiere migración, nueva RPC ni despliegue Edge. Revisar diff y SHA, publicar Draft PR solo con autorización, desplegar frontend manteniendo cierre y Uber deshabilitado. Verificar carga de estado real sin pulsar cambios. Apertura/cierre productivos, compra y acreditaciones requieren sus autorizaciones. Ante error, leer estado y detenerse; no restaurar, reabrir ni repetir automáticamente.


## Revisión previa al Draft PR
Main remoto confirmado en 09be41506f6a8f9458ab790140ec36d978e1a402. Diff revisado: seis archivos, sin credenciales, información privada de clientes ni artefactos temporales. Los datos de QA son sintéticos. Se repitieron 139 pruebas focalizadas y comprobación MFA adicional; sintaxis y diff check aprobados. Se reutilizan las 31 comprobaciones PostgreSQL, 23 de correo y 13 de navegador ya aprobadas: sus componentes no cambiaron después de esa validación.
La RPC de cierre existente y la barrera SQL no se modifican ni se eliminan: el mecanismo administrativo independiente de cierre sigue siendo compatible. No se ejecutó un cierre productivo para verificarlo. El componente de mantenimiento se monta separado de la configuración bancaria, por lo que un fallo de esta no elimina el control de cierre.
No hay workflows versionados. Pages publica main según la configuración previamente verificada; el push de esta rama y el Draft PR no modifican main ni solicitan despliegues.

## Pendientes independientes, fuera del PR
1. Historial completo de aperturas y cierres desde Administración: requiere evaluar una consulta segura; no implementado.
2. Notificaciones Uber que convierten cotización pendiente en $0: corregir antes de habilitar Uber; no implementado.

## Despliegue y contingencia
Con autorización posterior, comprobar SHA/main, convertir Draft a Ready y fusionar; verificar Pages, referencia maintenance-admin1 y lectura administrativa AAL2 del estado sin activar botones. No aplicar migraciones ni desplegar Edge. Mantener compras cerradas y Uber deshabilitado. Si falla la UI, no asumir que el estado cambió: consultar mediante la RPC administrativa existente y usar el mecanismo independiente autorizado de cierre si fuera necesario. No reabrir, repetir mutaciones ambiguas ni revertir automáticamente. Cualquier reversión de frontend requiere autorización; no afecta ni sustituye la barrera SQL.
