# Checkout comercial integrado con mantenimiento — preparación final

29/11/2026. PR #7. Main incorporado mediante merge normal: `91b951e783bd371058efd0aa201473ac1c5dacbd`. Head comercial previo: `12d7c275c4c019fa3070732dc71234d078cf123c`. No se realizaron operaciones sobre Supabase productivo.

## Resolución del merge inicial (evidencia histórica)

- `index.html`: conservar `turnstile-ui.js?v=checkout-maintenance1`, `supabase-sales.js?v=checkout-commercial1`, `checkout-ui.js?v=checkout-commercial1`, `checkout-commercial.js?v=launch2` y administrador `launch1`, cada uno una sola vez. Los contenidos de los recursos comerciales no cambiaron: no requieren otro identificador de caché.
- `package.json`: conservar los scripts comerciales y agregar `test:maintenance`.
- Las pruebas de mantenimiento ahora leen el checkout comercial del árbol integrado, no una revisión anterior del PR. El handler Edge anterior se toma del main productivo fijado arriba. Se agregó regresión para las inclusiones/cache y scripts combinados.
- Sin cambios en la migración comercial, handlers Edge, reglas de pagos/envíos, recuperación, analítica purchase o eliminación de importación automática respecto de 12d7c27. La barrera instalada se conserva byte a byte. `stageCMode: admin`.

## Pruebas del merge inicial (evidencia histórica)

- `pnpm run test:maintenance`: 19 pruebas Node aprobadas (DOM/RPC simulados), más 25 escenarios PostgreSQL 17.12 y 5 observaciones de bloqueos reales. Evidencia local no versionada: `outputs/pg17-qa/maintenance-NidKG3/result.json`.
- `pnpm run test:checkout`: 116 pruebas aprobadas y comprobación adicional MFA pending/AAL2.
- Chrome headless, perfil nuevo, servidor sintético en 127.0.0.1:4188: 9 comprobaciones aprobadas. Escritorio/390 px, transferencia, retiro, doble clic, comprobante tras recarga, límites Uber sintéticos, respuesta perdida, reintento estable y AAL1. Sin solicitudes externas ni errores JS. Evidencia: `outputs/checkout-browser-yPfguL/result.json`.
- El puerto 4177 estaba ocupado por un servidor con recursos antiguos. La guarda de hashes rechazó ese entorno antes de abrir el navegador. Se creó una instancia distinta con los mismos scripts y contenido actual; solo puerto/ruta del ejecutor temporal cambiaron. No se interfirió con el servidor anterior.
- PostgreSQL y locks son reales; Auth claims, PostgREST y Turnstile son simulados. Chrome es real contra datos/RPC sintéticos. No se validó el gateway productivo ni una compra real. No se repitieron suites ajenas de Etapa C ni las pruebas SQL comerciales independientes cuyos contratos no cambiaron.

La integración prueba: cierre espera pedidos admitidos; nuevas creaciones rechazan; reintentos recuperan una sola identidad; SQL comercial preserva el cierre; administración/consulta existentes siguen disponibles; rechazo AAL1/no administrador y reapertura explícita con versión. Se mantienen privacidad de retiro y separación de pago, acreditación y logística. Transferencia es obligatoria; Uber está apagado por defecto; nuevos envíos tradicionales se rechazan, conservando los envíos históricos.

## Antes del cierre: reducir la interrupción

1. Aprobar el SHA final de este PR y el plan completo. Mantener Draft hasta autorización de despliegue. Verificar main, head, checks y ausencia de cambios posteriores. Preparar artefacto Edge y SQL exactos, sin desplegar. Resolver localmente todos los conflictos antes de la ventana.
2. Preparar banco, titular, CBU de 22 dígitos, alias, contacto, instrucciones de transferencia y puntos de retiro. Para cada punto: nombre, descripción/instrucciones públicas, instrucciones/dirección privadas y decisión de habilitación. Revisar qué información debe ser pública. No guardar estos datos en Git ni usar fixtures QA.
3. Confirmar acceso del administrador con MFA y acceso del operador a despliegue/historial. Revisar configuración efectiva de Auth/PostgREST/Turnstile y secretos existentes mediante mecanismos autorizados sin extraer ni compartir claves. El gateway invitado requiere el contrato documentado de create-order y validación interna del usuario/token. No cambiar secretos ni usar claves de prueba en producción.
4. Actualizar el respaldo con todos los cambios legítimos recientes de pedidos; exportación coherente, cifrado, SHA-256, recuperación esencial y réplica verificada en D:. Conservar copias anteriores y exclusiones aceptadas. Los respaldos anteriores no representan las modificaciones hechas después. Las dos copias internas no son una copia externa desconectada.
5. Preparar verificaciones y contingencia; obtener autorización productiva independiente. Nada de esto requiere cerrar compras. Preparar primero estos elementos evita utilizar la ventana para investigación o datos comerciales faltantes.

## Ventana de despliegue — aún NO autorizada

1. Leer `admin_checkout_maintenance_status` mediante la sesión normal del administrador AAL2. Cerrar con `admin_set_checkout_maintenance(p_closed:true,p_expected_version:version_actual,p_reason:motivo,p_confirm_reopen:false)`. Releer en otra petición y exigir cerrado con la nueva versión. Confirmación de COMMIT implica drenaje de creaciones previamente admitidas; un timeout o respuesta perdida no lo demuestra. No forzar versiones ni repetir a ciegas.
2. El cierre NO congela pagos, ediciones administrativas ni automatizaciones. Coordinar que no se modifiquen pedidos/stock/configuración durante el snapshot y la migración; cualquier automatización o escritor que siga activo debe documentarse. No modificar cron/correos silenciosamente.
3. Obtener un nuevo respaldo después del cierre confirmado, incluyendo la barrera cerrada, y verificar/replicar en el segundo disco. Mantener intactas todas las modificaciones legítimas anteriores. No restaurar conteos ni datos históricos.
4. Desplegar exclusivamente la Edge Function comercial revisada. Comprobar versión y contrato efectivo de acceso invitado/registrado y Turnstile. Aún no publicar el frontend. Mantener cierre.
5. Aplicar exclusivamente `20261124145228_checkout_commercial_launch.sql` y registrar solo esa versión nueva de forma coordinada/transaccional. El número es anterior al mantenimiento ya instalado: NO usar db push/migration up general, renumerar ni reparar historia. Verificar predecesores, ausencia de instalación parcial, 48 entradas si permanecían las 47 esperadas, barrera siempre activa y cerrada, RLS/ACL/AAL2, tabla privada checkout_configuration_audit, triggers de auditoría y snapshot payment_instructions. El archivo comercial pendiente se amplió antes de su primera instalación: utilizar el SHA final aprobado, no el artefacto anterior. No reinterpretar pagos históricos.
6. Solo con Edge y SQL confirmados, integrar PR #7 mediante merge commit autorizado. El merge inicia Pages automáticamente: no adelantarlo. Esperar despliegue del SHA exacto; comprobar índices de caché y recursos, incluida corrección purchase y ausencia de importador antiguo.
7. Configurar únicamente datos bancarios y puntos aprobados mediante el panel AAL2. Mantener Uber deshabilitado y no habilitar transportistas tradicionales. La migración comienza sin datos comerciales aprobados; no reabrir hasta completar y releer la configuración. Distinguir públicas/privadas las instrucciones de retiro. Consultar en el panel AAL2 el historial de cada cambio aprobado, con actor, fecha, valores y versiones. No crear pedidos para comprobar snapshots sin autorización independiente.
8. Verificaciones sin nuevos pedidos: estado cerrado, consultas existentes, sesiones reales AAL2, permisos, catálogo/carrito/checkout, opciones de retiro y transferencia, recursos de Pages y logs. No generar una compra para comprobar rechazo sin autorización específica. Documentar lo que aún requiere prueba integral real.
9. Solicitar autorización independiente de reapertura y de compra controlada con producto, unidades, comprador, efecto en stock, pago y tratamiento posterior definidos. Reabrir usando AAL2, versión vigente y confirmación explícita. Esa apertura también admite otros clientes; no hay excepción exclusiva QA, service_role, bypass o desactivación del trigger. No declarar pago acreditado por crear el pedido ni por informar una transferencia. Un eventual nuevo cierre también debe estar autorizado.

La duración depende de los dos respaldos, el drenaje y Pages. Para minimizarla, dejar artefactos, configuración comercial, acceso MFA y decisiones listos antes del paso 1; durante cierre quedan solo snapshot final, instalación, despliegue, configuración aprobada y verificación. No prometer una duración fija ni reducir verificaciones para cumplirla.

## Contingencia y pendientes reales

Ante fallo: detener avance, conservar cierre, releer si una operación fue ambigua y registrar qué versiones quedaron instaladas. No reintentar escrituras automáticamente, quitar barrera ni restaurar un respaldo sobre actividad legítima. Revertir solo el frontend no revierte SQL/Edge; diseñar recuperación según el estado real y pedir autorización.

Pendientes para desplegar: autorización productiva, respaldo actualizado y replicado, datos comerciales aprobados, confirmación del contrato Auth/PostgREST/Turnstile real y verificaciones posteriores. La compra integral real queda para autorización específica. Sin deduplicación analítica de servidor: se conservan límites de almacenamiento/Web Locks documentados. Comprobante invitado depende de su almacenamiento de sesión; no se promete recuperación entre dispositivos. Los 27 PDF y las limitaciones de recuperación de plataforma siguen aceptados y no se amplía el respaldo.


## Corrección de seguridad comercial posterior al merge inicial

Esta sección sustituye las referencias de caché y la afirmación de SQL sin cambios de la integración inicial. El SQL comercial, aún no instalado, incorpora historial privado transaccional e instrucciones de pago inmutables. No se modifica ninguna de las 47 migraciones ya instaladas ni la barrera de mantenimiento.

Orden definitivo: mantenimiento ya instalado → cierre autorizado y drenaje → respaldo actualizado y réplica → Edge revisada → **únicamente `20261124145228_checkout_commercial_launch.sql` en su revisión final**, registro exclusivo de esa versión → frontend (`checkout-commercial.js?v=launch3`, administrador `launch2`) → configuración AAL2 auditada → verificaciones → autorización independiente de reapertura. No se agrega una segunda migración ni se necesita un backfill. No instalar la revisión anterior de la migración comercial seguida de esta: ante una instalación parcial/versión diferente, detenerse y diseñar una actualización específica.

El nuevo argumento opcional `p_transfer_instructions` mantiene las llamadas SQL anteriores de cinco argumentos, pero el formulario nuevo debe enviar los seis. La consulta del historial es nueva. Frontend nuevo con SQL previo no dispone de estas garantías: conservar cierre durante toda la transición, no efectuar rollback solo de frontend.

Cada pedido de tienda nuevo copia banco, titular, CBU, alias, contacto, instrucciones y versión desde la fila de configuración bloqueada en backend. Los pedidos anteriores no reciben datos bancarios retroactivos. Un pedido histórico sin contrato comercial sigue en su gestión anterior; un acuerdo de presupuesto sin snapshot muestra la ausencia de instrucciones originales y exige coordinación. No existe reasignación bancaria excepcional.

**Hallazgo histórico resuelto por PR #9 y PR #10:** respuesta tardía y privacidad de opiniones; consultar la actualización del 05/12 al final. Diagnóstico y evidencias: `CHECKOUT_COMMERCIAL_SECURITY_AND_PRIVACY_20261129.md`. El push de la rama no autoriza merge, cierre ni despliegue.


## Integración final de privacidad — 05/12/2026

Main incorporado mediante merge normal: 7e8568893b65243b1c1d45b8448b47c43894cc2e. PR #10 publicado en Pages; migración 20261130105010 registrada exclusivamente (48 migraciones). Mantenimiento permanece abierto, versión 1. No aplicar nuevamente mantenimiento ni privacidad durante el despliegue comercial.

Único conflicto: package.json, resuelto preservando ambas listas de scripts y las mismas dependencias. index.html se combinó automáticamente; conserva cachés comerciales y session-identity1/session-navigation1/mfa-sync1/community-privacy1/analytics-privacy1. No cambiaron supabase-sales, módulos comerciales, Edge create-order, migración comercial, Turnstile ni barrera de mantenimiento respecto del head comercial anterior.

Regresiones afectadas: 121 pruebas de checkout + MFA pending; 53 pruebas de privacidad, navegación, MFA, identidad, analítica y mantenimiento frontend; admin-mfa y community-stage-b aprobadas. DOM/Auth/RPC simulados, sin pedidos productivos. No repetir PostgreSQL comercial: contrato SQL sin cambios. La recuperación esencial del respaldo pre-PR10 sí utilizó PostgreSQL real aislado (21 comprobaciones; 1158 objetos coincidentes).

QA real de sesiones reutilizada: aislamiento bidireccional de perfiles, respuestas tardías, cambio de cuenta y carrito; MFA inmediato confirmado manualmente; cierre en pestaña duplicada confirmado con interfaz/SDK sin sesión y RPC administrativa rechazada 42501. No equivale a prueba integral de checkout ni aislamiento productivo de pedidos.

Secuencia comercial vigente: autorización independiente del SHA final y configuración; respaldo actualizado/replicado; cierre AAL2 y drenaje; nuevo snapshot con cierre confirmado; Edge; exclusivamente migración comercial 20261124145228; frontend; configuración bancaria y puntos de retiro aprobados; verificaciones; autorización independiente de reapertura y compra controlada. La reapertura permite clientes reales. Conservar cambios comerciales posteriores al respaldo, no restaurar conteos ni datos antiguos.

Preparar banco/titular/CBU/alias, contacto e instrucciones, puntos de retiro y qué información será pública/privada. Uber deshabilitado. Auth/PostgREST/Turnstile del flujo completo y compra controlada siguen pendientes. Contingencia: detenerse, identificar fase, conservar cierre si se autorizó; no rollback ni restauración automática. No basta revertir frontend para deshacer contratos SQL/Edge.
