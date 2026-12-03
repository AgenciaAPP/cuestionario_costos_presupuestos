# Guía de despliegue institucional

Esta guía conserva el escenario de servidor dedicado como referencia. La plataforma acordada para la publicación es Vercel. [Procedimiento vigente para Vercel](DESPLIEGUE_VERCEL.md)

Esta guía propone un primer despliegue con un nodo de aplicación y el MySQL institucional existente. TI debe confirmar el servidor, la red y la ventana antes de ejecutar los pasos. La migración `002` ya está aplicada. El correo con Graph y la apertura del Excel se aceptaron con un radicado ficticio en un entorno aislado. [Evidencia de aceptación](PRUEBAS_V2.md#aceptación-de-microsoft-graph--3-de-diciembre-de-2026)

## 1. Capacidad, sistema y dependencias

| Componente          | Indispensable                                                                                                                                                                                                                                                                  | Recomendación para el piloto                                                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Nodo de aplicación  | Un host o servicio administrado con capacidad para el frontend estático, Node.js y un proxy HTTPS. Como mínimo **propuesto**, 2 vCPU, 2 GiB de RAM y 20 GiB SSD si la compilación se hace fuera del servidor. Este punto de partida supone baja concurrencia y MySQL separado. | 4 GiB de RAM si el host también compila. Medir uso real de CPU, memoria, disco y cola antes de ampliar audiencia o réplicas.                                                                                       |
| Sistema operativo   | Una plataforma con parches de seguridad, una cuenta de servicio y un supervisor.                                                                                                                                                                                               | Ubuntu Server 24.04 LTS con Nginx y `systemd`. Si TI exige Windows Server, usar IIS o el proxy aprobado y un servicio Windows supervisado por TI.                                                                  |
| Node.js y librerías | Node.js compatible con el proyecto y `npm ci` con `package-lock.json`. El arranque actual ejecuta TypeScript mediante `tsx`, incluido en la instalación completa.                                                                                                              | Node.js **24 LTS** con el último parche que apruebe TI. Referencia de validación local: Node.js `24.19.0` y npm `12.2.1`. Verificar la versión instalada y conservar el archivo de bloqueo de la versión liberada. |
| MySQL               | Acceso al esquema `agenciaapp_costos_presupuestos` en MySQL institucional, InnoDB y TLS con la CA de TI. La versión verificada es `8.0.46`.                                                                                                                                    | Mantener el pool en cinco conexiones por proceso. Confirmar con TI la cuota efectiva de la cuenta y reservar margen para verificaciones y recuperación.                                                            |
| Correo              | Microsoft Graph con identidad de aplicación y certificado TLS válido. Confirmación de `Mail.Send` restringido al buzón remitente antes de abrir el worker.                                                                                                                     | Validar credenciales desde el host final sin enviar correo y acordar quién recibe alertas y confirma la primera entrega.                                                                                           |

Las cifras del nodo son una propuesta de dimensionamiento, pendiente de prueba de capacidad con el tráfico previsto. El almacenamiento de MySQL, los respaldos y su retención se dimensionan con TI por separado. Chromium y las herramientas de prueba quedan en desarrollo o en el entorno de aceptación. [Ciclo de Ubuntu](https://ubuntu.com/about/release-cycle) · [Líneas de Node.js](https://nodejs.org/en/about/previous-releases)

## 2. Red y dominios

| Origen → destino                                                         | Puerto o protocolo                                | Condición                                                                                                                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Navegador → dominio del aplicativo                                       | TCP `443`, HTTPS                                  | Indispensable. Certificado para el nombre asignado por TI. TCP `80` es opcional para redirección o validación del certificado, según el método de TI.                                |
| Proxy → API                                                              | TCP `3001` en `127.0.0.1` en el diseño de un nodo | Indispensable. Si se separan, usar interfaz o red privada con firewall y confirmar el puerto. La API y las rutas de salud quedan fuera del acceso directo público.                   |
| Host de aplicación → MySQL institucional                                 | TCP `3306`, TLS `VERIFY_CA`                       | Indispensable. TI confirma el host, las rutas, el origen permitido y el certificado CA. Se valida la cadena de confianza.                                                            |
| Host de aplicación → `login.microsoftonline.com` y `graph.microsoft.com` | TCP `443`, HTTPS                                  | Indispensable para el correo. Confirmar DNS y el mecanismo saliente aprobado. Si hay proxy de salida obligatorio, validar el acceso desde el servicio real antes de habilitar Graph. |
| Entorno de compilación → registro npm autorizado                         | TCP `443`, HTTPS                                  | Indispensable donde se ejecute `npm ci`. Puede ser un espejo aprobado por TI.                                                                                                        |
| Navegador → OpenStreetMap y Google Drive                                 | TCP `443`, HTTPS                                  | Verificar que la política de la red permita el mapa y los enlaces de documentación del flujo. El backend conserva los enlaces ingresados.                                            |

TI debe asegurar DNS y sincronización horaria conforme a su estándar. La ruta administrativa debe pasar por un control de red u otro acceso institucional autorizado y por el token del backend. Revisar el límite de **20 envíos por IP cada 15 minutos**. Con el código actual, un proxy no confiado puede concentrarlos en la IP del proxy. Si el uso esperado supera ese límite compartido, el equipo debe acordar una solución de proxy confiable y validarla antes de abrir. Un límite en el gateway protege el servicio, pero por sí solo no elimina el límite compartido del backend.

## 3. Configuración privada

Completar `.env` desde [la plantilla del backend](../.env.example) mediante un archivo o un gestor de secretos al que pueda acceder la cuenta del servicio. Mantener una ruta de trabajo estable para que `dotenv` encuentre el archivo. Las variables de despliegue del proceso tienen prioridad sobre el archivo.

| Variables                                                                     | Valor o decisión                                                                                                                                                                            |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`, `HOST`, `PORT`, `APP_ORIGIN`                                      | `production`, `127.0.0.1`, `3001` y el origen HTTPS exacto que entregue TI, sin ruta ni barra final.                                                                                        |
| `SESSION_SECRET`, `ADMIN_API_TOKEN`                                           | Valores independientes de al menos 32 caracteres. Mantener el secreto de sesión estable entre versiones. Proteger y rotar el token administrativo por un canal privado.                     |
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`                    | Parámetros confirmados por TI. Usar el esquema ya instalado y la cuenta de ejecución con `SELECT`, `INSERT`, `UPDATE` sobre sus tres tablas.                                                |
| `MYSQL_PASSWORD` o `MYSQL_CREDENTIALS_FILE`                                   | Inyección privada de contraseña o archivo de credenciales protegido y externo al directorio de la aplicación.                                                                               |
| `MYSQL_SSL`, `MYSQL_SSL_MODE`, `MYSQL_SSL_CA_FILE`, `MYSQL_POOL_LIMIT`        | `true`, `VERIFY_CA`, ruta absoluta al PEM aprobado y `5`. Mantener activa la verificación TLS.                                                                                              |
| `MAIL_TRANSPORT`, `SMTP_REQUIRE_TLS`                                          | `graph` y `true`. La validación del backend en producción exige el segundo valor aunque el envío Graph use HTTPS.                                                                           |
| `MYSQL_WRITES_ENABLED`, `MAIL_WORKER_ENABLED`, `EXCEL_INCLUDE_IDENTIFICATION` | `false` en el montaje inicial. Cada habilitación requiere la autorización correspondiente. El formato con identificación queda sujeto a la aprobación institucional sobre datos personales. |

Para Graph, preparar `.env.mail` con [su plantilla](../.env.mail.example). El backend busca ese archivo en la raíz del código desplegado. Puede ser un enlace a un archivo privado administrado por TI. Completar `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` con el **valor** vigente, `MAIL_TRANSPORT=graph`, `MAIL_FROM=notificacionesmop@app.gov.co` y `MAIL_TEST_TO=costosypresupuestos@app.gov.co`, nombre histórico de la variable que fija el destinatario. TI aplica Exchange App RBAC al remitente y retira el permiso global equivalente. Confirmar responsable, vencimiento y rotación del secreto. [Exchange App RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac)

Dar acceso a secretos solo a operadores autorizados y a la cuenta del proceso. En Linux, una opción es un directorio privado `0750` y archivos `0640` con propietario y grupo controlados. Mantener secretos fuera de `dist/`, de variables `VITE_*`, de la versión publicada y de los logs. Si los archivos se enlazan desde un directorio compartido de configuración, verificar que el servicio pueda resolver y leer sus destinos y que el servidor web solo sirva `dist/`.

## 4. Instalación y proxy

1. TI aprovisiona el entorno y entrega una versión identificada del proyecto. Preparar una versión candidata con los dos indicadores de escritura y correo en `false`. Conservar la versión anterior y la configuración privada para reversión.
2. Desde la raíz de la versión, ejecutar `node --version`, `npm --version`, `npm ci` y `npm run build`. Publicar `dist/` como sitio estático. El proceso de Node.js conserva su código y dependencias privadas. Las dependencias instaladas para el runtime deben corresponder al sistema operativo y arquitectura del host.
3. Instalar el proxy y el certificado con la política de TI. Mantener `/api` en el mismo origen del frontend. La configuración siguiente es una plantilla para un solo nodo. Sustituir los marcadores antes de validarla con `nginx -t`.

```nginx
server {
    listen 443 ssl;
    server_name <DOMINIO_APROBADO>;
    ssl_certificate <RUTA_CADENA_PEM>;
    ssl_certificate_key <RUTA_LLAVE_PEM>;
    root /opt/costos/current/dist;
    client_max_body_size 2m;

    location ~ /\. { return 404; }
    location ^~ /health/ { return 404; }
    location = /api/admin { return 404; }

    location ^~ /api/admin/ {
        allow <RED_ADMIN_APROBADA_CIDR>;
        deny all;
        proxy_pass http://127.0.0.1:3001;
    }
    location ^~ /api/ {
        proxy_pass http://127.0.0.1:3001;
    }
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Si un balanceador precede a Nginx, TI debe definir dónde se comprueba la identidad del cliente y dónde se restringe administración. Usar la red real del operador con una política de IP confiable o un gateway institucional. Verificar que el cliente conserve HTTPS y que el `Origin` llegue intacto a la API. [Documentación de `proxy_pass`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)

### Servicio supervisado

Ejemplo de unidad `costos.service`. Las rutas y la cuenta son propuestas a validar con TI. Usar la ruta absoluta al Node.js autorizado.

```ini
[Unit]
Description=Agencia APP Costos y Presupuestos
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=costos
Group=costos
WorkingDirectory=/opt/costos/current
Environment=NODE_ENV=production
ExecStart=/usr/bin/node --import tsx server/index.ts
Restart=on-failure
RestartSec=5s
TimeoutStopSec=90s
NoNewPrivileges=true
UMask=0077

[Install]
WantedBy=multi-user.target
```

En el montaje autorizado con ambos indicadores en `false`, validar la unidad con `systemd-analyze verify`, instalarla, ejecutar `systemctl daemon-reload` y `systemctl enable --now costos.service`. Consultar `systemctl status costos.service` y `journalctl -u costos.service`. El supervisor entrega `SIGTERM` al proceso para que deje de reservar trabajo, espere las operaciones en curso y cierre el pool. Verificar el cierre en preproducción. [Supervisión con systemd](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)

## 5. Verificación, monitoreo y recuperación

- **Preapertura de solo lectura.** Desde el host y la cuenta finales, ejecutar `npm run db:migrate -- --check`. Exigir salida `0` y esquema `compatible`. Revisar permisos efectivos y el destino con TI. La ruta `--check` solo consulta el esquema. Verificar `http://127.0.0.1:3001/health/live` con `200` y `/health/ready` con `503`, `writes_disabled`, MySQL disponible, esquema compatible y worker apagado. Verificar los accesos HTTPS, el inicio de sesión del formulario y la restricción de administración en el proxy.
- **Graph sin envío.** TI comprueba el ámbito de Exchange y autentica desde el host real. Puede invocar únicamente `authenticate()` de `graphTransport(await readGraphMailConfig())`, cerrar el transporte y registrar el éxito o un código filtrado. La recepción del Excel se verificará con el primer correo autorizado de producción. Un `202` registra aceptación por Graph y la confirmación del buzón acredita la entrega. [API `sendMail`](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)
- **Monitoreo indispensable.** Alertar por pérdida de liveness, degradación inesperada de readiness, saturación del pool, errores de autenticación, `429`, reservas vencidas y antigüedad de la cola. Establecer umbrales, destinatarios y guardia de soporte. Guardar eventos y códigos filtrados. Excluir secretos, tokens, encabezados de autorización y respuestas del formulario de logs y trazas. El `503` por mantenimiento debe distinguirse de una caída.
- **Respaldo y recuperación indispensables.** TI define los objetivos de pérdida de datos y tiempo de recuperación, la retención aplicable y el mecanismo de recuperación a un punto en el tiempo si corresponde. Respaldar cifradas las tres tablas en conjunto y ensayar la restauración aislada. Conciliar radicados emitidos, contadores, pendientes e intentos antes de reabrir. Para un envío incierto, contrastar historial y `Message-ID` con operaciones de correo antes de reactivarlo.
- **Opcional según capacidad.** Un entorno de preproducción permanente, un panel centralizado de métricas, más espacio para logs, un gateway administrado o una segunda réplica. Medir el consumo y revisar cuota de conexiones y límites de correo antes de agregarlos.

## 6. Activación autorizada y reversión

1. **Abrir radicación en piloto.** Con autorización y evidencia de preapertura, cambiar `MYSQL_WRITES_ENABLED=true`, conservar `MAIL_WORKER_ENABLED=false` y recargar el servicio. Exigir readiness `200` y un piloto de acceso controlado. Verificar el primer radicado **real** autorizado, su persistencia y estado de correo `pending`.
2. **Iniciar el worker.** Con autorización y alcance de Graph verificado, cambiar `MAIL_WORKER_ENABLED=true`, recargar y verificar `mailWorker: enabled`. Comprobar que la primera entrega conserva el radicado y que la aceptación y la recepción quedan registradas por separado. Abrir al resto de la audiencia cuando los responsables aprueben el piloto.
3. **Activar la hoja de identificación en otra decisión.** Si la Agencia aprueba incorporar los cinco datos al Excel, establecer `EXCEL_INCLUDE_IDENTIFICATION=true` y recargar. La opción se aplica a la generación del adjunto y a la descarga administrativa, incluidas regeneraciones futuras. Los archivos ya entregados conservan su contenido.
4. **Revertir según la falla.** Apagar `MAIL_WORKER_ENABLED` si el problema es el correo. Para fallos de radicación, cerrar el acceso en el proxy y restablecer ambos indicadores a `false`. Recargar en forma ordenada y verificar liveness y readiness. Conservar el esquema, los registros confirmados y la cola. Si es necesario volver a la versión anterior, comprobar su compatibilidad con el esquema existente. Evitar reprocesar entregas de resultado incierto hasta conciliarlas.

## 7. Información exacta para solicitar a TI

1. **Infraestructura:** disponibilidad de host o plataforma, ambiente, SO y versión, arquitectura, vCPU, RAM, disco, cuenta de servicio, ruta de despliegue y método para supervisión y actualizaciones.
2. **Acceso:** dominio público o interno, audiencia y volumen esperado, DNS, emisión y renovación TLS, proxy o gateway, límite por cliente y red o grupo autorizado para administrar.
3. **Red:** origen del host, destino MySQL y reglas de firewall, DNS, sincronización horaria, HTTPS hacia Entra y Graph y acceso al registro npm aprobado o a su espejo.
4. **MySQL:** host, puerto, base, versión, cuenta de runtime y sus privilegios, cuota efectiva, CA y vencimiento, mecanismo privado de credenciales, responsable de respaldos y objetivos de restauración.
5. **Microsoft Graph:** tenant, aplicación, origen privado del secreto vigente, caducidad y responsable de rotación, evidencia del alcance de Exchange App RBAC y remitente y destinatario aprobados.
6. **Operación y datos:** responsables de aprobación y soporte, ventana, prueba piloto y reversión, alertas y escalamiento, acceso a la evidencia, plazos de retención y aprobación expresa para la hoja `Identificación`.

[Plan y decisiones de operación](OPERACION_V2.md#plan-de-puesta-en-producción)
