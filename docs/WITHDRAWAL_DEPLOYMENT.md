# Publicación del mecanismo de arrepentimiento — procedimiento pendiente de autorización

No ejecutar como parte del Draft. No hay migración general, activación de worker ni envío productivo en esta tarea.

La validación con servicios y casillas de QA está descrita en [el procedimiento integral no productivo](WITHDRAWAL_INTEGRATION_QA.md). Requiere aprobación independiente antes de preparar el entorno o procesar envíos.

## Antes de intervenir

1. Aprobar el SHA exacto del PR y releer main. Confirmar compatibilidad con PR14, 52 migraciones y ausencia de la versión y de todos los objetos nuevos. Si cambió el historial, detenerse y evaluar; no reparar ni ignorar discrepancias.
2. Verificar mantenimiento cerrado versión 4, Uber deshabilitado y estado comercial vigente mediante lecturas. No cambiar estas configuraciones. No usar CUB-20261207-0302 para modificaciones.
3. Aprobar responsable, cobertura de atención, textos, retención, remitente e intervención manual en fallos. Confirmar que contacto@cubica3d.ar recibe y pedidos@cubica3d.ar es un destinatario interno autorizado (existencia/recepción confirmadas por el titular).
4. Actualizar respaldo cifrado conforme al procedimiento vigente, verificar recuperación esencial y SHA-256, replicar a D:\backup cubica sin borrar anteriores. Mantener exclusión aceptada de PDF privados. No pedir claves secret/service_role por chat.
5. Guardar evidencia de definiciones/permisos y huellas de tablas comerciales sin divulgar filas. Acordar una pausa breve de operaciones administrativas que dificulten comparar la línea base. Preparar artefactos fuera de producción.

## Transacción SQL exclusiva

Un único cliente PostgreSQL, una conexión y una transacción. Leer del SHA aprobado el archivo exacto `20261212180728_public_withdrawal.sql`, calcular SHA-256 y verificar que no contiene BEGIN/COMMIT internos. No envolverlo con herramientas que confirmen automáticamente cada sentencia. El patrón usado por la prueba de upgrade es:

```js
let commitEnviado = false;
await db.query('BEGIN');
try {
  await db.query("SET LOCAL lock_timeout = '5s'");
  await db.query("SET LOCAL statement_timeout = '60s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('cubica:migration:20261212180728',0))");
  // Comprobar aquí 52 entradas, ausencia de esta versión/objetos y dependencias de PR14.
  await db.query(sqlExactoDelCommitAprobado);
  await db.query(
    'INSERT INTO supabase_migrations.schema_migrations(version,statements,name) VALUES($1,$2,$3)',
    ['20261212180728', [sqlExactoDelCommitAprobado], 'public_withdrawal']
  );
  // Dentro de ESTA conexión: 53 entradas; todas las tablas privadas con RLS y ACL cerradas;
  // triggers de inmutabilidad y de origen; RPC con ACL explícita; helpers privados sin acceso;
  // financial_admin intacta; ninguna alteración de las filas/funciones comerciales.
  commitEnviado = true;
  await db.query('COMMIT');
} catch (error) {
  if (!commitEnviado) await db.query('ROLLBACK');
  // Si COMMIT pudo llegar: no reintentar; consultar estado real con otra conexión.
  throw error;
}
```

El código es una guía del instalador supervisado, no un ejecutable de producción. Incorporar ROLLBACK explícito solo en la ruta de fallo previo al COMMIT. No usar `db push`, seeds ni ALTER de migraciones anteriores. Una colisión al registrar historial debe abortar también la creación de objetos, como comprueba el test. Verificar PostgreSQL/pgcrypto y los nombres/signaturas instalados antes de aplicar.

## Edge, correo y frontend

1. Tras confirmar SQL y ACL, preparar los secretos exclusivos en el mecanismo protegido de Supabase: `WITHDRAWAL_TOKEN_SECRET`, `WITHDRAWAL_RATE_SECRET`, `WITHDRAWAL_WORKER_SECRET` (alta entropía, al menos 32 caracteres). Las variables estándar `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` son del entorno de Edge; no exportarlas al cliente ni solicitarlas por chat.
2. Configurar únicamente las funciones nuevas: `WITHDRAWAL_FROM` (remitente previamente verificado y aprobado), `WITHDRAWAL_REPLY_TO=contacto@cubica3d.ar`, `WITHDRAWAL_INTERNAL_TO=pedidos@cubica3d.ar`, `WITHDRAWAL_SITE_URL=https://cubica3d.ar`, `WITHDRAWAL_ORIGINS=https://cubica3d.ar`, y acceso protegido al proveedor existente. No cambiar remitentes/colas/secretos de los workers comerciales. No rotar TOKEN_SECRET o SITE_URL con mensajes pendientes.
3. Desplegar `withdrawal-emails`, protegida por su bearer propio aunque verify_jwt=false. Preparar y autorizar un job separado por minuto con secreto protegido; no editar `cubica-order-emails` ni otros jobs. Validar autenticación del worker, observabilidad y suplencia manual. Nunca ejecutar trabajadores en pruebas sin autorización de envío.
4. Desplegar `withdrawal` con verify_jwt=false (público por diseño), CORS exacto y comprobación de IP confiable. La RPC de inserción sigue inaccesible directamente a anon/authenticated. Desde este momento el endpoint puede recibir solicitudes aunque no exista el enlace en la portada: debe estar preparada la atención y entrega de correo. La migración y la cola deben instalarse primero.
5. Prueba integral autorizada con casillas propias: Auth AAL1/AAL2 y PostgREST real, recepción sin cuenta, código/fecha, verificación, identidad diferente, idempotencia y caída controlada sin tocar colas comerciales. Comprobar aceptación/entrega y que no se filtran datos por logs ni tracking de enlaces. No declarar estas pruebas aprobadas a partir de dobles locales.
6. Solo después de aprobar los puntos anteriores y los textos, autorizar Ready y merge commit del PR. Pages usa main/(root), por lo que el merge publica automáticamente. Antes del merge revisar nuevamente esa configuración y ausencia de integraciones nuevas. No activar full. Comprobar las versiones de cada recurso de index y arrepentimiento.html, incluyendo los scripts de coordinación y recepción externa con `withdrawal2` y el panel administrativo con `withdrawal4`; los recursos de checkout/refunds conservan sus versiones.
7. Lecturas posteriores: enlace primer ingreso/móvil y sobre bienvenida, mantenimiento cerrado, navegación catálogo/checkout, acceso AAL2 y cierre de sesión, recepción sin acceso a pedidos, 53 migraciones y conservación de datos previos. Cualquier solicitud de prueba o correo real requiere autorización específica y casillas controladas.

## Contingencia

- Antes del COMMIT: rollback de toda la transacción, incluido historial; verificar ausencia de objetos nuevos y estado anterior. No alterar historial para ocultar un fallo.
- COMMIT ambiguo: consultar versión y definiciones antes de decidir. No reenviar SQL ni hacer rollback/restauración automática.
- Backend instalado, frontend fallido: mantener backend y datos; no eliminar la cola ni solicitudes ya recibidas. Atender por canal alternativo, registrar comunicaciones reales y resolver publicación con autorización. El checkout anterior no depende de estos objetos.
- Proveedor caído: el formulario sigue entregando constancia si PostgreSQL está operativo. Revisar pendientes desde Administración; no reiniciar identidades para forzar envíos. Al agotarse la ventana de idempotencia el worker detiene el reintento y señala atención manual. Consultar proveedor antes de reenviar por otro medio, documentando la acción; no eliminar mensajes aceptados.
- Endpoint inaccesible: el correo alternativo está en HTML y funciona incluso si falla JavaScript. Conservar el mensaje recibido y, cuando el sistema esté disponible, registrarlo en Administración mediante la recepción externa. Incorporar el canal, fecha original, referencia estable y evidencia. Si ya existe una recepción web, asociar el contacto al expediente revisado y conservar su fecha web. No obligar a reenviar para reconocer el derecho.
- Si ya hubo solicitudes reales, retirar código no revierte obligaciones ni borra su historia. Restaurar backups sobre producción o quitar tablas requeriría otra decisión expresa. Compras y Uber permanecen en su estado aprobado durante toda esta instalación.
