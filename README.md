# BotConfirmacion

Bot local para confirmar asistencia de clientes de WhatsApp Business. No incluye datos personales ni credenciales.

## Inicio rápido (Windows)
1. Instala Node.js 22 o superior.
2. Abre una terminal dentro del repositorio y ejecuta `npm install`.
3. Copia `clientes.ejemplo.txt` a `clientes.txt` y escribe tus números autorizados, uno por línea. Puedes incluir nombre después de punto y coma.
4. Opcional: copia `mensaje.ejemplo.txt` a `mensaje.txt` y cambia el mensaje por el de tu empresa; usa `{nombre}` para personalizar.
5. Ejecuta `npm start`. Escanea el QR desde WhatsApp Business > Dispositivos vinculados > Vincular dispositivo.
6. Opción 1: importa clientes. Opción 2: revisa la vista previa y confirma el envío. Opción 3: consulta resultados. Opción 4: exporta a `datos/asistencia.xlsx`. Mantén la PC y el bot abiertos para registrar respuestas.

## GitHub Codespaces
Abre un Codespace dentro del repositorio y ejecuta:

```bash
bash setup-codespaces.sh
npm install
npm start
```

El instalador agrega las bibliotecas de Linux que necesita Chromium, incluyendo las variantes t64 en distribuciones recientes. Si ya ejecutaste `npm install`, no hace falta repetirlo. Mantén el Codespace activo para registrar respuestas; al detenerse, el proceso se cierra.

## Importar Excel
También puedes usar `clientes.xlsx` con la primera hoja y encabezados `Telefono` y `Nombre` (opcional). Guarda los teléfonos como texto, con código de país. Los dominicanos de 10 dígitos (809, 829, 849) se normalizan automáticamente.

## Respuestas automáticas de seguimiento
La opción 6 muestra los textos, permite activar los agradecimientos automáticos a nuevas respuestas y pregunta por separado si deseas enviarlos también a los clientes ya registrados. La opción 7 los pausa. Los seguimientos se registran por estado y no se duplican; los envíos inciertos requieren revisión manual. La recuperación automática puede reconocer respuestas recibidas durante una desconexión si el historial está disponible. Si ya agradeciste manualmente a clientes, no ejecutes el envío retrospectivo sin revisar primero.

Puedes personalizar los textos creando `datos/respuesta-si.txt` y `datos/respuesta-no.txt` (archivos privados ignorados por Git). Usa `{nombre}` si lo necesitas. El reporte Excel incluye el estado de ambos seguimientos.

## Ubicación del evento
Selecciona la opción 8, pega el enlace HTTPS de Google Maps y revisa el mensaje. Escribe ENVIAR para compartir la ubicación con quienes confirmaron y activar el envío a nuevas confirmaciones. El enlace se conserva localmente en el registro, no en el repositorio. La opción 9 pausa nuevos envíos de ubicación. Se guarda un estado independiente del agradecimiento; no se envía a quienes rechazaron, no han respondido o pidieron la baja. Los envíos inciertos quedan para revisión. El Excel incluye la columna Ubicación.

## Recuperar respuestas
La opción 10 revisa hasta 100 mensajes entrantes accesibles por conversación, solo de clientes marcados para revisión o pendientes de respuesta. Ignora mensajes anteriores al intento de invitación y busca la última respuesta clara; respeta cualquier baja. Presenta una tabla de cambios propuestos y pide escribir RECUPERAR antes de guardar. No envía agradecimientos ni ubicaciones como parte de la recuperación. Las respuestas ambiguas permanecen en revisión; si no hay respuesta clara disponible, los pendientes mantienen su estado. Usa las opciones 6 y 8 si deseas hacer seguimientos no enviados posteriormente.

La opción 11 activa la recuperación automática: revisa los casos existentes inmediatamente, al conectar de nuevo y cuando se registra una nueva respuesta ambigua; la opción 12 la pausa. No genera envíos por los casos recuperados. La opción 10 sigue disponible para revisar propuestas manualmente.

## Mensajes libres
Usa la opción 13 para enviar texto, imágenes, videos, audios y documentos a un grupo de clientes registrados y autorizados o a números específicos de ese registro. Importa contactos nuevos primero con la opción 1. El envío tiene un nombre: usa un nombre nuevo para un mensaje nuevo; si repites el nombre, solo se retoman partes pendientes del mismo envío.
- Escribe un texto en la terminal o escribe ARCHIVO para leer datos/mensaje-libre.txt (multilínea).
- Para adjuntar, guarda el archivo en datos/adjuntos y escribe su nombre, incluyendo extensión. Límite de esta aplicación: 20 MB por archivo. Las imágenes y videos compatibles incluyen texto como descripción; los documentos y audios con texto se envían en dos mensajes.
- Revisa la vista previa y confirma que los destinatarios autorizaron ese contenido antes de escribir ENVIAR. No se contactan bajas. Comprueba también las solicitudes de baja recibidas mientras el bot estaba apagado.
- El registro de estos envíos es independiente de la asistencia. Tras un envío libre, las respuestas nuevas de ese cliente no se interpretan como respuestas a la invitación anterior; BAJA continúa funcionando. La recuperación histórica de esa invitación se limita a los mensajes anteriores al primer envío libre.
- La opción 14 muestra el historial y genera datos/envios-libres.xlsx. Los datos, textos y adjuntos están ignorados por Git; no publiques los archivos de clientes.
- No se reintentan partes de resultado incierto. Verifica manualmente la entrega antes de repetirlas.

## Respuestas y protección
- 1 / Sí: confirmado; 2 / No: no asistirá; BAJA: exclusión permanente en este registro. También reconoce opciones con texto adicional (por ejemplo, `1 sí iré`, `1 estaré allá`, `2 no podré asistir` y `Opción 1`). Evita confundir horas, fechas, teléfonos y opciones contradictorias.
- Otras respuestas se marcan para revisión manual. No se reenvían mensajes a clientes existentes.
- Ante una interrupción, los envíos ambiguos quedan en revisión; no se reintentan automáticamente.
- El registro y la sesión se guardan localmente y se excluyen de Git. No subas listados, códigos QR ni archivos de autenticación.
- Esta versión gestiona una campaña. Para recuperar respuestas recibidas cuando estaba apagado, usa las opciones 10 u 11; revisa manualmente las que no se puedan recuperar.
- Usa solo clientes que dieron permiso. No es una integración oficial de Meta: cambios de WhatsApp pueden interrumpirla y existe riesgo de restricción o suspensión del número empresarial. No hay garantía de entrega ni protección frente a bloqueos. Para operación empresarial estable, usa WhatsApp Business Platform oficial y plantillas aprobadas cuando corresponda.
- Prueba primero con tu propio número autorizado antes de enviar a clientes.

`npm test` ejecuta pruebas unitarias sin conectarse a WhatsApp.
