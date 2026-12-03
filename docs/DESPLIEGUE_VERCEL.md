# Despliegue de Costos y Presupuestos en Vercel

Esta guía prepara la publicación. Los pasos que crean un proyecto, vinculan un repositorio, cambian DNS o abren producción requieren autorización de la Agencia APP. El despliegue inicial usa escrituras y correo deshabilitados.

## Arquitectura

| Componente | Configuración en Vercel |
| --- | --- |
| React y Vite | El preset Vite ejecuta `npm run build` y publica `dist/`. El navegador usa la API del mismo origen. |
| Express y Node.js | Una Function Node.js 24 con Fluid Compute en `api/costos.ts`. Las reescrituras mapean `/api/*` y `/health/*` a esa Function. El punto de entrada exporta la aplicación Express. `npm run dev:server` y el transporte SMTP local siguen disponibles. |
| Cookies y administración | La cookie firmada conserva `HttpOnly`, `Secure`, `SameSite=Strict` y ruta `/api`. Mantener un `SESSION_SECRET` estable en todos los despliegues de un ambiente. Las rutas administrativas conservan el token Bearer, requieren controles de acceso aprobados por TI y quedan bajo el dominio HTTPS de la aplicación. |
| MySQL y radicación | Las tres tablas existentes, el bloqueo anual, las transacciones y la idempotencia permanecen como fuente de verdad. La Function comprueba el esquema por metadatos. La publicación y el arranque carecen de pasos de migración. |
| Excel y Graph | ExcelJS genera el adjunto en memoria desde los datos persistidos. Graph usa OAuth 2.0 de aplicación, un remitente fijo y caché de tokens por instancia. |
| Disponibilidad | `/health/live` mide HTTP. `/health/ready` separa MySQL, esquema, radicaciones y correo. Un `503` con `registrations: writes_disabled` es esperado antes de habilitar escrituras. |

[Vite](https://vercel.com/docs/frameworks/frontend/vite) · [Node.js Runtime](https://vercel.com/docs/functions/runtimes/node-js) · [Versiones de Node.js](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) · [Fluid Compute](https://vercel.com/docs/fluid-compute)

### Correo por invocaciones

1. Express persiste la solicitud con el correo pendiente en la misma transacción. Después de responder con el radicado confirmado, `waitUntil` permite intentar procesar un correo elegible de la cola. La recuperación depende del trabajo persistido y de Cron.
2. En Production, Vercel solicita `GET /api/cron/mail` cada minuto en UTC con `Authorization: Bearer <CRON_SECRET>`. El endpoint solo acepta GET autenticado y no crea sesiones. Cada ejecución procesa hasta tres reservas, deja de iniciar nuevas a los 60 segundos y tiene un máximo de 120 segundos en la plataforma. La entrega por instancia es de una en una. Las transacciones de reserva con `FOR UPDATE SKIP LOCKED` y sus tokens protegen frente a instancias, despliegues y ejecuciones simultáneas.
3. Los reintentos previstos se registran en MySQL con un máximo de cinco intentos y conservan el radicado. Ante `429` se respeta `Retry-After` para el registro afectado y se pausa el envío en la instancia que recibió el límite. Cada instancia tiene su propia caché y pausa. Si Cron se omite o una instancia se reinicia, las próximas invocaciones vuelven a consultar el estado persistente.
4. Graph `202` representa aceptación. La recepción se confirma en el buzón o mediante trazabilidad de Exchange. Un resultado incierto o una reserva Graph vencida tras diez minutos queda para revisión con `GRAPH_SEND_UNCERTAIN`. Esto cubre la interrupción entre la aceptación y la confirmación en MySQL. Antes de usar la reactivación administrativa, TI debe conciliar el intento mediante el historial, el identificador del mensaje cuando esté disponible y la trazabilidad de Exchange. El radicado queda intacto.

[Tareas en segundo plano](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#waituntil) · [Operación de Cron](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) · [API de Graph](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)

### Red y conexiones

- Vercel necesita salida TCP al destino MySQL y puerto `3306` o al puerto que TI asigne, con la CA entregada por TI. `VERIFY_CA` verifica la cadena de confianza y conserva el comportamiento de identidad acordado para el certificado institucional. Habilitar HTTPS 443 saliente a `login.microsoftonline.com` y `graph.microsoft.com`. El navegador usa el dominio publicado por HTTPS para comunicarse con el backend. [Configuración VERIFY_CA](INTEGRACION_MYSQL_VERIFY_CA.md)
- Si TI autoriza un perímetro público restringido, usar **Static IPs** en una región y permitir exclusivamente el par de IP de salida de esa región en el firewall de la base. Vercel aplica las Static IPs por proyecto, incluso a Preview. Separar los proyectos o la conectividad cuando TI requiera aislamiento de red, además de usar cuentas y bases independientes. Si el servidor solo admite una ruta privada, evaluar Secure Compute y una ruta concreta aprobada con TI. La función por sí sola no establece una ruta hacia la red institucional. [Static IPs](https://vercel.com/docs/networking/static-ips) · [Secure Compute](https://vercel.com/docs/networking/secure-compute)
- Configurar una sola región inicial aprobada por TI, medir latencia y reservar conexiones para administración. Vercel inicia con **2 conexiones por instancia**, admite configurar hasta 5 y reutiliza el pool de `mysql2` con `attachDatabasePool` y 5 segundos de inactividad. El pool y la caché de disponibilidad son por instancia. Ocho instancias a 2 conexiones pueden ocupar 16 de las 20 informadas. Dos despliegues de producción simultáneos también se suman. Validar con TI el límite efectivo de la cuenta y monitorear conexiones y errores de saturación antes de aumentar concurrencia. El pool acota la espera a 25 solicitudes, con 10 segundos para establecer conexión y plazos más cortos en el sondeo de disponibilidad. [Pools y Fluid Compute](https://vercel.com/kb/guide/connection-pooling-with-functions)
- El limitador de Express es por instancia. TI debe definir política de acceso al formulario y reglas de firewall de Vercel para el límite agregado y la administración. Mantener el acceso del Cron a su ruta autenticada aun cuando se usen protecciones del proyecto. [Firewall](https://vercel.com/docs/vercel-firewall)

## Variables privadas por ambiente

Configurar en **Project → Settings → Environment Variables**. Marcar las credenciales como sensibles en Preview y Production, limitar quién puede editarlas y revisar los cambios antes de redesplegar. Los nombres siguientes corresponden al backend. Mantener el prefijo `VITE_` reservado para valores públicos.

| Variable | Development | Preview | Production |
| --- | --- | --- | --- |
| `VERCEL_ENV`, `VERCEL_URL` | Sistema si se usa Vercel CLI. `npm run dev:server` funciona sin ellas. | Variables de sistema de Vercel. | Variables de sistema de Vercel. |
| `APP_ORIGIN` | `http://127.0.0.1:5173` en Vite local. | Omitir para usar `https://${VERCEL_URL}` o fijar el origen HTTPS exacto de la URL que se probará. | Dominio HTTPS canónico, sin ruta ni barra final. Abrir el formulario desde ese dominio. |
| `SESSION_SECRET`, `ADMIN_API_TOKEN` | Valores privados propios, mínimo 32 caracteres. | Generar valores exclusivos de Preview. | Generar valores exclusivos de Production. Mantener la firma de la sesión estable entre despliegues para conservar el acceso asociado al navegador y los reintentos. |
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` | MySQL de laboratorio. El punto de entrada de Vercel en Development exige loopback. | Servidor aislado, con nombre de base **y usuario** empezando por `costos_preview_`. Cuenta con permisos sobre esa base únicamente. | Destino aprobado por TI, base exacta `agenciaapp_costos_presupuestos` y cuenta operativa asignada. |
| `MYSQL_SSL_MODE`, `MYSQL_SSL_CA_BASE64` | Según el laboratorio. Node local admite `MYSQL_SSL_CA_FILE` como alternativa. | TLS con la CA de Preview, `VERIFY_CA` o `VERIFY_IDENTITY` según el certificado. | `VERIFY_CA` y Base64 del PEM institucional completo. |
| `MYSQL_POOL_LIMIT` | 5 por defecto para el backend local. | `2` inicial en Vercel. | `2` inicial en Vercel, techo 5. |
| `MYSQL_WRITES_ENABLED` | `false` inicialmente. | `false` inicialmente. `true` solo para pruebas con la base aislada. | `false` hasta autorización de radicación. |
| `MAIL_WORKER_ENABLED` | `false` por defecto recomendado. SMTP de laboratorio por `.env` cuando se requiera. | `false`. El runtime impide habilitarlo. | `false` hasta autorización de correo. |
| `MAIL_TRANSPORT` | `smtp` en el laboratorio local existente. | La Function fuerza Graph con el worker apagado. | La Function fuerza `graph`. |
| `CRON_SECRET` | Omitir. | Omitir. | Generar valor aleatorio de al menos 32 caracteres, distinto al token administrativo. Vercel lo usa automáticamente como Bearer. |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | Omitir en pruebas SMTP. | Omitir. | Directorio, aplicación y **valor** del secreto vigente de Entra. Cargar antes de habilitar el worker, bajo custodia de TI. |
| `MAIL_FROM`, `MAIL_TEST_TO`, `GRAPH_SENDER_ID` | Omitir si se usa SMTP local. | Omitir. | `MAIL_FROM=notificacionesmop@app.gov.co`, `MAIL_TEST_TO=costosypresupuestos@app.gov.co`. `GRAPH_SENDER_ID` es opcional y, si se fija, debe ser igual al remitente autorizado. `MAIL_TEST_TO` es el nombre histórico de la variable del destinatario de Graph. |
| `EXCEL_INCLUDE_IDENTIFICATION` | `false` o `true` para revisar la hoja ficticia. | `false` inicialmente. | `false` hasta aprobación institucional de la hoja de identificación. |

`NODE_ENV` lo controla el runtime. Mantener `SMTP_REQUIRE_TLS` en su valor predeterminado `true`. En Vercel usar `MYSQL_PASSWORD` y `MYSQL_SSL_CA_BASE64` en lugar de `MYSQL_CREDENTIALS_FILE` y `MYSQL_SSL_CA_FILE`. `.env`, `.env.mail`, certificados y archivos de credenciales quedan fuera del repositorio y del despliegue. Para preparar la CA desde un puesto autorizado con el portapapeles administrado por TI, ejecutar `[Convert]::ToBase64String([IO.File]::ReadAllBytes('<ruta-privada-al-PEM>')) | Set-Clipboard`, pegar en la variable sensible y limpiar el portapapeles con `Set-Clipboard -Value ''`. La CA codificada en Base64 conserva el certificado original.

[Ambientes](https://vercel.com/docs/deployments/environments) · [Variables sensibles](https://vercel.com/docs/environment-variables/sensitive-environment-variables) · [Variables de sistema](https://vercel.com/docs/environment-variables/system-environment-variables)

## Procedimiento de publicación

1. **Aprobación y repositorio.** Confirmar los puntos de TI indicados abajo. Revisar archivos versionados con `git ls-files` en el repositorio autorizado. Incluir `api/`, `server/`, `src/`, `public/` si existe, `vercel.json`, `.vercelignore`, `index.html`, `package.json`, `package-lock.json` y configuraciones de compilación. Excluir credenciales, certificados, artefactos de prueba y `node_modules`. Si se usa GitHub, importar solo el repositorio privado de Costos y Presupuestos a un equipo institucional, proteger la rama de producción y limitar el acceso del conector al repositorio aprobado.
2. **Proyecto.** Crear y vincular un proyecto vacío con `vercel link` autenticado en el equipo institucional. En el panel seleccionar raíz del proyecto, preset **Vite**, Node.js **24.x**, Fluid Compute habilitado, una región y `npm ci` como comando de instalación. `vercel.json` fija la compilación, la salida, las rutas y el cron. En **Settings → Environment Variables** activar **Automatically expose System Environment Variables** y cargar los valores de la tabla. Proteger Preview en **Settings → Deployment Protection** y usar la cuenta MySQL aislada. Si se integra GitHub, conectar el repositorio al proyecto ya configurado y probar primero desde una rama de Preview.
3. **Validación en Preview.** Verificar la página inicial, carga de recursos, `/api/session` y cookies, `/health/live` y `/health/ready`. Con permiso de escritura solo en la base de Preview, presentar un formulario ficticio, repetir la misma solicitud, validar Excel desde la ruta administrativa y comprobar que el registro conserve el correo pendiente. Probar Cron sin token y confirmar ausencia de ejecución en Preview. Verificar ausencia de variables privadas en recursos estáticos y observar latencia y conexiones de MySQL.
4. **Producción cerrada.** Asignar el dominio aprobado en **Settings → Domains**, aplicar exactamente los registros DNS indicados por Vercel y confirmar HTTPS. Configurar `APP_ORIGIN` con ese origen. Publicar la revisión aprobada con `MYSQL_WRITES_ENABLED=false` y `MAIL_WORKER_ENABLED=false`. Confirmar que el dominio canónico sirve el sitio y que `/health/live` devuelve 200. `/health/ready` debe responder 503 con `mysql: available`, `schema: compatible`, `registrations: writes_disabled` y `mailWorker: disabled`. Si MySQL falla, TI debe comprobar la ruta, las IP permitidas, la CA y la cuenta desde esa región. La comprobación de disponibilidad es de solo lectura.
5. **Cron y observación previa.** En **Settings → Cron Jobs** confirmar `/api/cron/mail`, frecuencia de un minuto y destino de producción. Sin Bearer debe devolver 401. Con el encabezado inyectado por Vercel y worker apagado, devuelve `state: disabled`. Exigir autenticación de Entra desde la red final cuando TI lo autorice, mediante obtención de token sin llamar a `sendMail`. Confirmar alcance Exchange App RBAC para el remitente y la eliminación de permisos globales equivalentes que amplíen ese alcance. [RBAC de Exchange](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac)
6. **Activación autorizada.** Habilitar `MYSQL_WRITES_ENABLED=true` en Production y redeplegar. Confirmar `registrations: ready` y worker deshabilitado. La primera radicación institucional requiere la ventana y autorización acordadas. Habilitar después `MAIL_WORKER_ENABLED=true`, redeplegar y confirmar `mailWorker: enabled`, el historial y la primera entrega autorizada en el buzón. Los cambios de variables se aplican a nuevos despliegues. Evitar una ventana con dos versiones capaces de escribir.

Con la CLI oficial instalada y las autorizaciones de cada etapa, ejecutar desde la raíz del proyecto.

```bash
vercel login
vercel link
# Elegir el equipo institucional y crear o vincular el proyecto.
# Completar red, variables y protección en el panel antes de publicar.
vercel deploy
# Solo al llegar a la etapa de producción cerrada y con ambos indicadores en false:
vercel deploy --prod
```

Comprobar las rutas publicadas en el ambiente que corresponda.

```bash
BASE_URL='https://<dominio-aprobado>'
curl -sS -i "$BASE_URL/health/live"
curl -sS -i "$BASE_URL/health/ready"
curl -sS -i "$BASE_URL/api/session"
curl -sS -i "$BASE_URL/api/cron/mail"
```

[Vincular un proyecto](https://vercel.com/docs/cli/link) · [Comando de despliegue](https://vercel.com/docs/cli/deploy) · [Vercel con GitHub](https://vercel.com/docs/git/vercel-for-github) · [Dominio personalizado](https://vercel.com/docs/domains/working-with-domains/add-a-domain) · [Deployment Protection](https://vercel.com/docs/deployment-protection)

### Operación, límites y reversión

- **Plan.** Pro es el punto de partida si TI acepta Static IPs. Permite Cron por minuto. La tarifa pública consultada es USD 20/mes de plataforma para Pro, con un asiento y USD 20 de crédito, más USD 100/mes por proyecto si se necesitan Static IPs y transferencia a tarifa regional. Secure Compute requiere cotización Enterprise. Cada minuto supone alrededor de 43.200 invocaciones programadas en un mes de 30 días. Revisar cargos de CPU, memoria, invocaciones, transferencia y observabilidad. [Pro](https://vercel.com/docs/plans/pro-plan) · [Precios de Cron](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) · [Precios de Functions](https://vercel.com/docs/functions/usage-and-pricing)
- **Límites.** La Function se configura para 120 segundos. La plataforma aplica 4,5 MB a los cuerpos de Function. Express limita el JSON a 2 MB. Validar en Preview el Excel más grande previsto, tanto la descarga como la aceptación por Graph. Un lote procesa hasta tres correos. Antes de incrementar su tamaño, comprobar las edades de los pendientes, la capacidad de MySQL y los límites del proveedor. [Límites de Functions](https://vercel.com/docs/functions/limitations)
- **Monitoreo y respaldos.** Alertar por cambios de liveness y readiness, errores `503`, conexiones MySQL, Cron omitidos, reservas vencidas, `GRAPH_SEND_UNCERTAIN`, `429` y antigüedad de `pending`. Registrar códigos técnicos agregados y limitar acceso a logs. Mantener respaldos consistentes de las tres tablas con TI y verificar su restauración aislada con objetivos RPO/RTO aprobados.
- **Reversión.** Deshabilitar Cron en el panel y bloquear entrada temporalmente si se requiere contención inmediata. Restablecer ambos indicadores a `false` y publicar una revisión segura. Esperar el fin de las ejecuciones activas y confirmar disponibilidad en modo cerrado. Un rollback de Vercel puede recuperar la configuración histórica del despliegue. Verificar sus indicadores antes de promocionarlo y controlar los alias de despliegues anteriores. Conservar los radicados confirmados y revisar pendientes y reservas antes de volver a habilitar. [Instant Rollback](https://vercel.com/docs/instant-rollback)

## Confirmaciones pendientes con TI y Agencia APP

| Responsable | Confirmación requerida |
| --- | --- |
| Agencia APP, seguridad y protección de datos | Autorizar Vercel como alojamiento externo de datos personales, región y condiciones contractuales. Definir acceso al formulario, uso de la hoja `Identificación`, retención y quién puede consultar o regenerar un Excel. |
| TI, redes y MySQL | Confirmar región, endpoint y puerto accesibles desde la Function, IP fija o ruta privada, firewall, CA y rotación. Confirmar el límite efectivo de 20 para la cuenta, permisos sobre esta base, monitoreo y cuenta/base de Preview completamente separadas. |
| TI, Entra y Exchange | Confirmar identidad de aplicación, secreto vigente, `Mail.Send` limitado efectivamente al remitente, salida HTTPS y responsable de conciliación y rotación. |
| TI, dominio y operación | Confirmar dominio, propietarios del equipo Vercel y del repositorio, protección de Preview y rutas administrativas, presupuesto, alertas, respaldo, ventana de activación y responsables de reversión. |
