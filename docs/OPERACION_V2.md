# Configuración y operación V2

> Actualización: las instrucciones de conexión, nombres de tablas y migración institucional se reemplazan por [INTEGRACION_MYSQL_VERIFY_CA.md](INTEGRACION_MYSQL_VERIFY_CA.md). No ejecutar la migración inicial ni habilitar escrituras en la base institucional sin autorización. Este documento conserva la descripción general de V2.

## Arquitectura y decisiones

La auditoría encontró React 19, TypeScript, Vite, React Hook Form, Zod, reglas condicionales en `src/domain/flow.ts`, borrador local y adaptadores simulados. No había backend, MySQL ni servicio SMTP. Se conservan los componentes, preguntas, modalidades, mapa, revisión, aviso inicial, logotipo, correo institucional y estilos existentes. El documento histórico está en `README_V1.md`; sus instrucciones de simulación ya no corresponden al sistema actual.

El frontend llama a `/api` en el mismo origen. Vite reenvía esas rutas al puerto 3001 en desarrollo. Express recibe un contrato JSON estricto (`src/domain/submission.ts`), reconstruye los valores activos y vuelve a validar **todas las reglas** de `flow.ts`. Los campos ocultos se limpian antes de persistir. La hora de radicación la determina el servidor, no `metadata.submittedAt`.

MySQL conserva la solicitud y su trabajo de correo en la misma transacción. El worker del backend genera un Excel nuevo en memoria por solicitud, lo adjunta y registra el resultado. No necesita un navegador abierto ni una descarga. El archivo puede regenerarse mediante el endpoint administrativo. No se escriben documentos sensibles en carpetas públicas.

## Preparación

Requisitos: Node.js 22.13+ (recomendado 24 LTS), npm, MySQL 8.0+ con InnoDB (recomendado 8.4), acceso SMTP institucional. Ejecutar desde la raíz del proyecto. En PowerShell con restricciones de scripts, usar `npm.cmd` y `npx.cmd`.

```powershell
npm.cmd ci
Copy-Item .env.example .env
```

Completar `.env` con los parámetros reales suministrados por TI. No hay credenciales institucionales incluidas. Generar **dos valores distintos** para `SESSION_SECRET` y `ADMIN_API_TOKEN`, por ejemplo ejecutando dos veces:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

Guardar esos valores solo en `.env` privado o en el gestor de secretos del servidor. Mantener `SESSION_SECRET` estable entre despliegues: cambiarlo invalida el acceso por sesión a los proyectos anteriores. La cédula, el nombre y el correo los escribe directamente el solicitante; no constituyen autenticación ni verificación de identidad.

## MySQL y migración

TI provisiona la base con `utf8mb4` y la cuenta de migración. Configurar el destino y las credenciales privadas según la guía institucional. El siguiente comando revisa el esquema seleccionado con consultas de solo lectura y funciona con las escrituras deshabilitadas. [Configuración y procedimiento de migración](INTEGRACION_MYSQL_VERIFY_CA.md#procedimiento-de-migración-002-y-recuperación).

```powershell
npm.cmd run db:migrate -- --check
```

La migración vigente `server/migrations/pending/002_costos_institutional.sql` define estas tablas.

- `costos_contadores_anuales` contiene año, último consecutivo y actualización.
- `costos_radicados` conserva el radicado, la identidad, las respuestas, la clave de idempotencia y el estado de entrega.
- `costos_intentos_correo` registra los intentos y sus resultados.

La cuenta de aplicación puede operar con `SELECT`, `INSERT` y `UPDATE` en esas tres tablas. El ejecutor de `002` conserva las tablas compatibles, solo crea las que faltan y se detiene si detecta incompatibilidades. `001` se conserva como antecedente. Los cambios futuros de esquema requieren una migración versionada independiente.

La secuencia anual se inserta si no existe, se bloquea con `SELECT ... FOR UPDATE`, se asigna el siguiente valor y se inserta la solicitud. La actualización de secuencia y solicitud se confirman juntas. Las restricciones únicas cubren `(year, sequence)`, `reference` e `idempotency_key`. Un fallo revierte la transacción; un radicado confirmado nunca se reutiliza por un error SMTP. El año usa `America/Bogota`, incluso en el límite del 1 de enero UTC. Los BIGINT se procesan como cadenas/BigInt para no perder precisión; a partir del límite entero seguro la API administrativa devuelve el consecutivo como cadena.

Fundamento del bloqueo: [documentación oficial de MySQL](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html).

## Correo institucional

Configurar de forma independiente:

| Variable                                     | Uso                                                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------- |
| `SMTP_HOST`, `SMTP_PORT`                     | Servidor y puerto autorizados por TI                                                    |
| `SMTP_SECURE=true`                           | TLS implícito, normalmente puerto 465                                                   |
| `SMTP_SECURE=false`, `SMTP_REQUIRE_TLS=true` | STARTTLS obligatorio, normalmente puerto 587                                            |
| `SMTP_USER`, `SMTP_PASSWORD`                 | Usuario y contraseña normal o de aplicación, según el proveedor                         |
| `SMTP_FROM`                                  | Dirección remitente autorizada; debe ser una dirección de correo, sin nombre decorativo |
| `SMTP_TO`                                    | Receptor; por defecto `costosypresupuestos@app.gov.co`                                  |
| `SMTP_AUTH_TYPE`                             | `password` u `oauth2`                                                                   |
| `MAIL_WORKER_ENABLED`                        | Activa/desactiva el procesamiento de la cola                                            |

Si se requiere OAuth2, TI debe registrar la aplicación y conceder el permiso SMTP del proveedor. Configurar `SMTP_OAUTH_CLIENT_ID`, `SMTP_OAUTH_CLIENT_SECRET`, `SMTP_OAUTH_REFRESH_TOKEN` y, cuando corresponda, `SMTP_OAUTH_TOKEN_URL`. También se admite `SMTP_OAUTH_ACCESS_TOKEN`; un token aislado requiere renovación externa antes de su expiración y recarga del proceso. No se crea una pantalla pública para obtener o almacenar estos secretos. La política del tenant puede exigir habilitar SMTP AUTH, consentimiento administrativo o un flujo específico de credenciales; eso debe verificarse con TI. Esta implementación admite XOAUTH2 y renovación por refresh token; no implementa por sí sola el inicio de sesión OAuth ni el flujo client-credentials de cada proveedor.

## Correo con Microsoft Graph

El backend admite Microsoft Graph v1.0 con `Mail.Send` de aplicación. Copiar [`.env.mail.example`](../.env.mail.example) a `.env.mail` en la raíz y completar `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` y `AZURE_CLIENT_SECRET` con la credencial renovada y vigente confirmada por TI. `AZURE_CLIENT_SECRET` contiene el valor del secreto. El archivo privado está excluido por `.gitignore`. El backend lo lee sin incorporar sus valores a las variables del frontend. Mantener acceso al archivo limitado a la cuenta del servicio y custodiar el secreto según el proceso de TI.

Si Entra devuelve `AADSTS7000215`, confirmar con TI que el dato guardado corresponde a **Valor** del secreto vigente del mismo registro de aplicación. El portal presenta por separado el identificador del secreto. Tras una rotación, recargar el proceso que lee el archivo y verificar la autenticación antes de procesar entregas. [Errores de autenticación de Entra](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes)

La configuración del backend selecciona `MAIL_TRANSPORT=graph` en `.env` o en el entorno del servicio. `.env.mail` declara también el transporte y debe coincidir con los buzones fijados por el adaptador. El remitente es `notificacionesmop@app.gov.co` y el destinatario `costosypresupuestos@app.gov.co`. `MAIL_TRANSPORT=smtp` mantiene el transporte anterior para un entorno aislado. La apertura de la radicación y el inicio del worker institucional requieren autorización.

El adaptador obtiene el token mediante `client_credentials` para `https://graph.microsoft.com/.default`. Lo conserva en memoria y lo renueva al necesitarlo antes del vencimiento. Reutiliza el mensaje del sistema, incluido HTML, alternativa de texto, `Message-ID` estable y el Excel, en un MIME codificado en Base64. Solo llama a `POST /v1.0/users/{sender}/sendMail` para el remitente fijado. La respuesta `202` se registra como `sent` y significa aceptación por Graph. La recepción se confirma en el buzón o mediante la trazabilidad de Exchange que gestione TI. [Autenticación de aplicación](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow) · [API `sendMail`](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)

Ante `401` de envío, se descarta el token para el siguiente intento programado. Ante `429`, la cola conserva el intento y programa el siguiente respetando `Retry-After` y el intervalo local de reintento. El mismo proceso pausa temporalmente sus llamadas durante ese plazo. Una denegación de permisos, un `5xx` de envío o un resultado incierto de red o tiempo de espera queda en `failed` para revisión manual. Comparar el `Message-ID` y el historial antes de reactivar. Si Graph aceptó el mensaje pero MySQL no registró la confirmación, la recuperación de una reserva vencida puede volver a procesarlo. La aceptación de Graph y el estado de MySQL son operaciones independientes. [Throttling en Graph](https://learn.microsoft.com/en-us/graph/throttling)

Para la aceptación real, usar MySQL 8.0.46 de loopback, una sola solicitud ficticia y el buzón autorizado. Confirmar primero la renovación del secreto y una autenticación válida. Ejecutar una sola reserva y entrega con el asunto prefijado `PRUEBA`, sin arrancar el bucle del worker. Conservar la copia del Excel y verificar respuesta de Graph, historial de correo y radicado por separado. Si el resultado es incierto, conciliar con TI antes de considerar otro envío. Detener el entorno de pruebas y comprobar de solo lectura que el esquema institucional sigue compatible y vacío.

Antes de abrir producción, TI debe acotar el permiso con **Exchange App RBAC** y el rol `Application Mail.Send` limitado a `notificacionesmop@app.gov.co`. Los permisos globales de Entra son aditivos. TI debe revisar y retirar el permiso global equivalente al aplicar el alcance por buzón, y verificar el permiso efectivo. [RBAC de aplicaciones en Exchange Online](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac)

Referencias: [SMTP y TLS en Nodemailer](https://nodemailer.com/smtp), [OAuth2 en Nodemailer](https://nodemailer.com/smtp/oauth2).

La API puede radicar con SMTP apagado o incompleto si MySQL, el esquema y la política de escrituras lo permiten. El worker requiere `MAIL_WORKER_ENABLED=true`, credenciales de SMTP completas para el método configurado y autorización para radicar. Antes de reservar trabajo consulta el mismo estado de disponibilidad. Un correo se marca como enviado al recibir la aceptación de SMTP. Los rebotes posteriores se supervisan en el proveedor.

## Ejecutar

En dos terminales:

```powershell
npm.cmd run dev:server
```

```powershell
npm.cmd run dev
```

Abrir `http://127.0.0.1:5173`; usar ese mismo origen en `APP_ORIGIN`. Sin MySQL no se informa éxito y el borrador se conserva.

Para producción:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run start:server
```

El runtime TypeScript usa `tsx`, por lo que estos scripts requieren la instalación completa de `npm ci`. Servir `dist/` mediante un servidor web HTTPS y reenviar `/api` al backend privado. Usar Vite solo para desarrollo. Configurar `NODE_ENV=production`, `APP_ORIGIN` con el origen HTTPS real y TLS para MySQL. Microsoft Graph utiliza HTTPS; mantener `SMTP_REQUIRE_TLS=true` por la validación actual de configuración del backend. El backend permanece en loopback por defecto. Supervisar el proceso y esperar su cierre ordenado en despliegues.

La sesión usa una cookie firmada, `HttpOnly`, `SameSite=Strict` y `Secure` en producción. No hay tokens administrativos en el frontend. Express no confía ciegamente en `X-Forwarded-For`: detrás de un proxy, configurar en el despliegue una lista explícita de proxies confiables si se requiere limitación por IP individual. Hasta entonces el límite se aplica a la IP del proxy. Para varias réplicas, añadir límite global en gateway/WAF: el límite incluido es por proceso (300 consultas y 20 envíos por IP cada 15 minutos; administración limitada adicionalmente).

## API

Todos los cuerpos y respuestas son JSON salvo la descarga Excel. Las peticiones POST del formulario requieren `Origin` igual a `APP_ORIGIN`. Primero hacer `GET /api/session` y conservar la cookie; así una respuesta de envío perdida no pierde también la pertenencia a la sesión.

| Método y ruta                                | Acceso y resultado                                                          |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| `GET /api/session`                           | Inicializa la sesión; no devuelve su secreto                                |
| `POST /api/requests`                         | Valida, radica y responde `201` con radicado definitivo y estado del correo |
| `GET /api/projects`                          | Hasta 100 proyectos recientes de la misma sesión                            |
| `GET /api/admin/radicados?anio=2026`         | Bearer administrativo; último confirmado y siguiente estimado               |
| `GET /api/admin/requests/:uuid`              | Bearer administrativo; identidad, respuestas, radicado y estado             |
| `GET /api/admin/requests/:uuid/excel`        | Bearer administrativo; regenera `.xlsx`                                     |
| `POST /api/admin/requests/:uuid/retry-email` | Bearer administrativo; reactiva solo estados `failed`, responde `202`       |

Autorización administrativa: `Authorization: Bearer <ADMIN_API_TOKEN>`. Usar herramientas privadas de TI; no incorporar el token en URLs, código del navegador o ejemplos versionados. Los UUID internos se consultan en MySQL mediante herramientas autorizadas. No existe búsqueda pública de solicitudes por cédula, correo o radicado predecible.

Ejemplos completos en `docs/solicitud.example.json`, `docs/respuesta.example.json` y `docs/radicados.example.json`. La clave `metadata.idempotencyKey` debe ser un UUID nuevo por solicitud y se conserva **sin cambios** en cada reintento. Un cambio de contenido para la misma clave produce `409` con `code: IDEMPOTENCY_CONFLICT`. La API devuelve también `receipt` si la solicitud confirmada pertenece a la sesión actual. Una sesión distinta recibe el error sin datos del radicado. Reenviar el contenido original desde la sesión propietaria recupera el mismo radicado. La fecha del navegador se omite al asignar el año y la fecha de radicación.

Estados HTTP: `422` validación, `409` conflicto de idempotencia/reintento incompatible, `401` administración sin autorización, `403` origen o proyecto no autorizado, `413` cuerpo demasiado grande, `429` límite de uso, `503` no se pudo confirmar la operación. Un error de transporte puede ocurrir después del commit: reintentar exactamente el mismo payload recupera el radicado existente.

## Borradores y proyectos anteriores

El borrador compartido del navegador conserva el formato V2 y le agrega una revisión. Las pestañas comparan la revisión bajo un bloqueo Web Locks antes de guardar o eliminar. Si cambió, las respuestas de la pestaña se conservan en `sessionStorage` y el formulario pide cargar la versión compartida o reemplazarla de forma explícita. Una versión compartida con un envío pendiente se protege contra reemplazo. La copia de pestaña se puede recuperar al recargar esa pestaña. En navegadores sin Web Locks la aplicación avisa que el guardado se limita a la pestaña.

Cuando el envío tiene resultado incierto, se conserva la carga exacta para reintentar. Un `409` permite regresar y revisar las respuestas con la misma clave. Cuando el servidor reconoce un radicado de la sesión actual, el formulario muestra su número sin presentar las respuestas modificadas como confirmadas. Si se perdió la sesión, conserva las respuestas y usa la sesión original o contacta al Equipo de Costos. Comenzar deliberadamente otro formulario crea una clave nueva.

Se mantiene la clave local `agencia-app:costos:draft:v1` y se conservan el UUID y la carga pendiente cuando existen. Los borradores previos se pueden restaurar. El guardado compartido ocurre al cambiar respuestas y `pagehide` conserva una copia de pestaña cuando hay cambios sin guardar. Un formulario vacío protege la información guardada. Se valida la estructura al restaurar y se vuelve a solicitar la confirmación final.

Antes de enviar se guarda el payload exacto. Si falla la conexión, se bloquea la edición de ese envío para recuperar el mismo resultado tras recargar; un rechazo de validación permite corregir. El borrador se elimina automáticamente solo después de la confirmación del servidor. Se conserva el descarte **voluntario y confirmado** existente para borradores aún no enviados; no está permitido mientras un envío tenga resultado incierto. En equipos compartidos, el usuario debe descartar borradores y cerrar/limpiar la sesión del sitio al finalizar: localStorage y la cookie de proyectos no son una cuenta personal autenticada.

La lista de modificaciones conserva el selector existente y utiliza los registros reales de esta sesión. No consulta datos por cédula y no muestra las personas/proyectos ficticios de V1. Para consultar proyectos históricos desde otros equipos se necesita una futura integración autenticada institucional; el sistema no infiere esa autorización de conocer una cédula. La posición de atención que mostraba V1 era simulada: ahora se informa que esa consulta no está disponible y se permite continuar. No hay integración con una cola operativa de gestión de proyectos definida por TI.

## Excel y límites

Cada pregunta **aplicable a la ruta diligenciada** corresponde a una columna, en el orden de los pasos originales. Los opcionales activos vacíos conservan su columna. La ubicación incluye coordenadas y dirección en su celda. Las selecciones múltiples se separan por saltos de línea y los enlaces Drive se conservan completos como texto. La hoja `Respuestas` sigue dedicada a las preguntas. Cédula, nombre y correo están en el cuerpo del correo y en MySQL.

El encabezado queda resaltado, la primera fila congelada, hay filtro y ajuste de texto. Los textos se escriben como cadenas OOXML, nunca objetos fórmula; se conserva incluso el contenido que empieza por `=`, `+`, `-` o `@`. Las respuestas aceptadas se conservan completas. Para respetar el límite de una celda Excel, los campos de texto admiten hasta 32000 caracteres (nombre 200, correo 254, cédula 5–15 dígitos, conservando ceros). El servidor rechaza exceso, no trunca silenciosamente. Los textos muy largos se consultan completos en la barra de fórmulas o ampliando la fila; Excel limita la altura visible de una fila.

### Identificación opcional en el Excel

La implementación local agrega una pestaña `Identificación` con dos columnas, `Dato` y `Valor`, al habilitar `EXCEL_INCLUDE_IDENTIFICATION=true`. El valor predeterminado es `false`. `Respuestas` conserva sus encabezados, orden, formato y contenido por cada ruta de la encuesta. La pestaña usa los datos persistidos al generar el adjunto y la descarga administrativa.

| Dato                   | Fuente y presentación                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Número de radicado     | `reference`, como texto.                                                                                                    |
| Fecha de radicación    | `registeredAt`, convertida a `America/Bogota` y rotulada con la zona. Es una fecha Excel con formato `dd/mm/yyyy hh:mm:ss`. |
| Nombre del solicitante | `payload.applicant.name`, como texto.                                                                                       |
| Número de cédula       | `payload.applicant.document`, como texto para conservar ceros iniciales.                                                    |
| Correo electrónico     | `payload.applicant.email`, como texto.                                                                                      |

El generador usa campos existentes. El área de Costos y el responsable de datos deben aprobar el uso y la circulación del archivo con identificadores antes de activar la hoja en producción. Aplicar los mismos permisos a los adjuntos y a la descarga administrativa. El ejemplo se regeneró desde una copia aislada de MySQL y la hoja `Respuestas` coincide con la del Excel enviado en la aceptación. [Evidencia de la verificación](PRUEBAS_V2.md#excel-con-identificación-opcional)

## Cola persistente y recuperación

`pending` → `sending` → `sent`. Un error reintentable devuelve el trabajo a `pending` hasta completar cinco intentos. Un error que requiere revisión queda en `failed`. Las esperas base son 30, 60, 120 y 240 segundos y Graph puede indicar un plazo mayor con `Retry-After`. El worker consulta cada cinco segundos y reserva trabajos con `FOR UPDATE SKIP LOCKED`. La reserva vence a los diez minutos, el intento abandonado pasa a `expired` al recuperarlo y un token antiguo no puede confirmar una reserva nueva. Una reactivación administrativa reinicia los intentos y añade `manual_retry`. La transacción de reserva utiliza `READ COMMITTED` únicamente durante esa operación. [Causa y corrección del interbloqueo](INTEGRACION_MYSQL_VERIFY_CA.md#causa-del-interbloqueo-en-la-cola-de-correo).

En Vercel el envío breve tras la radicación y el Cron cada minuto comparten la misma cola. Una reserva Graph vencida o un resultado incierto se marca para revisión; el operador concilia con Exchange antes de reactivarla. En el proceso continuo local, una confirmación perdida en MySQL puede provocar otro envío al recuperar la reserva. Se conserva el radicado original y se reutiliza un `Message-ID` estable para facilitar la conciliación. [Correo por invocaciones](DESPLIEGUE_VERCEL.md#correo-por-invocaciones)

Los logs guardan eventos y códigos permitidos. Revisar `costos_intentos_correo` y `costos_radicados.last_error_code` con acceso administrativo. Mantener copias de seguridad cifradas de las tablas y de la secuencia, y restaurar contadores y solicitudes juntos. Acordar con la Agencia la política de conservación y eliminación, y mantener el aviso de tratamiento y la confirmación.

## Verificación de disponibilidad

Ambos endpoints responden con `Cache-Control: no-store` y prescinden de la sesión del formulario. `GET /api/session` sigue inicializando la cookie para el frontend. Su respuesta de compatibilidad `ready: true` indica que se atendió esa ruta.

| Ruta                | Resultado                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /health/live`  | `200` y `http: alive` cuando el proceso HTTP responde. Funciona con MySQL caído y durante mantenimiento.    |
| `GET /health/ready` | `200` cuando `registrations` es `ready`. En los demás casos devuelve `503` con los mismos campos de estado. |

| Campo           | Estados                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mysql`         | `available`, `unavailable`, `timeout`.                                                                                                                                                                                          |
| `schema`        | `compatible`, `missing`, `partial`, `incompatible`, `unchecked`, `timeout`. `unchecked` significa que la verificación no concluyó.                                                                                              |
| `mysqlWrites`   | `available`, `read_only`, `unknown`. Se basa en `read_only` y `super_read_only` de MySQL.                                                                                                                                       |
| `writesEnabled` | Valor de `MYSQL_WRITES_ENABLED` para este proceso.                                                                                                                                                                              |
| `registrations` | `ready`, `writes_disabled`, `mysql_unavailable`, `schema_unavailable`, `mysql_read_only`. Si la política impide escribir, `writes_disabled` tiene prioridad y los campos de MySQL y esquema siguen informando su propio estado. |
| `mailWorker`    | `disabled` por configuración, `unconfigured` por configuración incompleta del transporte, `blocked` si el servicio de radicación no está listo o `enabled` cuando puede consultar trabajo.                                      |

El sondeo usa la configuración TLS y el mismo pool de la API, limitado a cinco conexiones. Verifica la base seleccionada, los indicadores de solo lectura y el contrato de las tres tablas en `information_schema`. Comprueba motores InnoDB, columnas y atributos, orden y unicidad de índices, visibilidad y claves foráneas. Las solicitudes concurrentes comparten un sondeo por proceso. El plazo total es de 1,5 segundos. El resultado de base y esquema sanos se conserva diez segundos, y el de fallo dos. Si la adquisición termina fuera de plazo se libera inmediatamente. Si una consulta agota su tiempo se descarta esa conexión. Los sondeos posteriores permiten recuperar readiness sin reiniciar.

Un `200` indica que los requisitos observados de radicación y su configuración están listos. Los privilegios efectivos de escritura y la entrega de correo se verifican por separado. `enabled` expresa que el worker está habilitado para consultar trabajo. El sondeo solo realiza lecturas y su respuesta contiene estados fijos. En una caída dentro de la ventana de caché, una operación real aún puede fallar y devolver un error genérico. El formulario conserva el borrador y la clave de reintento.

El proxy de producción puede consultar estas rutas por una interfaz interna. Configurar liveness como señal de proceso y readiness como condición para admitir radicaciones. Durante mantenimiento, `503` con `writes_disabled` es esperado aunque liveness responda `200`.

## Revisión de seguridad y decisiones de operación

La revisión de esta etapa mantiene los mecanismos de acceso actuales. Estas decisiones deben quedar acordadas antes de abrir producción.

| Control                       | Estado y propuesta                                                                                                                                                                                                                                                                                                                                        | Responsable                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Acceso al formulario          | La cookie firmada vincula borradores y solicitudes a una sesión. La identificación diligenciada es declarativa. Definir si la encuesta es pública o interna. Si es interna, aplicar la restricción acordada en el proxy, red o proveedor de identidad antes de abrir el acceso.                                                                           | Agencia APP define audiencia. TI aprueba e implementa la barrera.                      |
| Acceso administrativo         | La API administrativa permite consultar solicitudes y Excel y reactivar correos con un token compartido. Limitar su alcance de red y los operadores autorizados. Registrar las acciones administrativas sin guardar cédulas, respuestas ni encabezados de autorización.                                                                                   | Agencia APP designa responsables. TI configura red y auditoría.                        |
| Token compartido              | Su posesión concede acceso y el token no identifica al operador individualmente. Custodiarlo en el gestor de secretos, limitar destinatarios y definir rotación y revocación. Evaluar credenciales individuales en una etapa aprobada.                                                                                                                    | TI administra el secreto y la rotación. Agencia APP define quién tiene acceso.         |
| Borradores y datos personales | El borrador persistente no expira por sí solo. La copia de conflicto se mantiene en la pestaña. Acordar vigencia y manejo en equipos compartidos, limitar el acceso a MySQL, correo y Excel, y acordar retención y eliminación de datos y respaldos.                                                                                                      | Agencia APP define política y aviso. TI aplica controles y almacenamiento.             |
| Permisos MySQL                | La cuenta institucional tenía permisos amplios en el diagnóstico anterior. Probar y delegar una cuenta de ejecución con `SELECT`, `INSERT`, `UPDATE` sobre las tres tablas, y una cuenta de migración separada con permisos para DDL y referencias. Mantener otros esquemas fuera del alcance. El sondeo pasó con esos permisos mínimos en MySQL aislado. | TI autoriza y aplica los permisos.                                                     |
| HTTPS y red                   | Definir nombre DNS, certificado, terminación TLS, `APP_ORIGIN` y proxies confiables. El backend debe quedar detrás del proxy y la API conservar su origen previsto. Mantener VERIFY_CA para MySQL según lo aprobado y acordar con TI una eventual verificación de identidad si el certificado lo permite.                                                 | TI configura y verifica HTTPS, red y CA.                                               |
| Microsoft Graph institucional | Envío, recepción en el buzón autorizado y apertura del Excel confirmados. Queda pendiente limitar `Mail.Send` al buzón remitente, revisar la rotación de credenciales y verificar red y permisos desde el host definitivo.                                                                                                                                | TI administra Exchange y Entra. Agencia APP autoriza el inicio del worker.             |
| Errores y monitoreo           | La aplicación registra códigos filtrados. Incorporar alertas por readiness prolongadamente degradado, tiempos de espera del pool, antigüedad de pendientes, reservas vencidas y fallos del transporte. Evitar datos del formulario en logs, trazas y métricas.                                                                                            | TI configura alertas. Agencia APP define tiempos de respuesta y destinatarios.         |
| Recuperación                  | Ensayar corte y restauración. Respaldar y restaurar juntos radicados, contadores e historial. Tras corte de red, recuperar con la misma clave y sesión. Ante correo ambiguo, revisar el historial y el buzón antes de reactivar.                                                                                                                          | TI ensaya la restauración. Agencia APP concilia radicados oficiales y casos de correo. |

## Plan de puesta en producción

La publicación acordada es en Vercel. Consultar la [guía de despliegue en Vercel](DESPLIEGUE_VERCEL.md) para configuración por ambiente, red, Cron y activación. Las comprobaciones de salida que siguen documentan el plan anterior de servidor dedicado.

**Punto de partida.** La migración `002` está aplicada. La última comprobación institucional de solo lectura confirmó las tres tablas compatibles y vacías. En la aceptación se radicó con el frontend y backend reales sobre MySQL aislado, Graph aceptó el correo y el usuario confirmó su recepción y la apertura del Excel. Las escrituras y el worker seguirán deshabilitados hasta una autorización de puesta en producción. [Migración institucional](INTEGRACION_MYSQL_VERIFY_CA.md#evidencia-de-la-migración-institucional) · [Aceptación funcional](PRUEBAS_V2.md#aceptación-de-microsoft-graph--3-de-diciembre-de-2026)

### Requisitos de salida y responsables

| Responsable               | Requisito pendiente                                                                                                                                                                                                                                                                                                                                                     | Evidencia antes de abrir                                                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Agencia APP y TI          | Aprobar ventana, responsables de soporte, audiencia del formulario y acceso administrativo. Revisar aviso, retención de solicitudes y borradores, acceso al buzón y circulación de Excel. Resolver si se habilita la hoja opcional de identificación en producción.                                                                                                     | Aprobación de apertura y política de manejo y acceso.                                                                                                                                                                                |
| TI, infraestructura       | Aprovisionar servidor y cuenta de servicio supervisada. Configurar DNS, certificado HTTPS, origen exacto en `APP_ORIGIN` y proxy del mismo origen. Publicar solo `dist/`, enrutar `/api` al backend privado y reservar los health checks para monitoreo interno. Restringir `/api/admin` a operadores y redes autorizados, y aplicar límites por cliente en el gateway. | HTTPS y cookies de producción correctos, sesión y rutas verificadas, acceso administrativo limitado y archivos privados inaccesibles desde HTTP.                                                                                     |
| TI, base de datos         | Confirmar red desde el host final, TLS `VERIFY_CA`, acceso a la CA y `MYSQL_POOL_LIMIT=5` por proceso. Dar a la cuenta de ejecución solo `SELECT`, `INSERT` y `UPDATE` sobre las tres tablas. Mantener separada la cuenta de migraciones.                                                                                                                               | `db:migrate -- --check` con código `0`, esquema `compatible` y permisos efectivos revisados desde el host final mediante una comprobación de solo lectura.                                                                           |
| TI, correo e identidad    | Configurar `MAIL_TRANSPORT=graph` y el secreto vigente en `.env.mail` privado. Permitir HTTPS saliente hacia Entra y Graph desde el servicio. Aplicar Exchange App RBAC `Application Mail.Send` limitado a `notificacionesmop@app.gov.co`, retirar el permiso global equivalente y verificar el alcance efectivo.                                                       | TI confirma identidad, alcance y rotación. Autenticación desde el host final mediante `client_credentials` sin `sendMail`.                                                                                                           |
| TI, seguridad y operación | Custodiar `.env`, `.env.mail`, CA, credenciales de MySQL, `SESSION_SECRET` estable y el token administrativo. Configurar respaldo cifrado de las tres tablas en conjunto y ensayar restauración aislada con objetivos de recuperación aprobados.                                                                                                                        | Restauración verificada con los contadores y el historial consistentes. Alertas y responsables definidos para errores de Graph, respuestas `429`, pérdida de disponibilidad de MySQL, acumulación de pendientes y reservas vencidas. |

### Secuencia de activación tras autorización

1. **Montaje cerrado.** Instalar la versión aprobada con `npm ci` y compilar. Mantener `MYSQL_WRITES_ENABLED=false` y `MAIL_WORKER_ENABLED=false`. Verificar por HTTPS el origen, el proxy y el flujo de navegación, y por lectura confirmar el destino MySQL, su esquema y permisos. Esperar `/health/live` `200` y `/health/ready` `503` con `registrations: writes_disabled` y `mailWorker: disabled`. El `503` esperado debe mantener cerrada la admisión de radicaciones.
2. **Apertura controlada.** Con autorización explícita, habilitar `MYSQL_WRITES_ENABLED` y recargar el servicio supervisado con el worker aún deshabilitado. Confirmar readiness `200` y monitorear la primera solicitud real autorizada. Verificar persistencia, consecutivo y estado `pending` sin crear radicados ficticios en producción.
3. **Inicio del correo.** Con autorización explícita y el alcance de Graph verificado, habilitar `MAIL_WORKER_ENABLED` y recargar. Confirmar `mailWorker: enabled`, revisar la primera entrega pendiente, el historial y la aceptación por Graph. Usar la recepción en el buzón institucional como confirmación de entrega. Abrir al resto de la audiencia cuando los responsables aprueben el resultado.
4. **Contención y recuperación.** Ante fallos de correo, apagar el worker y recargar para conservar pendientes y radicados. Ante fallos de radicación o de integridad, cerrar la admisión y deshabilitar ambas opciones. Conciliar envíos inciertos con el historial y el `Message-ID` antes de reactivar. Si hay que restaurar, recuperar juntos contadores, solicitudes e intentos y conciliar radicados ya emitidos antes de abrir nuevamente.

[RBAC de aplicaciones de Exchange Online](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac) · [Códigos de aceptación y entrega de Graph](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)
