# Reintegros administrativos — revisión local, 2026-12-08

Rama: fix/checkout-administrative-refunds. Base main: dff34980df6d34b91a159249dae9c65701a5fbb5. Preparado como Draft PR para revisión; bloqueado para integrar por los hallazgos al final. No se operó sobre pedidos ni bancos reales.

## Alcance y diseño

Registro administrativo de hechos, nunca ejecución bancaria. Limitado a pedidos de tienda con contrato private.order_commercial. Pedidos históricos sin contrato y presupuestos requieren conciliación específica: no se importan ni reinterpretan sus pagos. Los controles anteriores de presupuesto se preservan.

Nueva tabla privada checkout_financial_movements con RLS, sin permisos directos para roles API y trigger que rechaza UPDATE/DELETE. Cada movimiento conserva identidad UUID, importe, motivo, referencia bancaria, fecha del hecho, fecha de registro, administrador y versión. Referencias y motivos internos no aparecen en la proyección del cliente.

Tipos: received (transferencia ya verificada), authorized (importe adicional reconocido a devolver, no pagado), refunded (reintegro efectivamente realizado), compensation (anula el efecto contable de un registro erróneo, sin borrarlo). No se modifican estados, inventario, insumos, pedidos entregados, colas ni correos.

Las acreditaciones previas permanecen en sus importes y auditoría original. Nuevas recepciones incrementan el agregado acreditado de productos hasta el total; el exceso queda registrado aparte. Una compensación de recepción revierte su asignación y conserva los registros originales. Los reintegros no disminuyen el historial bruto de pagos.

Resumen:
- Recibido = acreditación histórica vigente + recepciones nuevas no asignadas al precio + acreditaciones de traslado existentes.
- Reintegrado = reintegros registrados, descontando únicamente registros compensados por error.
- Retenido = recibido menos reintegrado.
- Excedente = recibido por encima del total de productos y cotización de traslado registrada.
- Cancelado: pendiente de devolución = recibido menos reintegrado. Sin descuento automático de materiales.
- Otros estados, incluido Entregado: pendiente = devoluciones justificadas reconocidas + excedente - reintegrado, nunca negativo ni superior a fondos.
El excedente se suma a una decisión adicional sobre productos. Reconocer una devolución no implica pagarla. La cancelación mantiene una política conservadora de devolución de todos los fondos recibidos; no se modelan retenciones discrecionales.

## Seguridad e idempotencia

RPC admin_record_checkout_financial_movement exige administrador efectivo y JWT AAL2, motivo, fecha válida, importe decimal positivo y confirmación explícita. La confirmación es evidencia administrativa declarada: no puede probar por sí misma una transferencia bancaria.

Bloquea primero orders y luego order_commercial, igual que el circuito existente. Comparte su versión comercial para serializar pagos, reintegros y otras acciones. Un UUID repetido solo recupera el resultado si el contenido es idéntico; distinto contenido se rechaza. Una referencia completa de banco/fecha/operación no puede repetirse dentro de received o refunded, incluso con otro UUID/pedido. Requiere referencias realmente únicas; no impide que alguien registre dos veces el mismo hecho usando referencias diferentes ni detecta automáticamente pagos históricos carentes de referencia.

La UI retiene la identidad y el contenido del intento en memoria ante respuesta perdida. Relee sin repetir escrituras, permite reintento explícito idéntico y resolución explícita de intento ausente. Doble clic bloqueado. Conflictos nunca fuerzan versión ni reintentan automáticamente. Al cerrar sesión/cambiar identidad se borra la memoria sensible; tras cerrar/recargar el navegador se debe conciliar el historial/referencia antes de registrar de nuevo. No se guardan referencias privadas en almacenamiento persistente del navegador.

Compensaciones: completas, vinculadas a un movimiento nuevo, una sola vez; no permiten compensar otra compensación. Se comprueban nuevamente fondos, obligaciones y reintegros después de aplicarlas. Corregir un reintegro solo es válido si el registro original era erróneo; NO representa recuperar dinero enviado. Los errores en pagos anteriores a este circuito quedan fuera del panel nuevo y requieren una conciliación expresamente diseñada. Para reemplazar un registro compensado, usar una referencia completa con sufijo explícito de corrección y conservar el vínculo/documentación: la referencia original sigue reservada para prevenir duplicados.

## Cliente y privacidad

get_checkout_receipt conserva su identidad de función y autorización; se agrega un resumen financiero seguro. reconcile_checkout utiliza ese mismo contrato. La ubicación privada no se entrega al cliente tras Cancelado, aunque se hubiera liberado previamente; el administrador conserva el historial interno. Esto no puede borrar información ya vista o copiada. No se exponen referencias bancarias, actor, motivo interno ni timestamps administrativos innecesarios. Fechas e importes de movimientos sí se presentan al titular autorizado. El secreto del comprobante de invitado mantiene su protección existente.

## Pruebas ejecutadas

- pnpm run test:checkout: 147 aprobadas y comprobación adicional MFA. Incluye ocho regresiones DOM/RPC sintéticos del editor, respuestas ambiguas, doble clic, cierre de sesión, privacidad y compatibilidad de presupuestos.
- node tests/checkout-refunds-postgres17.test.mjs: 49 comprobaciones aprobadas (35 existentes + 14 nuevas). PostgreSQL 17.12 real, conexiones independientes y bloqueo observado. Migración/rollback, pagos posteriores a cancelación, excedentes, parciales sucesivos, total, entregados, validaciones, compensaciones, privacidad, permisos, replay idéntico, conflicto y reversión ante fallo de auditoría.
- node tests/checkout-refunds-upgrade.test.mjs: 14 aprobadas sobre esquema histórico reconstruido; datos anteriores intactos, RLS y rollback del instalador. Auth/Storage/Vault/Cron representados por dobles; HTTP rechazado. No es una restauración integral Supabase.
- Chrome headless aislado: 14 comprobaciones aprobadas; formulario y cancelación sin escritura en 1280 y 390 px, sin overflow ni solicitudes externas. Capturas outputs/checkout-browser-WGBB8V, inspección móvil realizada.
- Sintaxis JavaScript y git diff --check aprobados.

Estas son pruebas locales. Auth, PostgREST, Turnstile y banca no se validaron en vivo con la nueva implementación. No se enviaron correos. No se repitió la auditoría general de Etapa C.

## Normativa y faltante separado

Consulta oficial el 2026-12-08:
- Ley 24.240, art.34: diez días corridos desde entrega o celebración, lo último que ocurra; información clara, gastos de devolución del proveedor. https://www.argentina.gob.ar/normativa/nacional/ley-24240-638/actualizacion
- Código Civil y Comercial, arts.1110–1116: revocación, información y excepciones específicas para bienes conforme a especificaciones del consumidor o claramente personalizados. Imprimir en 3D o fabricar después de comprar no prueba por sí solo personalización. https://www.argentina.gob.ar/normativa/nacional/235975/texto
- Disposición 954/2025, arts.1 y 5: acceso destacado desde primer ingreso, sin registro previo, y código de solicitud por el mismo medio dentro de 24 horas. Sustituye la resolución 424/2020; no basar el diseño solo en esa norma anterior. https://www.argentina.gob.ar/normativa/nacional/norma-417152/texto
- Disposición 3/2026: admite pasos razonables exclusivamente para verificación de identidad y seguridad. No habilita imponer registro previo general. https://www.argentina.gob.ar/normativa/nacional/norma-423007/texto

No se encontró implementación del botón/formulario de arrepentimiento en los archivos versionados del frontend. Este panel financiero NO cumple por sí solo esa obligación ni recibe solicitudes públicas. Faltante a resolver antes de la apertura, con alcance y autorización independientes: acceso público claro, recepción identificable, acuse/código, canal de seguimiento y verificación razonable, información sobre derecho y condiciones. Debe revisarse la aplicación concreta de excepciones y garantías por defectos: una excepción al arrepentimiento no equivale a excluir todo reclamo. No se implementó un rechazo automático por producto 3D, por personalización ni un descuento por insumos consumidos. Recomendable validar textos y política con asesoría legal antes de publicar; no se emite certificación de cumplimiento integral.

## Instalación futura y contingencia (NO ejecutadas)

Migración incremental: 20261208013610_checkout_administrative_refunds.sql, creada con CLI oficial. No contiene BEGIN/COMMIT internos: el instalador debe ejecutar exclusivamente este archivo y su entrada de historial en UNA transacción, con comprobaciones previas y rollback transaccional si falla antes de confirmar. No usar db push general. No modifica migraciones históricas.

Antes: revisión independiente, respaldo actualizado/verificado/replicado, comprobar referencias, esquema, compras cerradas y Uber deshabilitado. Instalar backend antes del frontend; después verificar permisos y proyecciones mediante lecturas. Publicar frontend con ambos módulos cache refunds1 y pedir recarga administrativa. Los clientes antiguos conservan lectura/autorización; no muestran resumen financiero nuevo y podrían conservar controles de acreditación antiguos, por lo que no operar con pestañas administrativas antiguas durante la transición.

No requiere Edge ni cambios de correo. No reabrir compras para validar. No restaurar datos ni revertir automáticamente una migración ya confirmada; ante resultado ambiguo leer primero catálogo/historial. Una reversión del frontend ocultaría funciones financieras, pero no revierte movimientos ni constituye conciliación. La migración y cualquier prueba productiva requieren autorización independiente.

## Archivos
index.html; js/checkout-commercial.js; js/checkout-commercial-admin.js; supabase/migrations/20261208013610_checkout_administrative_refunds.sql; tests/checkout-commercial.test.mjs; tests/checkout-refunds-postgres17.test.mjs; tests/checkout-refunds-upgrade.test.mjs; tests/qa/checkout-browser.mjs; este informe.

## Revisión previa a publicación — 2026-12-08: BLOQUEADO PARA INTEGRAR

La autorización actual es preparar/publicar un Draft para revisión. No se cambiaron reglas financieras en esta ronda. Se incorporaron cuatro comprobaciones aisladas: dos verifican garantías y dos reproducen defectos/limitaciones. El resultado 53 comprobaciones NO significa ausencia de defectos.

### Fórmulas exactas de esta implementación
P=products_credited vigente; U=uber_credited; T=products_total; Q=coalesce(uber_quote,0).
Por cada recepción no compensada, monto M y asignación al precio L; E=SUM(M-L).
R (recibido)=P+U+E. F (reintegrado)=SUM(refunded no compensados). A (reconocido)=SUM(authorized no compensados).
N (neto retenido/fondos registrados disponibles para devolver)=R-F.
O (excedente)=MAX(R-T-Q,0).
Obligación bruta D=R si Cancelado; en otros estados D=A+O.
Pendiente B=MAX(D-F,0). Registrar un reintegro exige importe <=N e importe <=B. Tener fondos no significa que todo su importe sea una obligación reconocida, excepto la política conservadora de cancelación.
Los importes se basan en registros administrativos, no en una consulta bancaria. No deben denominarse fondos bancarios verificados automáticamente.

### Resultados de los doce puntos
1. La combinación habitual no duplica asignaciones: acreditación anterior 500 + recepción nueva 700 da R=1200, P=1000, E=200. No hay identificación retrospectiva de referencias en créditos antiguos; registrar otra vez el mismo hecho con la API nueva puede duplicarlo por error humano.
2. BLOQUEANTE reproducido: crédito anterior 500; recepción nueva 500 (asignada al precio); recepción posterior 200 (excedente); compensar la recepción de 500. Quedan R=700 y P=500, con T=1000: la vista/contrato comercial calcula 500 pendientes aunque los fondos registrados restantes son 700 (diferencia correcta: 300). No se reasignan los fondos remanentes. El resumen financiero es común al cliente/administrador, pero otros controles siguen utilizando P. Corregir antes de integrar mediante una fuente única de asignación comercial, conservando movimientos e historial y compatibilizando emisores anteriores. No corregido en esta ronda.
3. La RPC nueva rechaza reintegros superiores a fondos registrados o a obligación pendiente, con bloqueo transaccional. Esto no certifica que la evidencia bancaria administrativa sea verdadera.
4. N y B están separados en el resumen y en la validación. La UI muestra fondos recibidos, retenidos, reintegrados y pendiente; no asumir que retenido equivale a importe exigible al cliente.
5. Compensaciones rechazan fondos negativos, autorización superior a fondos y reintegros incompatibles. Compensar un reintegro erróneo incrementa el pendiente por definición: requiere comprobar que fue un error de registro, no intentar recuperar una transferencia real. El defecto de reasignación del punto 2 permanece.
6. La respuesta perdida en la misma sesión conserva UUID/payload y se concilia por lectura. Recarga/cierre pierde el UUID en memoria; referencia única evita el duplicado exacto aun con UUID nuevo. Sin referencia histórica o con referencias distintas no hay garantía absoluta. Operaciones antiguas no tienen estas referencias. Antes de una nueva captura después de reiniciar: consultar historial y banco.
7. La unicidad cruza pedidos por tipo recibido/reintegrado y lower(btrim(reference)). Se reprodujo rechazo entre pedidos con diferencias de mayúsculas/espacios externos. Brecha reproducida: dos espacios interiores frente a uno se aceptan como referencias diferentes. Proponer formato estructurado banco+fecha+identificador y normalización definida por servidor, sin eliminar signos significativos a ciegas. Revisar junto al punto 2 antes de integrar.
8. RLS habilitada; sin permisos directos de tabla para anon/authenticated/service_role. Funciones privadas sin EXECUTE de roles API; historia append-only por trigger. Owner/DBA conserva facultades administrativas de base; no se promete inmutabilidad frente al dueño de la base.
9. RPC nueva comprueba administrador efectivo y JWT AAL2 antes incluso del replay. Cliente recibe solo proyección financiera segura. No se validó la RPC nueva con Auth/PostgREST productivos.
10. APIs anteriores permanecen disponibles. Pagos originales y presupuesto conservan contrato; por ello también persisten valores brutos que no son necesariamente saldo neto tras reintegros. Revisar conjuntamente asignación y validaciones comerciales antes de declarar compatible para integrar. No se habilita Uber.
11. Migración sin BEGIN/COMMIT internos. Debe instalarse junto a su fila de historial dentro de una transacción única, conexión única, fallo inmediato y preflight. La prueba local confirma reversión de esquema y datos; el instalador productivo concreto todavía no fue ejecutado ni se simula haber registrado una migración real.
12. Backend primero con compras cerradas, luego frontend y recarga administrativa obligatoria. JavaScript anterior no muestra el resumen nuevo ni sus controles; podría usar acreditaciones antiguas. No operar financieramente desde pestañas anteriores durante transición. Detener instalación hasta resolver bloqueantes, sin ocultarlos bajo una recomendación operativa.

### Evidencia nueva y anterior
- Reejecutado pnpm run test:checkout: 147 + comprobación MFA aprobadas. outputs/refunds-pr-frontend.log.
- Reejecutado PostgreSQL17: 53 comprobaciones, incluidas DOS reproducciones de problemas conocidos (no equivalen a pruebas de corrección aprobadas). outputs/refunds-pr-review.log; outputs/pg17-qa/checkout-cDJVVT/result.json.
- Se conserva evidencia anterior de 14 comprobaciones del esquema histórico y 14 de Chrome aislado, sin cambios en sus componentes funcionales durante esta ronda.
- Main remoto sin avance: dff34980df6d34b91a159249dae9c65701a5fbb5.

### Corrección recomendada antes de pedir merge
Resolver asignación entre pagos históricos/nuevos y compensaciones con un único saldo comercial derivado; ampliar pruebas a recepción excedente seguida de compensación, pagos y devoluciones intercalados, API administrativa antigua y nueva, recarga y duplicación de referencias normalizadas. Definir si la idempotencia tras cierre debe persistir una identidad no sensible o apoyarse en una referencia canónica consultable. No cambiar ni reinterpretar pagos reales para adaptar el código.
La reversión de una instalación fallida antes del COMMIT es transaccional; después de COMMIT no realizar rollback automático ni borrar movimientos. Leer catálogo/historial para saber si se aplicó, preservar evidencia y preparar reparación autorizada. Revertir solo frontend no revierte contabilidad.

