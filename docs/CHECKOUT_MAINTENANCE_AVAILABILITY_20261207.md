# Checkout durante mantenimiento — 2026-12-07

Rama local: fix/checkout-maintenance-availability. Base: d7ed047c61dd83a84a08ffe95e7d4c32fea19cd3.
Sin publicación ni escrituras productivas. No cambia Edge, barrera transaccional, configuración comercial, MFA, RLS ni idempotencia.

## Contrato y comportamiento
Migración incremental 20261207034016_checkout_public_availability.sql: RPC get_checkout_availability() devuelve solamente boolean. No devuelve versión, razón, actor, fecha, credenciales ni datos comerciales. SECURITY DEFINER con search_path vacío; EXECUTE limitado a anon/authenticated, sin acceso directo a tabla privada. Singleton ausente devuelve false. La aprobación bancaria sigue separada en get_checkout_options().

Frontend consulta al montar, al recuperar foco/página, cada 30 segundos mientras checkout está visible y antes de enviar. Desconocimiento/error/RPC ausente bloquea envíos, pero no consultas. El estado es orientativo: la barrera SQL sigue siendo la autoridad ante cierres simultáneos y pestañas antiguas. Se conserva el formulario sin reconstruirlo. El aviso usa los estilos existentes junto a Confirmar pedido; no cambia CSS.

Un código explícito order_checkout_maintenance mantiene identidad/capacidad/payload/carrito y consulta si ya existe un pedido asociado. Si existe, muestra el comprobante. Si la consulta falla, mantiene el intento para volver a consultar: el rechazo corresponde a esa solicitud, no prueba que todos los envíos previos hayan fallado. Otros 503/red siguen siendo ambiguos. Reapertura no reenvía automáticamente. No hay excepción para cuentas de prueba.

## Evidencia local
- pnpm run test:checkout: 131 pruebas aprobadas y comprobación MFA adicional.
- node tests/checkout-maintenance-postgres17.test.mjs: 31 comprobaciones, PostgreSQL 17 aislado, 22 predecesoras, conexiones independientes y bloqueos reales. Incluye cierre concurrente, drenaje, recuperación, versiones, AAL1/AAL2, conservación de filas y nuevo contrato público sin permisos sobre tabla.
- node tests/qa/checkout-browser.mjs: 12 comprobaciones con Chrome headless, perfil nuevo y red externa bloqueada. Escritorio 1280 px y móvil 390 px; capturas y ausencia de desbordamiento horizontal. Pedido, Auth, RPC, Turnstile y datos simulados.
- Sintaxis y git diff --check.
- Artefactos ignorados: outputs/maintenance-checkout-regression.log, outputs/maintenance-browser.log, outputs/checkout-browser-8Q5vnu, outputs/pg17-qa/maintenance-sN5355.

Limitaciones: no prueba integral de Supabase/Auth/PostgREST/Turnstile reales, ni pedidos productivos. PostgreSQL usa claims y adaptadores simulados; sus transacciones y concurrencia son reales. No se repitió la suite general de Etapa C. El estado visible puede demorar hasta la siguiente consulta; antes de enviar se vuelve a consultar y la base impide eludir el cierre. Una apertura normal admite terceros.

## Despliegue propuesto, requiere autorización
1. Revisar SHA/diff, estado cerrado y Uber apagado. Actualizar respaldo cifrado, verificar recuperación esencial y réplica SHA-256 en segundo disco, conservando exclusiones aceptadas.
2. Instalar exclusivamente la nueva migración y registrar historial atómicamente: diferir su COMMIT final hasta insertar la entrada, como en PR11. No anidar el COMMIT interno ni usar db push general. Esperar 50→51 solamente si historial sigue en 50.
3. Verificar lectura boolean false como anon y cliente, permisos, ausencia de metadatos y barrera cerrada. No crear pedidos.
4. Publicar frontend autorizado con cache busting maintenance-availability1. No requiere desplegar Edge. Backend primero: el frontend nuevo sin RPC falla cerrado; frontend antiguo sigue protegido por la barrera aunque conserve su aviso anterior.
5. Verificar confirmación deshabilitada, aviso y recuperación sin reenviar pedidos. Reapertura requiere autorización independiente.

Contingencia: fallo antes de COMMIT exige lectura independiente de rollback e historial; resultado ambiguo no se reintenta a ciegas. Después de COMMIT, mantener cierre y diagnosticar. No rollback automático, no desactivar barrera. Revertir frontend no revierte SQL; la RPC nueva es aditiva y puede permanecer sin uso.

## Revisión previa a Draft PR
Main remoto permanece en d7ed047c61dd83a84a08ffe95e7d4c32fea19cd3. Ocho archivos revisados, sin datos productivos ni secretos. Cache busting de index.html coincide con checkout-commercial.js?v=maintenance-availability1. Nueva regresión verifica recuperación de formato anterior cubica_commercial_checkout_v1 con disponibilidad desconocida, sin envío. No se inspeccionó la pestaña real del usuario.
La prueba PostgreSQL ejecuta BEGIN de la migración sin su COMMIT final, provoca fallo al registrar historial y verifica ausencia de la función tras ROLLBACK; luego confirma función e historial juntos. El instalador futuro debe reproducir exactamente esta secuencia, no envolver un archivo que conserva COMMIT en otra transacción. Historial local de prueba sintético.
Regresiones finales: outputs/availability-final.log y outputs/availability-pg-final.log. QA navegador anterior reutilizada: no cambiaron archivos de frontend desde sus 12 comprobaciones aprobadas.

## Corrección de integración del botón
renderSummary delega en updateConfirm comercial; confirmAllowed de checkout-ui reúne carrito válido, catálogo, sesión verificada, bloqueo de callback/recuperación y cotización histórica. El control comercial combina además disponibilidad positiva, busy, bloqueo e intento persistido (incluso ilegible). No habilita nuevos envíos al conciliar un intento pendiente; recuperación permanece independiente. Se limpian mensajes de envío al terminar o fallar. Cache de ambos módulos: maintenance-coordination1.
Validación adicional: 133 regresiones y MFA; prueba DOM ejecuta ambos módulos reales. Se verificó estado desconocido, respuestas concurrentes, cierre, reapertura, recuperación y mensajes. QA Chrome comercial aislada: 12 checks; no sustituye la integración DOM ni Auth/PostgREST reales. Migración SQL intacta, no se repitió PostgreSQL pues no cambió contrato.
