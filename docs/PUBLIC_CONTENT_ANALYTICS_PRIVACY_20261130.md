# Privacidad de opiniones y analítica — preparación local del 30/11/2026

Rama `fix/public-content-analytics-privacy`, basada en main `5bf1d278fda7e05644d99bc30226baf15f520e1c`. No publicada. No se ejecutó esta migración en Supabase.

## Implementación

- Alias público explícito en `private.community_public_profiles`, independiente de `profiles.display_name`, email y metadatos de Auth. Sin backfill: hasta elegir alias se muestra «Cliente de Cúbica» en la proyección pública. No se reescriben opiniones existentes.
- RLS activado, sin acceso directo de anon/authenticated/service_role. RPC de lectura y guardado solo para el usuario autenticado actual, con versión esperada. La restricción de participación también impide cambiar alias. No se agregan privilegios de moderación.
- Formulario de alias separado del compositor: guardar no descarta una opinión pendiente; evita doble envío, concilia respuesta perdida por lectura y conserva el texto ante conflicto. Cambiar de sesión invalida resultados de la anterior.
- Advertencia visible para alias, opiniones, respuestas y ediciones. Backend normaliza Unicode/espacios y rechaza correos y teléfonos reconocibles. Validación común de contenido y trigger para inserciones/cambios de body; moderar un texto histórico sin editarlo continúa permitido.
- Se mantiene la moderación existente, propiedad de comentarios, idempotencia, límites de texto, términos prohibidos y autorización administrativa AAL2.
- Analítica: objetos planos de hasta 2 KiB, claves conocidas por evento, tipos y valores numéricos limitados, ID de sesión UUID y producto público existente cuando corresponde. Las claves desconocidas se rechazan en backend.
- El emisor deja de enviar URLs/referrer completos, nombres/categorías de productos y colores como texto libre. El producto sigue identificado por su ID; se conservan los conteos de vistas y el embudo.

| Evento | Metadatos permitidos |
|---|---|
| page_view | section: store, product, cart, checkout, login o home |
| product_view | Ninguno; product_id válido separado |
| add_to_cart | qty y price; product_id válido separado |
| checkout_started | items |
| purchase | order_number, total y units |

`purchase` sigue representando un pedido creado, no un pago acreditado. No hay deduplicación analítica nueva ni uso de estos eventos como fuente financiera. El código de creación, pagos, envíos, mantenimiento y stock no cambió.

## Migración y pruebas

Archivo creado mediante CLI Supabase 3.3.0: `supabase/migrations/20261130105010_public_content_analytics_privacy.sql`.

- 43 comprobaciones aprobadas sobre PostgreSQL portable 17.12 real: esquema predecesor, migración transaccional, registros históricos sintéticos intactos, RLS/permisos, alias propios/versiones, entradas inválidas y Unicode, opiniones/respuestas/ediciones, idempotencia, moderación AAL1/AAL2, métricas válidas y rechazo de metadatos indebidos.
- 5 pruebas del emisor real en VM con RPC simulada, incluidas exclusión de metadatos privados, métricas purchase intactas y error de analítica que no interrumpe la compra.
- 16 regresiones existentes de privacidad de sesiones aprobadas; 21 pruebas Node en conjunto.
- Regresión existente `community-stage-b.test.cjs`: aprobada. Solo se actualizó su expectativa del identificador de caché del script modificado.
- 12 comprobaciones Chrome local de handlers reales: alias separado de identidad privada; conservación del borrador; respuesta perdida; conflicto; doble clic; rechazo sin pérdida de texto; edición y respuesta; escritorio/390 px; cambio de cuenta con respuesta pendiente; backend anterior sin API de alias; logout. Sin red externa ni errores JS. Capturas inspeccionadas a 390 px.
- Sintaxis y git diff --check aprobados. No se repitieron las suites generales de Etapa C ni concurrencia SQL de pedidos, cuyos contratos no cambiaron.

Auth/claims y RPC del navegador son simulados. PostgreSQL, restricciones y RLS sí son reales. No es validación integral de PostgREST/Auth productivos. Los servicios de Cron/Vault/Storage del esquema de prueba son inertes y la función HTTP de prueba rechaza llamadas externas. No se usaron datos ni credenciales productivos.

Ejecutar `pnpm run test:public-privacy` y `pnpm run test:public-privacy-browser`. Requiere las dependencias fijadas del proyecto, el PostgreSQL portable revisado bajo `outputs/pg17-qa/pgsql/bin` y Chrome instalado para la prueba de navegador. En este equipo se reutilizaron dependencias/PG del checkout limpio mediante junctions locales ignoradas por Git; no se instalaron paquetes nuevos.

## Límites y revisión pendiente

- Detección de contactos deliberadamente incompleta: no garantiza reconocer domicilios, contactos ofuscados ni todos los formatos telefónicos; puede rechazar números largos legítimos. Incluye excepciones de fechas comunes y pruebas de medidas de impresión 3D.
- No se auditaron, eliminaron ni corrigieron opiniones/eventos históricos reales. Cualquier revisión o tratamiento de PII histórica requiere autorización específica. La migración no modifica esos registros.
- Alias históricos de cuenta dejan de utilizarse en opiniones públicas; los clientes deben elegir un alias explícito. Las opiniones legítimas conservan su contenido y moderación.
- Las métricas siguen siendo señales del navegador, no prueba financiera ni mecanismo antifraude. El rango numérico no puede demostrar que un valor refleje una compra real.
- No se ejecutó una prueba de concurrencia multisesión adicional para alias. Sí se comprobó rechazo real de versiones obsoletas en PostgreSQL.
- Revisar el diff y aprobar la rama antes de push/PR. No integrarla automáticamente en el PR #7 ni aplicar migraciones generales.

## Secuencia futura propuesta — no ejecutada

1. Revisar y aprobar SHA, respaldo y migración exacta. No aplicar ni reescribir migraciones anteriores.
2. Coordinar frontend y esta migración. El frontend nuevo puede desplegarse primero: la API analítica anterior admite sus metadatos reducidos; si faltan las RPC de alias, su edición queda deshabilitada y no se copia la identidad privada. La protección nueva del backend todavía no existe en ese intervalo.
3. Aplicar únicamente la migración aprobada y registrar su entrada, después de autorización productiva independiente. No requiere cerrar compras para el diseño actual, sujeto a revisión de locks/timeout en la ventana elegida.
4. Verificar alias/PII/analítica con cuentas y datos sintéticos autorizados. Recargar para habilitar el alias en pestañas abiertas antes de instalar sus RPC.
5. Las pestañas con emisores antiguos pueden recibir rechazo de metadata al instalar el backend estricto; esto puede perder eventos hasta recargarlas, pero no debe bloquear pedidos. No introducir aceptación general de JSON para ocultar esa incompatibilidad.
6. Si se detecta regresión, detener nuevas acciones y evaluar un arreglo compatible. No restaurar datos ni revertir automáticamente SQL.

## Ajuste final de navegación y sincronización MFA — 01/12/2026

Preparado sobre este PR, sin modificar SQL, RLS, mantenimiento ni contratos comerciales.

- Navegación: se registra el usuario observado en los eventos Auth; INITIAL_SESSION conserva los enlaces iniciales, SIGNED_IN solo vuelve a procesar navegación al establecer una identidad nueva. Reafirmaciones de la misma cuenta y TOKEN_REFRESHED conservan la sección. SIGNED_OUT reinicia la identidad observada. La barrera de privacidad sigue procesando todos los eventos.
- MFA: una regresión local reprodujo que la actualización explícita terminaba antes de aplicar la cola Auth cuando getSession quedaba invalidado por una transición. Ahora espera esa cola sin aplicar la respuesta obsoleta. El formulario comprueba la misma identidad administrativa, AAL2 y acceso permitido antes de anunciar éxito. No se concede acceso desde una bandera local nueva ni se sustituye la consulta backend.
- Este mecanismo explica una carrera compatible con lo informado, pero no demuestra por sí solo la causa exacta de aquella ejecución productiva. Falta confirmar el candidato mediante Auth/PostgREST reales y entrada manual del titular.
- Cachés: supabase-bridge.js usa session-navigation1; mfa-ui.js usa mfa-sync1.

Pruebas: 8 regresiones nuevas de navegación, 3 de sincronización explícita, 16 de privacidad, suites admin-mfa y mfa-pending-data, y 5 comprobaciones de mantenimiento frontend aprobadas. Se ejecutaron sintaxis y diff --check. Las regresiones usan servicios simulados; no se presentan como MFA productivo real. Se reutiliza la evidencia SQL anterior porque no cambió la migración.

Las comprobaciones reales ya aprobadas con test1/test2 conservan su alcance: perfiles propios, aislamiento bidireccional, logout, respuesta tardía real descartada, cambio de cuenta, carrito y restauración de valores sintéticos. No certifican aislamiento productivo de pedidos. La limpieza simultánea entre pestañas y la habilitación inmediata tras MFA del candidato requieren confirmación real adicional.

Se preparó una vista temporal local, excluida de Git, que sirve el candidato y permite Auth/MFA reales y lectura del propio perfil; bloquea consultas comerciales y escrituras ajenas a Auth. No usar OAuth/Google en ese origen local ni cambiar configuraciones de Auth para forzarlo. Sus bloqueos pueden mostrar avisos de datos no disponibles y no representan fallos de los módulos comerciales.

No integrar ni aplicar la migración hasta completar las comprobaciones obligatorias y actualizar, verificar y replicar el respaldo cifrado según la secuencia del PR. Mantener compras abiertas y PR #7 sin fusionar.

Verificación adicional del 02/12/2026: la cola Auth registra inmediatamente los eventos recibidos y difiere solamente su ejecución; la espera explícita incluye la transición MFA aunque aún no haya corrido el temporizador. Las 27 regresiones focalizadas y ambas suites MFA aprobaron. La vista local permite la ruta de login (comprobado con transporte simulado); un rechazo real de credenciales impidió aún completar MFA con el candidato. No se cambiaron contraseñas ni configuración Auth.

## Reanudación 2026-12-05: identidad residual después del cierre

Referencias remotas verificadas: main 5bf1d278fda7e05644d99bc30226baf15f520e1c; PR10 Draft 87ee827bffb2edfc2665f74f7ebdbe0481bbbbeb; PR7 Draft eca5ed295f28d0c9c5b3f9b9cd48f5eb25c3b1d0.

Defecto reproducido con DOM sintético: renderProfile retornaba con sesión nula sin borrar nombre, correo, proveedor, tipo de cuenta ni avatar. renderApp tampoco redirigía la sección privada visible. Corrección local: borrar estos elementos incluso ocultos y redirigir a login solo cuando desaparece la sesión en una sección privada. Conservar navegación pública y reafirmación de la misma sesión. Caché ui-shell: session-identity1.

Validación local: 42 pruebas Node (15 nuevas de limpieza/navegación, 27 existentes de privacidad/navegación/MFA), admin-mfa, mfa-pending-data y experience-ui aprobadas; sintaxis y diff --check correctos. DOM/Auth simulados; no prueban la sesión real entre pestañas.

Lectura productiva acotada: 47 migraciones, privacidad no instalada, mantenimiento abierto. admin_checkout_maintenance_status exige auth.uid, AAL2 y private.is_admin; anon no tiene EXECUTE. La prueba real desde la pestaña después del cierre está pendiente: vista local protegida permite únicamente esta RPC adicional de lectura, mostrando aceptación/error sin cuerpo de respuesta. No se considera un bloqueo del guard local como rechazo backend. No se extraen ni conservan tokens.

La publicación y actualización del respaldo quedan condicionadas al diagnóstico real y la comprobación visual pendiente. No se realizaron escrituras comerciales ni migraciones. Esta prueba no acredita revocación instantánea de tokens previamente copiados: Supabase mantiene su validez hasta expiración; comprueba las credenciales utilizadas por la pestaña tras el cierre.

### Cierre entre pestañas: comprobación real aprobada

El usuario confirmó la desaparición de identidad y la redirección al login. Captura del diagnóstico protegido: sesionInterfaz=false, sesionSDK=false, errorAuth=null; get_admin_mfa_status rechazado con 42501; admin_checkout_maintenance_status rechazado con 42501 (consultaAdministrativaAceptada=false); identidadVisualPresente=false, avatarPresente=false, perfilVisible=false. Son consultas reales de Auth/PostgREST desde la pestaña posterior al cierre, no respuestas simuladas ni QA_SCOPE_BLOCKED. La prueba acredita este cierre y el bloqueo de la consulta administrativa protegida, no una ejecución de todas las operaciones administrativas ni revocación de JWT previamente extraídos. No se crearon pedidos. La conservación del carrito y el rechazo de respuestas tardías reutilizan la evidencia previa, sin declararlos repetidos en esta captura.
