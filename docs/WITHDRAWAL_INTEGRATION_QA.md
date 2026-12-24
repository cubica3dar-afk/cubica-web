# Validación integral de arrepentimientos en un entorno de prueba

**Pendiente de autorización y ejecución.** Registrar el SHA del Draft que se ensaye. El objetivo es recorrer el formulario y el panel con Supabase Auth, PostgREST y Edge reales y comprobar la recepción en dos casillas controladas.

## Recursos y permisos pendientes

- Identificar un stack Supabase de QA existente o autorizar su preparación local. En esta revisión se utilizó PostgreSQL portable. No se identificaron Docker, Podman ni Supabase CLI en el PATH consultado. El ensayo integral requiere además Auth, PostgREST y el runtime de Edge. [Desarrollo local de Supabase](https://supabase.com/docs/guides/local-development).
- Autorizar las cuentas sintéticas de cliente y administración con TOTP, las dos casillas de QA, el destino de respuesta, el remitente de prueba verificado y un máximo de mensajes acordado con el titular. Limitar los destinatarios de la cola de prueba a esas casillas. Usar credenciales exclusivas de QA capaces de enviar y consultar el mensaje en Resend, disponibles solo en el entorno servidor.
- Verificar en la configuración del dominio de prueba que el seguimiento de aperturas y clics esté desactivado antes del primer envío. Esta configuración se aplica por dominio. [Configuración de seguimiento de Resend](https://resend.com/docs/dashboard/domains/tracking).
- Los textos, remitente definitivo, retención, área responsable y cobertura de atención siguen pendientes de aprobación. El horario informado por el titular es lunes a sábado de 9 a 14.

## Preparación del destino

1. Registrar origen HTTPS del frontend de QA, URL de Auth/PostgREST/Edge, identificador de base y dominio de envío. Preparar una copia estructural con PR14, registros sintéticos y colas de prueba vacías. Mantener desactivados los programadores del entorno de prueba. No copiar respaldos comerciales.
2. En una copia aislada del frontend apuntar la configuración pública y la CSP al entorno de QA. Configurar `WITHDRAWAL_ORIGINS` y `WITHDRAWAL_SITE_URL` para ese origen, accesible desde el equipo que abre el enlace. Verificar que el gateway proporciona la cabecera de origen de red esperada y que todas las solicitudes del navegador van al entorno de QA. Una referencia productiva impide iniciar el ensayo.
3. Tras la autorización del entorno, instalar allí la migración candidata junto a su historial en una transacción. Preparar únicamente las dos funciones de arrepentimiento con secretos, remitente, destinatario interno y reply-to de prueba. Revisar destinatarios de todo el lote antes de cada invocación manual autorizada del worker de QA. Anotar los conteos iniciales de solicitudes, mensajes, pedidos y movimientos sintéticos. Probar con las compras cerradas.

## Casos de aceptación

| Paso | Acción | Evidencia esperada |
|---|---|---|
| Autorización | Con Auth real, intentar consultar el expediente de prueba como anónimo, cliente y administrador antes/después de TOTP. | PostgREST deniega las RPC administrativas a los tres primeros contextos. AAL2 permite al administrador consultar y registrar evidencia. Conservar solo rol, nivel y resultado. [MFA de Supabase](https://supabase.com/docs/guides/auth/auth-mfa). |
| Recepción | Usar dos pestañas, presentar un mismo intento sin cuenta, interrumpir la respuesta de la primera y consultar el resultado después de recargar. | Un expediente, una constancia y un solo par de comunicaciones iniciales en cola. La consulta pública devuelve código, fecha y estado general. |
| Correo real | Con autorización de envío, procesar el lote de QA. Cotejar aceptación, identificador del proveedor, estado observado e ingreso en la casilla. Revisar el mensaje original en la propia casilla sin exportarlo. | El enlace apunta directamente al origen de QA, sin redireccionador de seguimiento ni píxel. Abrir la página conserva la verificación hasta la confirmación explícita. Una vez verificado el correo, la pestaña inicial sigue mostrando la constancia mínima. |
| Expediente cerrado | Registrar una recepción externa sintética cuyo origen sea anterior en más de 24 h. Registrar con evidencia una comunicación del código y una medida efectivas dentro del primer día. Cerrar después de comunicar la resolución, con una restitución pendiente o un movimiento sintético preexistente de reintegro autorizado con saldo por devolver. | El plazo inicial consta atendido y el expediente cerrado sigue en «Requieren atención». Comparar con un segundo expediente en el que conste una decisión justificada sin acciones materiales adicionales. |
| Trazabilidad | Dos sesiones AAL2 corrigen la misma evidencia desde la misma versión. Perder una respuesta y conciliar el UUID. Probar una fecha futura. | Una corrección aplicada, una versión obsoleta rechazada y original conservado con su fecha de incorporación. La fecha futura se rechaza. Un cumplimiento parcial conserva sus pendientes. |
| Fallos | En el transporte de QA simular respuestas perdidas de POST, fallo o respuesta inválida de GET, y un evento adverso posterior a la entrega. | Se conserva la evidencia previa y aparece la incidencia. Un fallo de consulta no genera un envío. Marcar por separado en el acta los eventos reales y los simulados. |

La consulta a Resend devuelve el último evento observado. La entrega se refiere al servidor destinatario; una apertura o clic no prueba lectura humana. La primera observación de entrega puede ser posterior a la entrega real. Registrar solo identificadores sintéticos, fechas y resultados, omitiendo cuerpos, direcciones, URL privadas, tokens y códigos MFA. [Consulta del mensaje](https://resend.com/docs/api-reference/emails/retrieve-email) · [Eventos de Resend](https://resend.com/docs/dashboard/emails/manage-emails).

Al finalizar, suspender la invocación de prueba y contrastar los conteos con la línea base. Verificar que las operaciones del expediente conservaron pedidos, importes, inventario y movimientos de PR14. Una discrepancia de permisos, exposición de datos o destinatario imprevisto detiene el ensayo. La decisión sobre conservación de sus evidencias sintéticas corresponde al titular.
