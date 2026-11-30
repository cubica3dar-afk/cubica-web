# Seguridad comercial y protección de datos — 29/11/2026

## Alcance y estado

Base productiva: `91b951e783bd371058efd0aa201473ac1c5dacbd`. Head previo PR #7: `a6d4382df92eacee842b308fdefcdc3d7e2b2c41`. Correcciones locales en la misma rama; mantener Draft. No se ejecutaron SQL de escritura, migraciones, compras, cambios comerciales, Storage, Edge ni despliegues productivos. Se consultaron exclusivamente metadatos de permisos/funciones y GET públicos de lectura.

## Correcciones implementadas

- Tabla privada `checkout_configuration_audit`, RLS y sin permisos directos para anon/authenticated, incluida su secuencia. Triggers de configuración y puntos registran identidad administrativa, fecha, objeto, creación/actualización, valores completos anteriores/nuevos y versiones. Un fallo del registro revierte la modificación. Sin RPC para editar/eliminar historial. El operador privilegiado de base continúa siendo de confianza; no es un registro inviolable frente al dueño de la base.
- Consulta `admin_checkout_configuration_history`, administrador real + AAL2, límite 1–50, paginación por ID y filtros de configuración/tipo. Interfaz privada con páginas de 25, detalle escapado, fecha Buenos Aires y separación respecto de los formularios editables. Cambiar filtros o página no reconstruye esos formularios. Cambio de sesión invalida respuestas pendientes de este historial.
- Instrucciones de transferencia configurables, incluidas en auditoría. Banco/contacto/instrucciones/versionado se copian en `private.order_commercial.payment_instructions` dentro de la transacción de creación, desde configuración del servidor bajo `FOR SHARE`. Valores enviados por el navegador no determinan la copia. Un trigger impide reemplazarla posteriormente. Las acciones de pago/logística no la cambian.
- Comprobante y conciliación usan exclusivamente la copia. No consultan el banco vigente para rellenar pedidos anteriores. Recuperar idempotentemente no cambia el pedido ni la cuenta original.
- Modificación de la migración comercial **pendiente y nunca instalada** `20261124145228_checkout_commercial_launch.sql`; no se reescriben migraciones instaladas. Uber continúa deshabilitado por defecto; límite 20.000/CABA sin cambios. `stageCMode: admin`.

## Históricos y despliegue

No hay actualización masiva de filas históricas ni inventamos bancos anteriores. Los pedidos sin contrato comercial siguen por la gestión histórica. Los presupuestos históricos a los que se registra un acuerdo no reciben un banco actual retroactivo: snapshot nulo y mensaje de coordinación antes de transferir. No se incluye reasignación excepcional de cuenta.

Secuencia completa en `CHECKOUT_FINAL_DEPLOYMENT_20261129.md`: respaldo y réplica actualizados, cierre AAL2/drenaje, respaldo con cierre confirmado, Edge, una migración comercial revisada con registro exclusivo, frontend, configuración aprobada y auditada, verificaciones y autorización de reapertura. No aplicación general de migraciones ni rollback automático. Las modificaciones legítimas recientes de pedidos deben entrar en el nuevo respaldo.

## Verificaciones ejecutadas sobre este cambio

- 120 pruebas focalizadas Node (`test:checkout`) y comprobación adicional MFA. Incluyen cuatro nuevas regresiones de snapshot/escape/ausencia de fallback, historial y formularios, respuesta tardía tras logout del historial y confirmación de guardado de instrucciones.
- 31 comprobaciones PostgreSQL 17.12 (`test:checkout-postgres`), 12 nuevas: A→B, recibos/reconciliación/replay, auditoría completa, versión obsoleta, rollback por auditoría fallida, filtros/paginación, AAL1/no administrador, permisos directos, otro cliente, históricos y tres carreras reales entre cambio bancario y creación. Se observaron bloqueos con conexiones independientes y `pg_blocking_pids`; no son pruebas secuenciales presentadas como concurrencia.
- 13 comprobaciones de actualización (`test:checkout-upgrade`) sobre 22 archivos predecesores con dependencias de plataforma sintéticas: instalación, rollback, reintento rechazado, datos históricos, RLS/ACL, wrappers reales y aislamiento de clientes. Una comprobación es un diagnóstico que **reproduce una limitación** de Opiniones, no certifica protección de PII en texto libre.
- Integración mantenimiento: 19 pruebas Node y 30 comprobaciones PostgreSQL (25 escenarios + 5 observaciones de bloqueos), con los handlers antiguo/nuevo y SQL comercial actual. Creaciones cerradas rechazan; recuperaciones existentes funcionan; no se cambia la barrera.
- 11 pruebas Chrome headless reales contra servidor local sintético, red externa bloqueada: checkout, recuperación, doble clic, AAL1, historial, formularios, paginación y ancho 390/escritorio. Capturas inspeccionadas; sin desbordamiento ni errores JS/solicitudes externas. Auth/RPC/Turnstile del navegador son simulados.
- Sintaxis y diff revisados. No se repitieron suites de Etapa C ajenas al alcance. Estas evidencias son locales, **no checks de GitHub**. No equivalen a una compra integral con Auth/PostgREST/Turnstile productivos.

Evidencias locales ignoradas por Git: `outputs/security-commercial-*.log`, `outputs/pg17-qa/checkout-16T9YK/result.json`, `outputs/pg17-qa/upgrade-Wqo77H/result.json`, `outputs/pg17-qa/maintenance-Oz4fy3/result.json`, `outputs/checkout-browser-ZF9c3P/result.json`.

## Privacidad: comprobado y límites

### Repositorio e historial / Pages

Se actualizaron referencias de origin y analizaron 211 commits alcanzables y 737 blobs únicos (13,2 MB), incluido texto extraído del PDF de ejemplo. No se detectaron claves service_role/secret, claves privadas, tokens GitHub ni respaldos de clientes. Las coincidencias no clasificadas de correos se revisaron sin publicarlas: placeholders de formulario, credenciales de demostración del antiguo frontend local y un falso positivo en bytes JPEG. Las credenciales demo históricas no son claves de Supabase; el flujo actual usa Auth real. El único PDF versionado es el ejemplo de presupuesto; no se incorporaron PDF privados ni respaldos.

La portada publicada y sus 25 scripts del mismo origen coinciden con `origin/main`; HTTP 200. Esto conecta la revisión del código con lo servido por Pages. La auditoría no garantiza ausencia absoluta de PII: no se exportó una lista de clientes reales para comparar, no se hizo OCR exhaustivo de imágenes, no se revisaron objetos remotos inaccesibles/borrados, forks, cachés ajenas ni artefactos históricos de Pages. No se publican coincidencias personales ni claves en evidencias.

### Acceso directo y administración

Ocho GET anónimos productivos, sin pedir filas personales (`limit=0` cuando corresponde), rechazados con HTTP 401 / 42501: orders, profiles, order_items, quotes, quote_versions, analytics_events, get_customer_orders y get_admin_orders. No se enviaron peticiones de creación o mutación.

Metadatos actuales confirman RLS, propiedad por auth.uid(), permisos privados y `private.is_admin()` basado en rol almacenado en profiles más AAL2; enforcement activo. get_customer_orders filtra por titular. Pruebas locales con roles reales y JWT/claims sintéticos verifican que otro cliente no lee datos ni altera registros: una actualización puede afectar cero filas por RLS sin devolver error; se confirmó contenido intacto. Admin AAL1 rechaza, AAL2 autoriza. No se iniciaron dos sesiones reales de clientes en producción ni se probaron escrituras reales mediante PostgREST.

### Hallazgo P1: respuesta de pedidos tardía después de logout

`supabase-sales.js`, `loadSalesFromSupabase()` y `loadCustomerOrdersFromSupabase()`, comprueban sesión antes del await pero no vuelven a validar identidad/permisos antes de escribir `orders` y `localStorage`. Reproducción DOM/RPC sintética sobre origin/main y la rama: iniciar lectura administrativa, cerrar sesión, completar respuesta → los pedidos reaparecen en memoria y caché local. Evidencia `outputs/privacy-late-sales-response.json` (sin PII).

Impacto: exposición de información personal en un navegador compartido; no es lectura remota anónima ni bypass de RLS. Corrección mínima propuesta: invalidación por generación/identidad en cada transición de sesión, comprobar AAL2 antes de aceptar respuesta administrativa, descartar respuestas antiguas y evitar persistir caché personal compartida; probar logout, cambio de cuenta y pérdida de AAL2. Revisar el archivo legacy local sin borrarlo automáticamente. **No corregido en este cambio; requiere autorización separada y bloquea recomendar el despliegue.**

### Hallazgo P1: opiniones y nombres visibles no garantizan ausencia de PII

La respuesta pública no incluye email/teléfono/dirección de pedidos o perfiles como campos. `community_identity` oculta nombres con @, pero deja pasar un teléfono como nombre; `validate_community_body` limita longitud/enlaces/términos y devuelve el texto restante. Se reprodujo con teléfono/dirección exclusivamente ficticios. Las opiniones podrían exponer datos que alguien escriba deliberadamente o por error. No se inspeccionaron contenidos reales para afirmar que exista una exposición activa.

Propuesta mínima independiente: aviso claro antes de publicar, reglas backend para teléfonos/correos evidentes y revisión/moderación cuando se detecten; política explícita sobre nombres públicos. Ninguna regex garantiza reconocer todas las direcciones o datos personales. No se modifica Comunidad en este PR de seguridad comercial.

### Analítica, logs, comprobantes y terceros

El cliente de analítica envía a Supabase eventos y métricas; purchase conserva order_number/total/units, sin correo, teléfono, dirección ni token de comprobante. No se encontró integración GA/Meta/Hotjar/Sentry en los recursos revisados. RPC track_public_event acepta metadata arbitraria: falta una lista permitida y límites de contenido en backend; riesgo de almacenamiento innecesario/abuso, aunque lectura solo administrativa. Mejora P2 independiente, no fuga demostrada a terceros.

create-order devuelve códigos controlados sin propagar el cuerpo completo ni errores privados. Workers de correo registran códigos de error; otros adaptadores muestran objetos de error en consola. No se inspeccionó el contenido histórico de logs ni retención de proveedores, por lo que no se certifica que jamás contuvieron PII. El sitio usa proveedores necesarios (Supabase, Cloudflare, CDN y servicios de Auth; workers de correo preparados para Resend). Esto no es una garantía de ausencia total de procesamiento por terceros.

La capacidad de comprobante invitado queda en sessionStorage, no en URL ni analítica; permite acceso a quien la posea. Pendientes ambiguos conservan el payload necesario para reintentar exactamente: contiene datos sintéticos en QA y contendrá datos del comprador en uso real. Scripts del mismo origen/extensiones/equipo compartido siguen dentro del riesgo del navegador. Al confirmar se reduce el estado; no se promete aislamiento frente a código comprometido o dispositivos compartidos.

## Decisión

Correcciones comerciales verificadas y aptas para revisión en Draft. **No recomendar despliegue todavía**: resolver la carrera de sesión/caché y acordar el tratamiento de datos personales en opiniones. Después siguen autorización productiva, respaldo actualizado, datos comerciales aprobados y validación real Auth/PostgREST/Turnstile. Producción no fue modificada; compras no fueron cerradas.
