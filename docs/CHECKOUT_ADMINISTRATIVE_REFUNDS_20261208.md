# Reintegros administrativos — corrección del Draft PR #14
Fecha: 2026-12-09. Rama: fix/checkout-administrative-refunds.
Base revisada: dff34980df6d34b91a159249dae9c65701a5fbb5.
Reemplaza el diagnóstico y las fórmulas del commit 5f30af01e4475fa0e297fdd03d3da386aea0cb62.
Estado: preparado para nueva revisión independiente; NO autorizado para instalación.

## Alcance
Registro administrativo de hechos financieros; nunca operaciones bancarias. Solo pedidos de tienda con contrato order_commercial. Los presupuestos conservan su API y reglas anteriores; los pedidos históricos sin contrato no se importan ni reinterpretan. No cambia inventario, insumos, estado del pedido, correos, configuración, disponibilidad, Uber ni ningún pedido real.

La migración 20261208013610_checkout_administrative_refunds.sql sigue sin instalar. Por eso se corrige ese archivo del Draft, sin modificar ninguna migración instalada. No hay backfill: las acreditaciones históricas quedan intactas en sus columnas y auditoría.

## Resolución de los hallazgos
1. Una única función privada checkout_financial_summary calcula los saldos para comprobante, administrador y validaciones. Se eliminó la asignación incremental que quedaba incompleta al compensar. El caso obligatorio ahora exige R=700, asignado=700 y pendiente=300.
2. admin_checkout_order_action rechaza credit_products y credit_uber para tienda, aunque aún no exista un movimiento nuevo. Conserva presupuesto y demás acciones. Un trigger adicional impide cambiar las acreditaciones históricas de tienda, incluso desde una ejecución anterior que haya conservado el cuerpo viejo de la función. No basta ocultar botones.
3. Referencia estructurada: banco, identificador estable de cuenta receptora, fecha bancaria e identificador de operación. Servidor normaliza Unicode NFC, mayúsculas y secuencias de espacios usando pg_catalog.pg_c_utf8, sin depender de la configuración regional. Conserva puntuación y caracteres significativos. Rechaza claves desconocidas y fechas inválidas. Unicidad global por dirección received/refunded y referencia canónica; otro banco/cuenta constituye otro espacio de identificadores.
4. El navegador conserva únicamente UUID de intento bajo una clave con UUID de cuenta/pedido, sin importe, motivo, referencia ni token. Al recargar o cambiar sesión no reconstruye ni reenvía un payload financiero privado. Una lectura ausente devuelve unknown, no confirma fracaso.
5. La resolución explícita admin_resolve_checkout_financial_attempt comparte bloqueo transaccional por UUID con el registro. Espera si la escritura ya está en curso; devuelve recorded si confirmó. Si no, registra una resolución inmutable voided que impide que una solicitud demorada termine después. No borra ni revierte movimientos. No reintenta automáticamente.
6. Ambos historiales identifican movimientos compensados y reemplazos. La compensación se describe como corrección contable, no como transferencia real. La proyección del cliente excluye banco/referencia, motivo, actor, fecha administrativa y versión de movimientos.
7. KNOWN BLOCKER y KNOWN GAP se reemplazaron por aserciones de resolución. Ninguna prueba aprobada admite aquellos resultados defectuosos.

## Fórmulas definitivas
Todos los importes son registros administrativos en moneda ARS; no consultas a una entidad bancaria.

Variables:
- H = acreditación histórica de productos. U = acreditación histórica de traslado. No se incrementan ni reducen por movimientos nuevos.
- T = precio original de productos. Q = cotización vigente de traslado o cero.
- I = suma de recepciones nuevas no compensadas.
- F = suma de reintegros realizados no compensados.
- A = suma de devoluciones adicionales reconocidas sobre el precio de productos, no compensadas. No es una transferencia. A <= T.
- Los movimientos compensation no se suman como dinero: dejan sin efecto exactamente un registro anterior. No se compensan compensaciones.

Cálculo común:
- Fondos recibidos R = H + U + I.
- Fondos reintegrados F.
- Fondos netos retenidos N = R - F.
- Excedentes O = MAX(R - T - Q, 0).
- Obligación reconocida D = R si Cancelado; en otro estado D = A + O.
- Devolución pendiente B = MAX(D - F, 0).
- Precio exigible P = 0 si Cancelado; en otro estado P = T - A.
- Traslado exigible L = 0 si Cancelado; en otro estado L = Q.
- Fondos libres de obligación de devolución V = MAX(N - B, 0).
- Asignación al precio AP = MIN(P, MAX(V - MIN(U,L), 0)).
- Asignación al traslado AL = MIN(L, MAX(V - AP, 0)).
- Saldo comercial pendiente S = (P - AP) + (L - AL).

La reserva MIN(U,L) conserva el destino de acreditaciones históricas de traslado: no se reasignan como pago de productos. Los nuevos fondos cubren el precio remanente y luego el traslado cotizado. Cotización, aprobación y consentimiento Uber siguen siendo controles independientes.

Un reintegro exige importe positivo, <= N y <= B. Tener fondos disponibles N no equivale a reconocer que todo N deba devolverse. En una cancelación se reconoce devolver todo lo recibido, sin descuentos automáticos por materiales.

Después de cualquier movimiento, también compensación, la transacción rechaza N<0, A+O>R, A>T y, salvo Cancelado, F>D. Una compensación de reintegro erróneo puede restablecer B: corrige un error de registro, NO recupera dinero ya transferido. Una compensación de autorización que dejara reintegros sin obligación suficiente se rechaza.

Compatibilidad:
- Las columnas originales products_credited/uber_credited quedan como historia bancaria inmutable para tienda.
- El JSON del comprobante proyecta products_credited = AP+A para pedidos no cancelados (0 si cancelados), y uber_credited = AL. Son cobertura contractual, no bruto bancario. La UI nueva lo rotula expresamente y muestra R/F/N/AP/S/O/D/B.
- Las acciones antiguas que validan importes obtienen las mismas proyecciones desde checkout_financial_summary. Presupuestos usan sus valores anteriores.
- El reporte de transferencia del cliente consulta la cobertura derivada.
- Entregar un pedido de tienda con contrato y S>0 se rechaza también en un trigger, sin sustituir los controles de ciclo de vida. Un reintegro de un pedido ya Entregado conserva ese estado.
- Despachar Uber sigue requiriendo aprobación, preparación, cotización aceptada y cobertura de ambos componentes. No se habilita Uber.

Ejemplos verificados:
| Caso | R | F | A | AP | S | B |
|---|---:|---:|---:|---:|---:|---:|
| T=1000; H=500; recibir500; recibir200; compensar500 | 700 | 0 | 0 | 700 | 300 | 0 |
| T=1000; recibir1200; reintegrar100; recibir100; reconocer200 | 1300 | 100 | 200 | 800 | 0 | 400 |
| Caso anterior, reintegrar400 | 1300 | 500 | 200 | 800 | 0 | 0 |
| Cancelado con recepción400 y reintegro150 | 400 | 150 | 0 | 0 | 0 | 250 |

Reconocer/reintegrar una devolución justificada de un pedido entregado reduce el importe exigible: no genera automáticamente una nueva deuda del comprador.

## Referencias y reemplazos
Cada raíz bancaria es única entre pedidos. Una corrección de importe requiere:
1. Compensar el registro erróneo con motivo y confirmación.
2. Seleccionar el predecesor compensado en el formulario de reemplazo.
3. Mantener exactamente su referencia canónica original y dirección bancaria.
4. Registrar el importe corregido con una identidad nueva y vínculo replaces.

Solo se permite un sucesor de cada predecesor; se admiten cadenas auditables si también fue compensado el reemplazo anterior. Otro pedido, otro tipo, referencia distinta o predecesor vigente se rechazan. El original y su referencia nunca se borran. NO usar sufijos arbitrarios.

Limitaciones: los nombres alternativos de un mismo banco/cuenta no se deducen automáticamente; se debe usar siempre el mismo identificador estable. No se garantiza detectar un operador que declare referencias deliberadamente diferentes ni duplicados de pagos históricos sin referencia estructurada. No se incorpora conciliación bancaria automática.

## Idempotencia y sesiones
- Payload idéntico + UUID idéntico devuelve el movimiento ya registrado, incluso si la versión esperada quedó obsoleta. Otro contenido con ese UUID se rechaza.
- Escrituras usan bloqueo por UUID, luego pedido y contrato, en ese orden. Movimientos distintos sobre la misma versión compiten: solo uno confirma.
- Web Locks coordina pestañas del mismo perfil; el servidor sigue siendo la autoridad. Sin Web Locks o sin almacenamiento local operativo el formulario no inicia nuevas operaciones.
- El marker UUID se escribe antes de la RPC. El payload privado se mantiene solo en memoria y se limpia ante cambio/cierre de sesión.
- Al volver al navegador se consulta admin_checkout_financial_attempt. unknown conserva el marker. Solo recorded o voided permiten retirarlo.
- Resolver requiere AAL2 y confirmación explícita; no es una mera lectura, ni un reintegro, ni una cancelación del pedido. Su resultado perdido se concilia con la misma identidad.
- Un cierre/recarga no origina otra identidad automáticamente. Si el usuario borra el almacenamiento o usa otro dispositivo, debe revisar movimientos y referencias; no se promete recuperar un UUID local borrado.
- El cliente solo ve movimientos a través de la autorización original de get_checkout_receipt/reconcile_checkout. Una UUID administrativa no otorga acceso.

## Seguridad y atomicidad
RLS en ambas tablas nuevas; sin acceso directo para public/anon/authenticated/service_role. Funciones privadas sin EXECUTE de esos roles; RPC administrativas exigen auth.uid, administrador efectivo y JWT AAL2 antes de consultar o escribir. search_path cerrado. Movimientos y resoluciones append-only mediante triggers. El propietario de la base conserva facultades de administración; no se promete inmutabilidad frente a DBA.

Historial, versión, movimiento y auditoría se confirman o revierten juntos. Un fallo al insertar auditoría deshace el movimiento. Ninguna RPC financiera modifica inventario, estado, configuración o colas de correo. La ubicación privada se oculta al cliente después de cancelar; no puede retirar información ya vista o copiada.

## Evidencia local
- pnpm run test:checkout: 153 aprobadas + comprobación MFA.
- node tests/checkout-refunds-postgres17.test.mjs: 70 comprobaciones sobre PostgreSQL17.12 real, con conexiones independientes y bloqueos observados. Incluye ambas reproducciones corregidas, coexistencia antigua/nueva, asignación, reemplazos, compensaciones y referencias concurrentes, demoras, resolución antes/después del registro y rollback.
- node tests/checkout-refunds-upgrade.test.mjs: 17 comprobaciones sobre esquema histórico reconstruido. Comprueba RLS/MFA reales del SQL instalado, acreditación/reconciliación como authenticated AAL2, denegación AAL1/cliente/anon y conservación de pedido histórico. Simula conflicto en registro de historial: revierte funciones y tablas; prueba commit conjunto posterior.
- node --test tests/session-privacy.test.mjs tests/checkout-maintenance-frontend.test.mjs: 22 aprobadas. Cuatro pruebas antiguas fallaban también sobre main por no simular disponibilidad ni coordinación de confirmación y por cachés obsoletas. Se actualizaron solo esos dobles/expectativas; no la lógica productiva de mantenimiento.
- Chrome headless local, perfil nuevo, sin conexiones externas: 14 comprobaciones; formulario financiero y cancelación en 1280 y 390 px, sin desbordamiento, errores JS ni escritura simulada al cancelar.
- Sintaxis JS y git diff --check.

Logs locales no versionados: outputs/refunds-final-frontend.log, refunds-fixed-sql.log, refunds-fixed-upgrade.log, refunds-final-privacy.log, refunds-maintenance-baseline.log y refunds-final-browser.log. Capturas locales: outputs/checkout-browser-qRE5GD. Son datos sintéticos.

Estas pruebas NO son checks de GitHub. Concurrencia PostgreSQL es real; Auth SDK, PostgREST, Turnstile y RPC del navegador son dobles. El esquema completo reconstruido usa las funciones/políticas históricas con claims ficticios; no certifica una sesión Supabase productiva ni una devolución bancaria. No se ejecutó banca ni correo.

## Instalación transaccional futura — requiere autorización independiente
1. Revisión independiente del SHA final, main e historial. Verificar ausencia total de instalación previa de este Draft. Si aparece algún objeto o versión ya instalado, detenerse: NO adaptar datos ni reaplicar a ciegas.
2. Compras cerradas versión4 y Uber deshabilitado; respaldar, verificar recuperación esencial, replicar ambos discos y comparar SHA256. Pausar también las operaciones financieras administrativas durante la ventana.
3. Un solo instalador, conexión y transacción. Configurar fallo inmediato y tiempos máximos de bloqueo; tomar bloqueo de instalación y de escritura sobre orders y order_commercial, en ese orden. Revalidar MFA, PostgreSQL17 UTF8 con pg_catalog.pg_c_utf8 disponible, contratos/definiciones esperadas y versión anterior del historial.
4. Dentro del MISMO BEGIN: ejecutar exclusivamente el archivo SQL revisado; registrar version=20261208013610, name=checkout_administrative_refunds y su contenido exacto en supabase_migrations.schema_migrations; verificar objetos/permisos y que importes históricos no cambiaron; COMMIT único. El archivo NO contiene BEGIN/COMMIT internos. No db push general, repair, seeds ni otras migraciones.
5. No asumir cantidad histórica: comparar con el valor anterior verificado; si aún son51, resultado esperado52. NOTIFY pgrst se entrega al commit.
6. Backend primero. La API antigua queda bloqueada para nuevas acreditaciones de tienda durante la transición; consultas y presupuesto permanecen. Publicar frontend con ambas referencias refunds2, luego recarga administrativa obligatoria. No registrar nuevos hechos desde pestañas anteriores.
7. Verificaciones posteriores autorizadas de solo lectura: definición/ACL, RLS, triggers, MFA, saldos históricos, disponibilidad, Uber, configuración y recursos publicados. Una prueba financiera productiva separada requiere autorización y un hecho bancario real, nunca inventado.

Contingencia:
- Fallo antes de COMMIT: revertir esa transacción completa; la prueba local demuestra que fallo en la fila de historial también revierte funciones/tablas. No ejecutar partes sueltas.
- Resultado ambiguo al confirmar: reconectar y leer catálogo/historial/definiciones para determinar si TODO confirmó. No repetir automáticamente.
- Fallo después de COMMIT: mantener compras cerradas y suspender registros financieros; preservar movimientos y auditoría. Preparar reparación incremental autorizada.
- NO borrar movimientos, restaurar datos ni hacer rollback automático. Revertir solo frontend no restaura el circuito de acreditación anterior y puede ocultar información de reintegros.
- No necesita Edge Function, trabajador de correo ni cambios de Storage.

## Diferencias de archivos respecto de 5f30af01
index.html; js/checkout-commercial.js; js/checkout-commercial-admin.js; supabase/migrations/20261208013610_checkout_administrative_refunds.sql; tests/checkout-commercial.test.mjs; tests/checkout-maintenance-frontend.test.mjs; tests/checkout-refunds-postgres17.test.mjs; tests/checkout-refunds-upgrade.test.mjs; tests/qa/checkout-browser.mjs; este informe.

La propuesta separada de arrepentimiento ya incluida en el PR no cambia ni se implementa: docs/PROPOSAL_PUBLIC_WITHDRAWAL_20261208.md. Su faltante normativo sigue pendiente de autorización independiente. No se reabrió la auditoría legal ni se amplió el alcance.

Referencia técnica de normalización Unicode: https://www.postgresql.org/docs/17/collation.html (pg_c_utf8, mapeo simple Unicode y estabilidad dentro de la versión mayor).


## Corrección atómica adicional — 2026-12-10
Esta sección actualiza el procedimiento de reemplazo y la evidencia anterior. No cambia las fórmulas financieras.
Revisión de origen: d552712a4222dd44f4940d276088cfb4836664b7.

Reproducción real PostgreSQL: pedido1000, recepción1200, reintegro200. Compensar por separado1200 se rechaza porque dejaría fondos negativos. La prueba conserva ese rechazo y exige que no quede ningún cambio. Log: outputs/refund-atomic-reproduction.log.

Solución acotada: parámetro opcional p_atomic boolean DEFAULT false al final de admin_record_checkout_financial_movement. Los once argumentos anteriores siguen funcionando. No hay una segunda fórmula ni un nuevo circuito bancario.
- Para corregir un importe vigente, elegir el registro bancario original en el selector del panel e ingresar el importe correcto con evidencia/motivo y confirmación. Se rellena su referencia original.
- El conjunto usa el UUID persistente habitual, bloqueo por UUID/pedido/contrato y versión esperada. La compensación tiene un UUID interno; el reemplazo conserva el UUID del intento. Replay exige también el mismo modo atómico.
- Solo admite received/refunded, mismo pedido, mismo tipo, referencia canónica exacta y original vigente sin compensación ni sucesor. No cambia referencias ni corrige pagos históricos sin movimiento.
- Inserta compensación y reemplazo, valida los saldos finales con checkout_financial_summary e incrementa una sola vez la versión. Audita ambos movimientos; la primera auditoría enlaza UUID del conjunto, original y compensación.
- El estado intermedio no se confirma ni es visible a otras transacciones. Cualquier fallo de validación, referencia, versión o auditoría revierte ambas inserciones y su auditoría.
- Para un predecesor que ya fue compensado válidamente se conserva el reemplazo anterior no atómico.
- No se compensa un reintegro real para permitir la corrección de una recepción; no se modifica inventario ni estado del pedido.
- Consulta/resolución de resultados inciertos funciona con el UUID del reemplazo. Una resolución voided bloquea el conjunto tardío. Una respuesta perdida no genera otro UUID.

Resultado obligatorio comprobado:
R=1300; F=200; N=1100; AP=1000; S=0; B=100.
La compensación independiente sigue prohibida en el estado inválido. También se rechaza una corrección atómica cuyo saldo FINAL sea inválido: atomicidad no autoriza inventar importes.

### Referencia bancaria equivocada: fuera de la corrección de importe
El panel NO permite cambiar la referencia de un reemplazo. No usar sufijos, no registrar el hecho como una nueva recepción sin vínculo ni compensar reintegros reales.
Procedimiento seguro pendiente de autorización específica:
1. Conciliar el comprobante bancario y localizar el movimiento y su cadena; documentar el error privadamente.
2. Comprobar la referencia correcta contra todas las raíces bancarias existentes, incluso compensadas. Si ya existe, investigar el posible duplicado; no liberar la referencia ni forzar la escritura.
3. Diseñar una corrección específica, atómica y AAL2 que vincule explícitamente referencia errónea/correcta y conserve reservada la antigua. Debe adquirir los mismos bloqueos, reclamar la nueva referencia con unicidad global y registrar evidencia inmutable.
4. Hasta aprobar ese mecanismo, dejar el caso pendiente de conciliación administrativa; no intentar resolverlo con el formulario de corrección de importe ni editar/borrar historia.
Ese mecanismo distinto NO se implementó en esta tarea.

### Evidencia actual
- 80 comprobaciones PostgreSQL17.12: reproducción, resolución obligatoria, obligaciones reconocidas, resultado inválido, referencias equivocadas/otro pedido, MFA, fallo al auditar el segundo movimiento, reemplazos concurrentes y replay atómico concurrente. Incluye todas las regresiones anteriores.
- 154 pruebas checkout + MFA. Nueva regresión del handler: selección del original, confirmación cancelada sin RPC, payload atómico y reintento idéntico ante respuesta perdida.
- 17 de esquema histórico/instalación e historial transaccionales; 22 de privacidad/mantenimiento.
- 14 Chrome aislado: formularios escritorio/390px y cancelación sin RPC. No constituye una prueba del par SQL desde navegador con PostgREST real.
- Logs: outputs/refund-atomic-sql.log, refund-atomic-frontend.log, refund-atomic-upgrade.log, refund-atomic-privacy.log, refund-atomic-browser.log.
Auth/PostgREST/Turnstile siguen simulados; PostgreSQL/concurrencia sí son reales. No se efectuaron operaciones bancarias ni productivas.

Instalación: mismo archivo de migración aún no instalado, misma transacción única con su historial, mismo respaldo y preflight; actualizar permisos a la firma de doce argumentos y refrescar PostgREST al commit. Backend antes de frontend. Cache administrativa refunds-atomic1; módulo del cliente conserva refunds2 porque no cambió. No aplicar este Draft sobre una instalación previa experimental: detenerse y preparar actualización incremental específica.
Se mantienen íntegros el procedimiento de contingencia y las restricciones anteriores.
