# Corrección de persistencia bancaria — 06/12/2026

Rama local: fix/checkout-settings-safeupdate. Base: 97d287567e71689b3970e250cd668dc31b5004d4. Preparado para commit y Draft PR autorizados. Sin aplicación SQL ni despliegue productivo.

## Diagnóstico comprobado (lecturas productivas)

La definición efectiva de public.admin_save_checkout_settings contiene UPDATE private.checkout_settings sin WHERE. El rol authenticator tiene session_preload_libraries=supautils, safeupdate. pg-safeupdate rechaza UPDATE/DELETE sin condición (SQLSTATE 21000); SECURITY DEFINER no elimina ese control del analizador. No es una denegación RLS ni un error del formulario.

Estado leído: configuración bancaria versión 1, vacía y sin aprobar; Uber deshabilitado; un punto habilitado versión 4; mantenimiento cerrado versión 2. No se leyeron ni copiaron valores bancarios o direcciones.

Auditoría acotada de cuerpos efectivos y migración comercial: 16 UPDATE directos, 15 con WHERE y uno defectuoso, en admin_save_checkout_settings. admin_checkout_order_action: 13 con WHERE; checkout_customer_action: 2 con WHERE. Sin DELETE directos encontrados. ON CONFLICT DO UPDATE de puntos de retiro es parte de INSERT y usa la clave de conflicto, no es un UPDATE independiente sin filtro. No se encontró otro defecto equivalente en este alcance.

## Corrección incremental

Archivo generado con CLI Supabase 3.3.0: 20261206230853_checkout_settings_safeupdate.sql.

Reemplaza exclusivamente la función, conservando firma/argumento opcional/retorno, SECURITY DEFINER, search_path vacío, propietario y ACL existentes (CREATE OR REPLACE). SELECT FOR UPDATE usa singleton=true; fila ausente o versión obsoleta rechaza con 40001. UPDATE usa singleton=true AND version=p_expected_version, con verificación de FOUND. Mantiene validaciones bancarias y private.is_admin (AAL2), y los triggers existentes de auditoría. La migración no modifica filas, puntos, pedidos, esquemas RLS ni permisos; no deshabilita safeupdate. Tiene límites de espera, transacción y recarga de esquema PostgREST.

No hace falta cambiar frontend, Edge ni cachés. package.json solo agrega un comando de regresión. Las 49 migraciones históricas quedan intactas.

## Pruebas y límites

- 3 pruebas focalizadas: detección de la escritura defectuosa, predicados singleton/versión, seguridad y ausencia de cambios fuera de la función.
- 35 comprobaciones PostgreSQL 17.12: fallo original sin datos/auditoría persistidos, reversión de migración, ACL intacta, fila ausente, guardado/edición, validaciones, rollback ante fallo de auditoría, privacidad de retiro, snapshots bancarios históricos inmutables, permisos AAL1/AAL2/cliente y concurrencia real. Dos conexiones y pg_blocking_pids prueban bloqueo; el perdedor recibe 40001 y no sobrescribe ni duplica auditoría.
- 14 comprobaciones de actualización sobre 22 predecesores: migración incremental sin alterar filas históricas, permisos y API. Este fixture no instala la migración de privacidad posterior: su mensaje histórico sobre falta de filtro PII NO describe producción actual ni constituye un hallazgo nuevo.
- Sintaxis JavaScript y git diff --check aprobados. No suite general ajena al cambio.

Limitación explícita: el PostgreSQL portable Windows no contiene la biblioteca safeupdate ni compilador disponible. El rechazo original se reproduce con un trigger de prueba que identifica el cuerpo defectuoso y emite 21000; NO equivale a ejecutar pg-safeupdate real. Funciones, triggers de auditoría, transacciones, permisos y bloqueos sí corren en PostgreSQL real; Auth/JWT de QA se simulan. La configuración productiva de safeupdate fue confirmada por lectura; aún falta guardar desde PostgREST real después de una instalación autorizada. No se afirma validación integral de Supabase.

Causa de cobertura insuficiente anterior: el PostgreSQL aislado no cargaba la protección de sesión de authenticator usada por PostgREST. Se añade una regresión explícita para evitar aceptar nuevamente una escritura global.

## Instalación futura: requiere autorización independiente

1. Revisar/aprobar los archivos y SHA que se publique; verificar main y la función instalada. Mantener compras cerradas y Uber apagado. No repetir la migración comercial.
2. Actualizar respaldo cifrado y verificar recuperación esencial/réplica en D:, preservando actividad legítima y exclusiones aceptadas. Registrar solo indicadores/versiones de configuración y puntos, sin valores privados.
3. Aplicar exclusivamente la nueva migración y registrar atómicamente su entrada: 49 → 50 si no hubo otras migraciones legítimas. Comprobar intactas las 49 entradas anteriores. No db push general.
4. Confirmar definición con WHERE, firma/propietario/ACL/RLS/MFA, triggers de auditoría, mantenimiento cerrado; configuración y punto deben conservar versiones previas a cualquier acción manual.
5. Usuario recarga Administración → Entregas y guarda personalmente sus datos: si sigue en versión 1, se espera versión 2 y una sola entrada de auditoría. Releer tras cualquier respuesta ambigua antes de reintentar. No divulgar datos bancarios/direcciones.
6. Comprobar que la auditoría registra la transición, que los puntos no cambiaron, que Uber sigue apagado y las compras cerradas. La prueba integral de compra y reapertura requieren autorización independiente.
7. Ante fallo, detenerse y releer estado; no desactivar safeupdate ni restaurar datos o revertir automáticamente a la función defectuosa. No se necesita publicar frontend ni Edge para que esta corrección surta efecto.

Fuente técnica: https://github.com/eradman/pg-safeupdate (hook post_parse_analyze, error 21000 para UPDATE/DELETE sin quals).

## Contingencia operativa y revisión del Draft PR

La definición nueva y su entrada de historial deben confirmarse en una misma transacción. Si ocurre un error antes del COMMIT, verificar rollback con una conexión independiente: función anterior, 49 entradas y versiones comerciales intactas. Si hay timeout o respuesta perdida, no repetir: releer definición efectiva, registro exacto de migración, permisos y estado de mantenimiento. Si función e historial discrepan, detenerse sin reparar historia automáticamente.

Si el COMMIT quedó confirmado pero falla la verificación, conservar las compras cerradas y no guardar configuración; preparar una corrección incremental revisada con nueva autorización. No desactivar safeupdate, no restaurar el respaldo sobre datos legítimos, no volver automáticamente a la función defectuosa. La reapertura no forma parte de este PR.

Verificación final local: pnpm run test:checkout-settings aprobó 3 + 35 + 14 comprobaciones; diff --check y sintaxis correctos. No checks GitHub equivalentes. Revisión de seis archivos: solo SQL incremental, tests, comando de prueba y documentación; sin secretos, datos personales ni artefactos de QA. Pages publica main según configuración previamente confirmada; no se añaden workflows ni se modifica frontend/Edge. Publicar esta rama y Draft PR no integra main.
