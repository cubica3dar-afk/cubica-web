# Propuesta separada — mecanismo público de arrepentimiento

Estado: diseño para autorización independiente. NO implementado. No forma parte del funcionamiento de reintegros de este Draft. Fecha de revisión: 2026-12-08.

## Alcance mínimo
Enlace “BOTÓN DE ARREPENTIMIENTO” visible desde el primer acceso, también móvil, sin quedar oculto por overlays y no limitado al pie de página. Ruta pública independiente del checkout, disponible durante mantenimiento de compras. No exigir cuenta, login ni MFA al solicitante. El panel de resolución sí exige administrador AAL2.

Formulario mínimo: número de pedido si está disponible, correo de contacto, identificación razonable y breve descripción. Sin motivo obligatorio para ejercer arrepentimiento; comentarios opcionales. Incluir alternativa de atención para quien no disponga del número y no bloquear recepción porque no se encuentre coincidencia. No solicitar datos bancarios, DNI completo, fotografías o documentación sensible por defecto. No revelar si existe un pedido ni si pertenece a un correo antes de verificar.

La recepción debe persistirse con fecha/hora del servidor y código público aleatorio único antes de cualquier correo. Mostrar comprobante descargable/copiar e informar código inmediatamente; enviar confirmación al canal suministrado, con plazo máximo normativo de 24 horas y seguimiento operativo antes de vencer. No esperar a resolver identidad o procedencia para fechar/registrar la recepción. Distinguir solicitud recibida, identidad pendiente, validada, en revisión, resuelta y cerrada. La fecha original nunca se reemplaza por la de validación.

## Arquitectura propuesta
Una Edge Function específica con validación de tamaño/tipos, idempotency key de solicitud y controles antispam; nunca reutilizar create-order ni la barrera de compras cerradas. RPC privada de inserción transaccional de solicitud y eventos de notificación. Tabla privada de solicitudes, historial append-only y outbox específica. RLS sin acceso directo público. Consultas públicas mediante un secreto de seguimiento de alta entropía almacenado como hash y respuestas mínimas; el código comunicado no debe actuar por sí solo como credencial.

Verificación razonable: enlace de un solo uso al correo informado con expiración, límite de intentos y sin contenido privado de pedidos. Evitar enlazar silenciosamente un pedido por número+correo escrito. Tras acreditar control del correo, enlazar si coincide con el contacto original; diferencias se resuelven por atención humana. El registro previo de recepción sigue vigente. Sesión cliente opcional puede facilitar datos pero no ser requisito. No rechazar la solicitud por ausencia de cuenta.

Antispam escalonado: honeypot, límites por origen y correo con identificadores minimizados/hashes y expiración, tamaños máximos e idempotencia. Turnstile solo como escalamiento proporcionado con canal alternativo accesible cuando falle; nunca dejar al usuario sin comprobante o vía de recepción. Controlar abuso de envío a correos ajenos sin revelar pertenencia de pedidos; límites y alertas. No suprimir silenciosamente solicitudes por IP compartida.

Notificaciones: evento interno y acuse al solicitante con código y fecha, sin dirección privada ni referencia bancaria. Plantillas/worker acotados o extensión revisada del servicio existente, claves idempotentes por solicitud/tipo, reintentos con lease y estados. Distinguir aceptado por proveedor de entrega real; registrar rebotes y alerta con suficiente margen antes de 24 horas. No depender exclusivamente de que cron esté activo: bandeja administrativa de pendientes y procedimiento alternativo documentado. No se ejecuta ni modifica correo en esta propuesta.

Administración: lista restringida AAL2, acceso por necesidad, versiones y auditoría. Relacionar con pedido sin modificar automáticamente su estado, reserva o pagos. Resolver procedencia explícitamente, registrar comunicación y, si corresponde, reconocer obligación en el circuito de reintegros. Reintegro efectivo se registra después, con evidencia bancaria, separado de aceptación del arrepentimiento. Un reintento no duplica solicitud, obligación ni notificación.

Retención y privacidad: establecer plazo antes de implementar, minimización y accesos auditados, sin adjuntos en primera versión. URLs de verificación/seguimiento sin analítica ni Referer hacia terceros; no guardar tokens, texto libre ni datos de contacto en logs o eventos públicos. No utilizar localStorage compartido para datos de pedidos.

## Personalización, defectos y garantías
No denegar automáticamente por impresión 3D, fabricación a pedido o una etiqueta de catálogo. La administración evalúa especificaciones reales y evidencia informada al contratar; conservar decisión y fundamento sin limitar garantías por defectos. Separar “arrepentimiento” de “producto defectuoso/garantía”, con orientación visible hacia atención/reclamos sin obligar a elegir una clasificación jurídica perfecta. No aplicar retenciones automáticas por materiales consumidos ni devolver inventario por presentar una solicitud.

## Disposición 954/2025, artículo 6
Relevar y publicar canales de consultas/reclamos y el área responsable. El horario de atención no puede ser inferior a los días y horarios en que se opere comercialmente. Para atención exclusivamente telefónica/electrónica, la norma establece un mínimo de ocho horas diarias en días hábiles de lunes a viernes. Antes de apertura definir con asesoría la aplicación a una tienda que recibe pedidos online de forma continua, horarios efectivos y cobertura de solicitudes, sin presentar un bot o recepción automática como atención humana garantizada. No inventar horarios, personal ni disponibilidad. La falta de una definición operativa impide prometer cumplimiento.

## Normas oficiales verificadas
Disposición 954/2025, artículos 1, 5 y 6: acceso destacado, sin registro previo, código en 24 horas y atención al consumidor. https://www.argentina.gob.ar/normativa/nacional/norma-417152/texto
Disposición 3/2026: verificaciones razonables por medios habituales, con finalidad exclusiva de identidad/seguridad. https://www.argentina.gob.ar/normativa/nacional/norma-423007/texto
Ley 24.240 art.34 y CCyC arts.1110–1116: política/textos a revisar con asesoría antes de publicación. Esta propuesta no es certificación de cumplimiento jurídico integral.

## Pruebas y decisiones requeridas
Pruebas sintéticas: sin cuenta, invitado, correo diferente, número desconocido, doble clic/red perdida, IP compartida, CAPTCHA caído, token errado/reusado/vencido, historial/versiones, AAL1/AAL2, proveedor de correo caído, seguimiento sin enumeración, 390 px/teclado/lector de pantalla y mantenimiento cerrado. Verificar entrega real de acuse solo con casillas autorizadas y permiso independiente. Un código en pantalla no basta para declarar comprobada la comunicación posterior por correo.

Autorizar por separado implementación frontend+Edge+SQL+outbox, acordar remitentes y responsables, canal alternativo, horarios reales, plazos de retención y textos jurídicos. No crear nuevos servicios ni contratar proveedores sin decisión expresa. Primero corregir y revisar el contrato financiero del Draft; luego diseñar la relación solicitud-obligación sin agregar obligaciones duplicadas.
