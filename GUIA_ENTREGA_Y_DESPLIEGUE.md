# Guía de entrega y despliegue en Vercel

Esta entrega corresponde a **Costos y Presupuestos de la Agencia APP de Medellín**. El ZIP trae el código, las pruebas, las plantillas y la evidencia necesaria para continuar. El esquema institucional `002` ya está instalado. La aceptación de Graph y del Excel ya se realizó con un único envío autorizado desde un ambiente aislado. La publicación en Vercel y su conexión con MySQL están pendientes.

La copia compartible usa valores de laboratorio en las plantillas. Las referencias históricas a direcciones de red se reemplazaron con ejemplos, y el aviso de Drive dirige el contacto adicional al equipo de Costos y Presupuestos. Los ejemplos de personas y documentos de identidad usan datos de prueba. Los diagnósticos antiguos con destinos fijos se excluyen del paquete. Para operar, TI entrega los destinos y valores autorizados por separado.

## 1. Recibir y preparar el proyecto

1. Verifica el SHA-256 recibido por un canal confiable y descomprime `Cuestionario_APP_Vercel.zip` en una carpeta de trabajo nueva. El archivo contiene una carpeta raíz `Cuestionario_APP/`. Comprueba que dentro estén `package.json`, `package-lock.json`, `vercel.json`, `AGENTS.md` y [el inventario de archivos](docs/INVENTARIO_PAQUETE.txt).
2. Abre `Cuestionario_APP/` en tu editor y usa esa carpeta como raíz del agente. Pídele leer [AGENTS.md](AGENTS.md), esta guía y [la guía técnica de Vercel](docs/DESPLIEGUE_VERCEL.md). El proyecto de In-Ova queda fuera de este trabajo.
3. Comprueba **Node.js 24.x** y npm. La entrega se valida con el lockfile. Los comandos de esta sección usan PowerShell. En Linux o macOS, usa `npm` y `npx` sin `.cmd`.

```powershell
Get-FileHash -Algorithm SHA256 .\Cuestionario_APP_Vercel.zip
Expand-Archive -LiteralPath .\Cuestionario_APP_Vercel.zip -DestinationPath .\costos-entrega
Set-Location .\costos-entrega\Cuestionario_APP
node --version
npm.cmd --version
npm.cmd ci
```

## 2. Pruebas y ejecución local

Ejecuta la suite estándar en una terminal nueva sin variables de MySQL institucional ni Microsoft Graph. Playwright inicia Vite en `127.0.0.1:5173` e intercepta la API con datos ficticios. Libera ese puerto antes de ejecutar la suite. Vitest difiere MySQL real a una suite explícita de laboratorio. Las pruebas de correo usan dobles de Graph o SMTP de loopback.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npx.cmd playwright install chromium
npm.cmd run test:e2e
npm.cmd run build
```

Espera 81 pruebas de Vitest y 24 de Playwright. Los 15 casos de MySQL se omiten en la ejecución estándar. La compilación produce `dist/`. Las advertencias históricas y el protocolo para correr MySQL aislado se describen en [las evidencias de pruebas](docs/PRUEBAS_V2.md).

Para ejecutar el sitio localmente, copia la plantilla y completa `SESSION_SECRET`, `ADMIN_API_TOKEN` y `MYSQL_PASSWORD` con valores **exclusivos del laboratorio** en `.env`, desde un editor privado. Genera dos valores distintos de al menos 32 caracteres mediante el gestor de secretos. `.env.example` apunta a loopback y al puerto de Compose. Conserva `MYSQL_WRITES_ENABLED=false`, `MAIL_WORKER_ENABLED=false` y `EXCEL_INCLUDE_IDENTIFICATION=false`. Para probar una radicación real en tu equipo, prepara primero el esquema aislado según el apartado siguiente.

```powershell
Copy-Item .env.example .env
# Tras completar los valores de laboratorio, en la primera terminal:
npm.cmd run dev:server
# En la segunda terminal, desde la misma raíz:
npm.cmd run dev
```

Abre **http://127.0.0.1:5173**. Express queda en `127.0.0.1:3001`. `GET /health/live` devuelve 200 aunque MySQL esté desconectado. Con escrituras apagadas, `GET /health/ready` devuelve 503. Con MySQL y el esquema de laboratorio listos, el cuerpo incluye `mysql: available`, `schema: compatible`, `registrations: writes_disabled` y `mailWorker: disabled`.

### MySQL de laboratorio y pruebas opcionales

Usa Docker Compose solo si quieres ejecutar la integración con MySQL real o radicar localmente. El Compose publica MySQL 8.4 en `127.0.0.1:3307` y usa almacenamiento temporal. Para reproducir la versión institucional, utiliza una instancia **aislada** MySQL 8.0.46 accesible únicamente por loopback y fija `MYSQL_TEST_PORT` a su puerto. Los casos crean y eliminan únicamente esquemas de prueba aleatorios.

```powershell
$labSecret = Read-Host 'Contraseña nueva y exclusiva para MySQL de laboratorio' -AsSecureString
$env:MYSQL_TEST_PASSWORD = [System.Net.NetworkCredential]::new('', $labSecret).Password
docker compose -f compose.test.yml up -d
# Espera hasta que el contenedor acepte conexiones.
$env:MYSQL_INTEGRATION = 'true'
$env:MYSQL_TEST_HOST = '127.0.0.1'
$env:MYSQL_TEST_PORT = '3307'
$env:MYSQL_TEST_USER = 'root'
npm.cmd run test:mysql
Remove-Item Env:MYSQL_INTEGRATION
```

Para la prueba manual con el frontend y backend reales, crea un esquema exclusivo en el contenedor con `docker compose -f compose.test.yml exec mysql mysql -u root -p`. Al solicitar contraseña, usa la del laboratorio. Dentro de **ese contenedor** ejecuta `CREATE DATABASE IF NOT EXISTS costos_local_demo CHARACTER SET utf8mb4;` y sal con `exit`. En `.env` confirma destino `127.0.0.1:3307`, base `costos_local_demo` y credenciales del contenedor. En una terminal dedicada sin un backend en ejecución, puedes instalar `002` **solo en ese esquema de laboratorio**.

```powershell
$env:MYSQL_HOST = '127.0.0.1'
$env:MYSQL_PORT = '3307'
$env:MYSQL_DATABASE = 'costos_local_demo'
$env:MYSQL_USER = 'root'
$env:MYSQL_PASSWORD = $env:MYSQL_TEST_PASSWORD
$env:MYSQL_WRITES_ENABLED = 'true'
try {
    npm.cmd run db:migrate -- --approve-costos-schema
    if ($LASTEXITCODE -ne 0) { throw 'La instalación del esquema de laboratorio falló.' }
} finally {
    Remove-Item Env:MYSQL_WRITES_ENABLED,Env:MYSQL_PASSWORD
}
npm.cmd run db:migrate -- --check
```

Espera `state: compatible`, `missing: []` y `problems: []`. Activa `MYSQL_WRITES_ENABLED=true` en el `.env` **solo de laboratorio** para radicar datos ficticios y deja apagado el correo. Luego restablece el indicador, detén el backend y ejecuta `docker compose -f compose.test.yml down`. Retira las variables de laboratorio de la terminal o ciérrala.

## 3. Preparar Vercel con TI

1. **Confirma autorización y propiedad.** TI y la Agencia tienen que autorizar el alojamiento externo, el tratamiento de datos personales y la región. Usa un equipo Vercel institucional y un proyecto exclusivo. Confirma quién administra despliegues, DNS, secretos, monitoreo y reversión.
2. **Confirma la red y el costo.** Acordar una única región inicial, el destino MySQL de la base `agenciaapp_costos_presupuestos`, TCP 3306 o el puerto aprobado, la CA vigente, la cuenta operativa y su límite efectivo de conexiones. Si TI permite un perímetro público restringido, incluir exclusivamente las IP de salida fijas de la región en la lista permitida del firewall. Si exige red privada, acordar una ruta privada hasta MySQL antes de publicar. Vercel Pro es el punto de partida para Cron cada minuto si TI admite esa ruta. Valida plan y costos con la [guía técnica](docs/DESPLIEGUE_VERCEL.md).
3. **Recibe secretos por separado.** TI entrega contraseña MySQL, CA, Tenant ID, Client ID y valor vigente del Client Secret por el gestor o canal seguro institucional. El operador pega los valores directamente en las variables de Vercel con acceso limitado. Registra responsables, vencimientos y rotación sin copiar valores. Genera `SESSION_SECRET`, `ADMIN_API_TOKEN` y `CRON_SECRET` como valores distintos por propósito y ambiente. Evita colocar valores reales en ZIP, GitHub, chats, capturas, comandos o registros.
4. **Elige repositorio privado o CLI.** Si se aprueba GitHub, usa un repositorio privado del equipo. Si ya existe, clónalo y copia allí el contenido del ZIP. Si el equipo aprueba iniciar uno nuevo, `git init -b main` inicializa el historial local. Antes del primer commit autorizado, revisa `git status --short --untracked-files=all` y verifica que `git check-ignore .env .env.mail` liste ambos archivos. Inicia una rama de aceptación y limita al repositorio de Costos el acceso de la integración Git. Si la fuente se mantiene fuera de GitHub, usa la CLI desde la raíz del ZIP extraído. El ZIP carece de historial y vinculación Vercel.
5. **Vincula y configura.** Con autorización y la CLI oficial aprobada, ejecuta `vercel login`, después `vercel link`, y elige el equipo institucional y su proyecto nuevo o existente. En el panel fija raíz `./`, framework **Vite**, Node.js **24.x**, instalación `npm ci`, build `npm run build`, salida `dist`, Fluid Compute y una región aprobada. `vercel.json` define la Function `api/costos.ts`, sus rutas y Cron. Con GitHub puedes conectar el repositorio desde el proyecto configurado y despliega primero una rama Preview. [Vercel CLI](https://vercel.com/docs/cli/link) · [GitHub en Vercel](https://vercel.com/docs/git/vercel-for-github)
6. **Carga el entorno.** En **Project → Settings → Environment Variables** habilita la exposición de variables de sistema y aplica [el inventario por ambiente](docs/VARIABLES_DE_ENTORNO.md). Preview usa únicamente MySQL aislado con usuario y base `costos_preview_...`, TLS y secretos propios. Production usa la base institucional y `MYSQL_SSL_MODE=VERIFY_CA` con `MYSQL_SSL_CA_BASE64`. Empieza con `MYSQL_POOL_LIMIT=2`, ambos indicadores de escrituras y correo en `false`, y la hoja de identificación apagada. Marca secretos de Preview y Production como privados. Protege Preview y define con TI cómo restringir `/api/admin/*`. [Variables de entorno en Vercel](https://vercel.com/docs/environment-variables) · [Protección de despliegues](https://vercel.com/docs/deployment-protection)
7. **Dominio y Cron.** El dominio canónico aprobado se configura en **Settings → Domains**. Usa exactamente los registros DNS que entregue Vercel y verifica HTTPS. Fija `APP_ORIGIN=https://<dominio>` sin barra final. En **Settings → Cron Jobs** confirma la ruta `/api/cron/mail` y la expresión `* * * * *`. Vercel programa Cron para Production en UTC y usa `CRON_SECRET` como Bearer. Mantén apagado el worker y asegúrate de que la política de red permite al programador llegar al endpoint protegido. [Dominios](https://vercel.com/docs/domains/working-with-domains/add-a-domain) · [Cron protegido](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs)

## 4. Aceptación y conectividad desde Vercel

**Preview autorizado.** Desde la raíz vinculada ejecuta `vercel deploy` o usa una rama de Preview. Abre la URL HTTPS exacta del despliegue que coincide con `APP_ORIGIN`. Si omitiste esa variable, usa la URL indicada por `VERCEL_URL`, en vez de un alias de rama. Verifica los endpoints en el navegador autenticado si Preview está protegido. Con la aprobación de pruebas y con el esquema ya instalado en MySQL **aislado**, habilita las escrituras solo en Preview, despliega de nuevo, diligencia un formulario ficticio y comprueba la respuesta, la idempotencia y el Excel. Confirma que el correo queda pendiente y que la ruta Cron devuelve 404 en Preview. Restablece la configuración de ese ambiente al terminar.

**Conectividad institucional autorizada.** Prueba desde el entorno y región definitivos tras aprobar la ruta y los permisos. Preview por diseño queda separado de producción. Cuando se autorice una publicación cerrada, usa `vercel deploy --prod` con `MYSQL_WRITES_ENABLED=false` y `MAIL_WORKER_ENABLED=false`. La comprobación de `/health/ready` consulta MySQL y metadatos en solo lectura, con la CA configurada. Si TI autoriza además una sesión de diagnóstico con las credenciales institucionales desde una estación aprobada, el comando de esquema de solo lectura es `npm run db:migrate -- --check`. Espera `state: compatible`, `missing: []` y `problems: []`. **La migración institucional ya se aplicó.** Para comprobar versión y cifrado de sesión, TI puede ejecutar `SELECT VERSION(), DATABASE();` y `SHOW SESSION STATUS WHERE Variable_name IN ('Ssl_version','Ssl_cipher');` en una sesión autorizada usando `VERIFY_CA`.

```powershell
$base = 'https://<dominio-o-url-autorizada>'
curl.exe -sS -i "$base/health/live"
curl.exe -sS -i "$base/health/ready"
curl.exe -sS -i "$base/api/session"
curl.exe -sS -i "$base/api/cron/mail"
```

| Comprobación                                           | Resultado esperado                                                                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /health/live`                                     | HTTP 200 y `http: alive`.                                                                                                                                                                              |
| `GET /health/ready` con ambiente cerrado y configurado | HTTP 503 con `mysql: available`, `schema: compatible`, `registrations: writes_disabled` y `mailWorker: disabled`. Verifica los campos. El 503 solo también puede indicar un problema de configuración. |
| `GET /api/session`                                     | HTTP 200 y cookie `costos_session` firmada, `Secure`, `HttpOnly` y `SameSite=Strict` en Vercel.                                                                                                        |
| `GET /api/cron/mail`                                   | HTTP 404 en Preview con el entorno válido. HTTP 401 sin Bearer en Production con secreto válido. El programador autenticado debe obtener `state: disabled` mientras el correo permanezca apagado.      |
| `GET /api/admin/radicados`                             | HTTP 401 sin Bearer. Un operador autorizado puede verificar la ruta pasando el token desde una herramienta que lo lea del gestor seguro.                                                               |
| Excel en Preview                                       | `GET /api/admin/requests/<UUID>/excel` con el Bearer administrativo devuelve el Excel de la solicitud ficticia. Verifica `Respuestas`; la hoja `Identificación` está apagada por defecto.              |

Si falla la conexión, verifica con TI la región, la ruta, la lista de IP, el esquema y el certificado. Mantén `VERIFY_CA`, ambos indicadores apagados y verifica que el pool use dos conexiones como máximo por instancia antes de medir su crecimiento con réplicas. Registra la evidencia del borde de Vercel, los estados HTTP y la verificación del Cron en el panel.

## 5. Activación controlada y reversión

1. **Radicaciones.** Con autorización separada, cambia `MYSQL_WRITES_ENABLED=true` en Production y redepliega. Espera HTTP 200 en `/health/ready` con `registrations: ready`. Deja `MAIL_WORKER_ENABLED=false`. La prueba que consuma el primer radicado institucional requiere permiso y una ventana acordada.
2. **Correo.** TI confirma vigencia de la credencial y restringe con Exchange App RBAC el permiso efectivo `Mail.Send` al remitente `notificacionesmop@app.gov.co`. Verifica que no haya permisos globales equivalentes. Con autorización de activación, configura `MAIL_WORKER_ENABLED=true`, redepliega y verifica `mailWorker: enabled`, ejecución del Cron y el historial. Graph `202` significa aceptación. Usa el buzón o la traza de Exchange para confirmar la recepción. La aceptación real anterior ya está documentada. Cualquier nuevo envío real requiere autorización.
3. **Si algo falla.** Deshabilita el Cron en Vercel y aplica la contención aprobada para rutas públicas o administrativas. Pon ambos indicadores en `false`, redepliega una revisión segura y confirma las respuestas del modo cerrado. Considera que las invocaciones activas pueden terminar y que los despliegues anteriores pueden conservar sus variables. Comprueba las banderas antes de restaurar una versión o promocionar un alias. Conserva los datos, radicados, contador e historial; reconcilia pendientes antes de reactivar. [Reversión en Vercel](https://vercel.com/docs/instant-rollback)

## Pendientes que TI debe cerrar

- Autorizar Vercel, región, régimen de datos y acceso al formulario. Aprobar de forma separada la hoja `Identificación` si se requiere.
- Asignar equipo, proyecto, repositorio privado si aplica, responsables, dominio y DNS. Aprobar costos, monitoreo y protección de Preview y administración.
- Proveer base y cuenta independientes para Preview. Confirmar destino institucional, CA, rutas, permisos efectivos, límite de veinte conexiones, respaldo de las tres tablas y restauración aislada.
- Entregar los secretos por un canal privado, restringir el alcance de Graph en Exchange, confirmar la salida HTTPS a Entra y Graph y definir rotación y conciliación de envíos inciertos.
- Autorizar en ventanas separadas Preview, conectividad institucional de solo lectura, publicación cerrada, radicaciones y procesamiento de correo.

## Mensaje para iniciar con tu agente

> Abre la raíz de Costos y Presupuestos y lee AGENTS.md, GUIA_ENTREGA_Y_DESPLIEGUE.md y docs/DESPLIEGUE_VERCEL.md. Verifica la copia con npm ci, TypeScript, ESLint, Vitest, Playwright y build. Conserva la aplicación existente. Informa primero qué falta confirmar con TI y solicita autorización antes de cualquier despliegue. La migración institucional 002 ya está aplicada. Mantén las escrituras y el correo de Production apagados y usa únicamente MySQL aislado para las pruebas de Preview.
