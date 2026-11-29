# Protección independiente de mantenimiento del checkout

Fecha: 2026-11-28 (America/Buenos_Aires). Implementación y pruebas exclusivamente locales.

## Referencias y alcance

- Rama: `fix/checkout-maintenance-gate`.
- Base exacta de main: `992557ca6f613b5c9fae1f764a5730abe580ee98` (remoto comprobado).
- Compatibilidad PR #7 fijada a `12d7c275c4c019fa3070732dc71234d078cf123c`.
- Migración propia: `20261128203033_checkout_maintenance_gate.sql`.
- SHA-256 del archivo SQL versionado con finales LF: `463b8b8dc88202a469d5ee92225bba8cd7e3daa499144fe4145620cd83b1e2aa`.
- No se cambia ninguna migración histórica, el contrato de creación, las Edge Functions, pagos, envíos, configuración comercial ni Etapa C. La rama comercial permanece intacta.

## Arquitectura y garantías

`private.checkout_maintenance` contiene una única fila, estado, versión, autor, fecha y motivo. La instalación empieza ABIERTA (versión 1): instalar no equivale a cerrar. No existe vencimiento, cron ni reapertura automática. Si falta la fila, la creación falla de forma cerrada.

El trigger `aa_checkout_maintenance`, BEFORE INSERT y ENABLE ALWAYS sobre `public.orders`, toma `FOR SHARE` sobre esa fila y lo conserva hasta finalizar la transacción de creación. El cierre administrativo toma `FOR UPDATE` sobre la misma fila. Espera las transacciones admitidas y, después de confirmar el cierre, ninguna nueva inserción puede superar el control. La admisión se determina al alcanzar el trigger, no por la hora en que el navegador inició la solicitud. Una creación que obtuvo el bloqueo antes puede finalizar; el cierre no se anuncia confirmado hasta su COMMIT.

Una excepción revierte la transacción completa de creación: pedido, partidas, reservas, movimientos, cola de correo y contadores consumidos dentro de esa RPC. No se cancelan ni reinterpretan pedidos anteriores. Se conservan las consultas idempotentes previas a la inserción. No cambia el alcance de sus garantías originales.

La protección cubre TODAS las inserciones de pedidos: checkout, rutas alternativas, importación antigua y conversiones de presupuestos que creen pedidos nuevos. Estos últimos procesos deben posponerse durante mantenimiento. No bloquea UPDATE/SELECT sobre pedidos existentes; se probaron `get_admin_orders`, `admin_order_delivery` y `change_order_status`. Un hipotético UPSERT que intente INSERT también se bloquearía: las operaciones verificadas usan UPDATE/RPC. No se añade un bypass administrativo de creación.

Las tablas privadas tienen RLS sin políticas de acceso directo; se revocan permisos a PUBLIC, anon, authenticated y service_role. Las dos RPC administrativas permiten EXECUTE solamente a authenticated y verifican UID, rol administrativo real y AAL2 dentro del backend. No se confía en metadata editable. `search_path` está vacío. Las transiciones exigen la versión vigente; reabrir exige además `p_confirm_reopen=true`. Cada cambio efectivo se audita. Una segunda sesión con una versión obsoleta recibe conflicto.

No se modifica Turnstile, Auth, RLS de pedidos ni la autorización de las rutas previas. El trigger sigue actuando desde pestañas antiguas. La Edge actual y la del PR #7 ya propagan `order_checkout_maintenance` como HTTP 503; no necesitan cambios. El cliente actual incorpora un mensaje de mantenimiento y un identificador de caché nuevo. El frontend del PR #7 conserva el mismo intento y muestra su recuperación genérica ante este código; no genera otra identidad automáticamente. Mejorar ese texto específico no es necesario para la seguridad y no se modificó esa rama.

## Resultados reproducibles

`pnpm run test:maintenance` ejecuta:

- 18 pruebas Node: 5 nuevas de frontend/mantenimiento y 13 existentes de protección de pedidos. DOM/RPC simulados, sin navegador real.
- 30 comprobaciones PostgreSQL: 25 escenarios y 5 observaciones explícitas de bloqueo mediante `pg_stat_activity`/`pg_blocking_pids`. PostgreSQL portable 17.12 real, tres conexiones de trabajo independientes y una de observación. No son pruebas secuenciales presentadas como concurrencia.

Se aplican el esquema base y 21 migraciones históricas necesarias, los permisos de activación del antispam, la migración nueva y después el SQL comercial exacto del PR #7. Las extensiones de red y cron se sustituyen por implementaciones inertes; HTTP desde SQL está prohibido. No se carga una copia de producción ni se pretende reproducir las 46 migraciones completas.

Cobertura: cierre con creación en curso; reintento simultáneo del mismo pedido; llegada posterior y concurrente al cierre; rollback y timeout del cierre; recuperación por identidad válida; rechazo de identidad alterada; rutas alternativas; preservación de datos/stock; administración de pedidos existentes; AAL1 y no administrador; confirmación de reapertura; versiones simultáneas; snapshot REPEATABLE READ obsoleto; fila ausente; reinstalación accidental; precondiciones MFA/antispam; upgrade comercial conservando el cierre; ambos handlers Edge reales sobre PostgreSQL mediante adaptador RPC simulado; comprobante comercial disponible sin acreditación de pago.

Evidencia local final: `outputs/pg17-qa/maintenance-Wf6ZM5/result.json`. Los clusters son temporales, sintéticos y se detienen al terminar. No se incluyen sus datos ni binarios en Git.

También aprobaron 66 pruebas focalizadas:

```text
node --test tests/delivery-checkout.test.cjs tests/checkout-delivery.test.cjs tests/checkout-profile.test.cjs tests/checkout-navigation.test.cjs tests/checkout-layout.test.cjs tests/admin-mfa.test.cjs tests/mfa-pending-data.test.cjs
```

Las dependencias se reconstruyeron tras el traslado fuera de OneDrive con el lockfile existente y `--ignore-scripts`; no cambian versiones ni lockfile. Sintaxis Node y `git diff --check` verificados. No se repitió la suite ajena de Etapa C.

Limitaciones: Auth usa claims sintéticos; PostgREST se sustituye por un adaptador; Cloudflare está simulado. No prueba un JWT real, el gateway alojado, timeouts reales de la plataforma ni la interfaz en navegador. El intento de Advisors local apuntó a 127.0.0.1:54322 y falló porque no existe stack Docker; no se usó el modo remoto. RLS, grants, autorización y bloqueos se verificaron directamente en PostgreSQL. Las pruebas fijadas al PR #7 necesitan ese objeto Git disponible; no hacen fetch automático.

## Instalación independiente, todavía NO autorizada

1. Revisar/aprobar este commit y su migración por separado del PR #7. Verificar main, permisos actuales, ausencia de nuevas rutas y evidencia de respaldos según `CHECKOUT_BACKUP_VERIFICATION.md`. No iniciar el despliegue comercial con recuperación no resuelta.
2. Aplicar exclusivamente el contenido revisado de `20261128203033_checkout_maintenance_gate.sql`, por un operador autorizado, al proyecto y base verificados. El archivo incluye BEGIN/COMMIT, `lock_timeout=5s` y `statement_timeout=30s`. Puede abortar ante tráfico o esquema incompatible: detenerse y revisar, no aumentar límites ni repetir automáticamente. No usar `db push`, `migration up`, seeds ni un recorrido de la carpeta.
3. Registrar únicamente la versión nueva en el historial. Si se usa SQL Editor (que no registra historial), verificar primero que el archivo terminó correctamente y luego registrar exclusivamente `20261128203033` como aplicada. La ayuda de CLI 3.3.0 verificada es `supabase migration repair <version> --status applied --remote=<proyecto verificado>`; esa escritura requiere autorización separada dentro del despliegue. No reparar ni renumerar las 46 entradas anteriores. Si el registro falla, dejar documentado «esquema instalado / historial pendiente», sin reaplicar el SQL.
4. Verificar por lectura: fila abierta versión 1; trigger presente con `tgenabled='A'`; RLS/grants esperados; funciones administrativas con `search_path` vacío; hash del SQL; únicamente la nueva entrada de historial. Confirmar funciones previas sin cambios. El frontend de aviso puede publicarse separadamente tras autorización; no es requisito para el bloqueo efectivo.
5. Cerrar mediante una sesión normal del administrador AAL2 (RPC siguiente). Esperar respuesta y releer en otra petición; exigir `closed=true` y la versión devuelta. Un timeout o respuesta perdida NO demuestra cierre. No desplegar nada mientras exista esa incertidumbre. Si se desea una prueba productiva de rechazo, definirla y autorizarla aparte: no fabricar un pedido real para verificarlo.
6. Con cierre confirmado, continuar únicamente con un despliegue comercial posteriormente autorizado: Edge nueva → migración comercial exclusiva → frontend → configuración comercial aprobada. Esta migración de mantenimiento tiene un número posterior al comercial, pero se instala ANTES de él deliberadamente; no utilizar aplicaciones generales para resolver ese orden. La prueba local verificó esa secuencia. Preservar el trigger y su fila cerrada.
7. Verificar versiones/artifactos efectivos, RPC, MFA, privacidad de retiro, configuración comercial y lecturas de comprobantes. Mantener Uber deshabilitado y `stageCMode: admin`. No asumir que las pruebas simuladas sustituyen validación integral. Acordar por separado cualquier pedido sintético productivo necesario.
8. Reabrir solamente por autorización expresa y sesión AAL2, con versión recién leída y confirmación explícita. Releer el resultado. Reabrir es una decisión humana; el servidor no puede inferir que el despliegue completo fue aprobado.

### Operación administrativa futura

No hay un botón nuevo en el panel. Se utilizan RPC administrativas desde el cliente autenticado de Cúbica (`window.cubicaSupabase`), sin compartir/copiar tokens, sin service_role y sin SQL Editor para simular AAL2.

- Lectura: `admin_checkout_maintenance_status`, sin argumentos. Revisar `closed`, `version`, `changed_at`, `changed_by`, `reason`.
- Cierre: `admin_set_checkout_maintenance` con `p_closed:true`, `p_expected_version:<versión leída>`, `p_reason:<motivo operativo sin datos personales>`, `p_confirm_reopen:false`.
- Reapertura: la misma RPC con `p_closed:false`, versión vigente, motivo explícito y `p_confirm_reopen:true`.
- Cualquier error, conflicto o respuesta ambigua: releer primero; no reutilizar automáticamente una versión, no forzar ni alterar la tabla. Si no puede confirmarse el estado, no avanzar el despliegue.

Las operaciones anteriores son instrucciones para una autorización futura; no se ejecutaron en producción.

## Contingencia y riesgos residuales

- Fallo antes de confirmar cierre: las compras podrían seguir abiertas. Posponer el despliegue.
- Fallo del checkout comercial con cierre confirmado: conservar el cierre, investigar y aprobar una recuperación concreta. No quitar el trigger ni abrir para «probar».
- Revertir sólo el frontend no revierte el contrato SQL comercial. No restaurar automáticamente un respaldo ni perder operaciones legítimas posteriores.
- Una restauración a un respaldo anterior puede eliminar también esta protección. Cualquier restauración requiere un plan aparte para impedir tráfico de creación durante la recuperación y comprobar nuevamente el gate antes de abrir. No se asume que el estado cerrado sobrevive a restaurar la base.
- Los locks pueden esperar o expirar; una transacción larga obliga a revisar antes de desplegar. No se terminan sesiones automáticamente. Lecturas administrativas pueden observar abierto mientras el cierre aún espera: no son confirmación de cierre.
- Turnstile puede consumir un token y registrar su barrera antirreuso antes del rechazo SQL; no es un pedido ni una reserva. No se elimina ese control. Los números de secuencia pueden tener huecos por transacciones abortadas; no se restauran conteos históricos.
- Los propietarios de la base y accesos SQL privilegiados pueden alterar triggers/permisos. No se pretende proteger contra un administrador de infraestructura malicioso. No se conceden esos permisos al navegador.
- La corrección de importación automática del PR #7 queda intacta. En el frontend anterior, cualquier intento de importar pedidos locales nuevos se rechaza durante el cierre; no equivale a deshabilitar las RPC de consulta/gestión de pedidos registrados.

Fuentes de diseño: [bloqueos PostgreSQL 17](https://www.postgresql.org/docs/17/explicit-locking.html) y [cambios de Supabase](https://supabase.com/changelog.md). Sin cambios de producción, push, PR, despliegue ni infraestructura externa durante esta tarea.
