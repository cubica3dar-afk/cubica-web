# Comprobación manual de respaldos antes del checkout comercial

Preparado el 2026-11-28. Guía de lectura; no demuestra que exista un respaldo utilizable del proyecto. No se accedió al panel, descargaron datos ni se ejecutó una restauración.

## Qué revisar en el panel

1. Abrir el proyecto correcto de Cúbica en Supabase y comprobar su identidad. No mostrar claves, cadenas de conexión ni datos de compradores.
2. Ir a **Database → Backups → Scheduled**. Anotar el plan, tipo de respaldo (lógico/físico), disponibilidad, estado, identificador y fecha/hora/zona del más reciente completado. Registrar inicio y fin si existen; «programado» no significa completado. No presuponer que el plan incluye respaldos diarios.
3. Revisar **Point in Time** solamente si está habilitado: registrar límites más antiguo y más reciente recuperables, zona horaria y retención. No habilitar servicios ni cambiar el plan.
4. Anotar si aparecen opciones de descarga y restauración y si están disponibles para el rol actual. No pulsar Download, Restore, Start a restore, confirmaciones ni botones que aprovisionen recursos. Un respaldo físico puede no ofrecer descarga directa; falta de descarga no demuestra falta de restauración.
5. Consultar la información de alcance: esquemas comerciales, Auth, roles, extensiones, funciones, RLS, historial de migraciones y metadata de Storage. Registrar lo documentado y lo que no está confirmado. No crear un dump para completar esta inspección.
6. Comparar la hora del punto recuperable con la ventana prevista y la actividad legítima posterior. Acordar cuánto dato podría perderse y cuánto tiempo de indisponibilidad sería aceptable. No restaurar conteos antiguos.

La documentación de Supabase indica que los respaldos de base no contienen los archivos de Storage, solamente su metadata; los respaldos diarios tampoco guardan contraseñas de roles personalizados. Restaurar un punto anterior reemplaza el estado actual y deja fuera cambios posteriores. Deben revisarse por separado artefactos/configuración de Edge Functions, Auth/OAuth, Turnstile y frontend. No copiar sus secretos a este informe. [Documentación oficial de respaldos](https://supabase.com/docs/guides/platform/backups).

## Evidencia que necesitamos

| Dato | Evidencia a registrar sin información personal |
|---|---|
| Proyecto y responsable | Identidad verificada y quién puede ejecutar recuperación |
| Último respaldo completado | ID, tipo, estado y fecha/hora con zona |
| Ventana PITR, si existe | Primer y último punto disponibles y retención |
| Recuperación ofrecida | Opción de restauración y restricciones del panel/plan |
| Descarga ofrecida | Disponible/no disponible; no ejecutar descarga |
| Cobertura | Componentes incluidos, exclusiones y dudas pendientes |
| Pérdida y demora aceptables | Objetivos acordados y operaciones posteriores que habría que conservar |
| Ensayo de restauración | Fecha, ambiente, resultado e integridad comprobada, si ya existe evidencia |
| Storage y otros componentes | Plan de protección separado y responsable |

Una captura redactada del panel demuestra disponibilidad declarada, no recuperación comprobada. Para considerar **recuperación verificada** necesitamos evidencia de un ensayo satisfactorio autorizado en un destino aislado compatible, revisión de integridad y permisos y disponibilidad de los archivos necesarios. La QA sintética de PostgreSQL no prueba la recuperación de un respaldo comercial real.

Si no hay evidencia de ensayo y no puede verificarse sin copiar datos comerciales o crear infraestructura, dejar **«restaurabilidad no comprobada»** y decidir expresamente si se acepta el riesgo antes de desplegar. No crear otro Supabase. Una eventual descarga/ensayo local requeriría autorización independiente, destino cifrado y controlado fuera del repositorio y de carpetas sincronizadas, políticas de acceso/retención y compatibilidad de extensiones. No prometer que un respaldo físico alojado se pueda restaurar directamente en PostgreSQL portable.

## Storage a proteger por separado

El código referencia estos buckets; esta lista no es un inventario confirmado de producción:

- `product-media`: archivos/imágenes de productos.
- `budget-documents`: PDF privados de presupuestos; pueden contener datos personales.
- `site-assets`: logos, banners y fondos, incluidos recursos privados de borradores.

Revisar manualmente si existen otros buckets o recursos externos. Preparar un inventario protegido con bucket/ruta, tamaño, tipo, versión o hash cuando esté disponible, política de acceso y relación con los registros que lo utilizan. Comprobar coherencia entre el momento del respaldo SQL y los archivos. Una URL pública o firmada no equivale a un respaldo; no publicar listados privados en Git o en el PR.

Cualquier copia, descarga o restauración de objetos exige autorización independiente. Mantener los artefactos de frontend/Edge identificados por versión y documentar dónde se custodia su configuración, sin extraer credenciales. El procedimiento de mantenimiento se detiene antes de restaurar: jamás sobrescribir ventas, pedidos o presupuestos recientes para igualar un estado histórico.
