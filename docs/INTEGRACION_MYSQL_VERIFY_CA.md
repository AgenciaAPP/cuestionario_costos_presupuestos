# Integración institucional MySQL

**El 27 de noviembre de 2026 se aplicó y verificó la migración 002. Las escrituras de la API y el worker de correo permanecen deshabilitados.**

## Evidencia de la migración institucional

El 27 de noviembre de 2026 se aplicó `002` en `agenciaapp_costos_presupuestos` con la cuenta `costos_presupuestos`. La conexión a MySQL `8.0.46` se verificó con `VERIFY_CA`, `TLSv1.3` y el cifrado `TLS_AES_256_GCM_SHA384`. La cuenta tenía `ALL PRIVILEGES` sobre la base asignada. La comprobación previa encontró cero objetos en el esquema y `db:migrate -- --check` devolvió `state: missing`, las tres tablas ausentes, `problems: []` y código `2`.

`npm.cmd run db:migrate -- --approve-costos-schema` devolvió código `0`. Creó las tres tablas de la migración y reportó `preserved: []`. La habilitación de `MYSQL_WRITES_ENABLED` se limitó a la sesión dedicada de migración y su valor anterior se restauró al terminar. El SQL aplicado tiene SHA-256 `C95C32940932CFE1B7AE141473252B2C8DECDE9B85518A33C6F6EDB8B0185FD3`.

La comprobación posterior independiente devolvió `state: compatible`, `missing: []`, `problems: []` y código `0`. Validó el motor InnoDB, tipos y atributos de columnas, claves primarias, unicidad y composición de índices y claves foráneas. Los metadatos y conteos exactos fueron los siguientes.

| Tabla                      | Columnas | Índices totales | Claves primarias | Únicas adicionales | Claves foráneas | Registros |
| -------------------------- | -------: | --------------: | ---------------: | -----------------: | --------------: | --------: |
| `costos_contadores_anuales` |        3 |               1 |                1 |                  0 |               0 |         0 |
| `costos_radicados`          |       21 |               7 |                1 |                  3 |               1 |         0 |
| `costos_intentos_correo`    |        7 |               3 |                1 |                  1 |               1 |         0 |

Las relaciones confirmadas enlazan `costos_radicados.year` con `costos_contadores_anuales.year` y `costos_intentos_correo.request_id` con `costos_radicados.id`. El contador y el historial permanecieron vacíos. La intervención generó cero radicados y cero correos.

En una instancia temporal del backend limitada a loopback, `GET /health/live` devolvió `200` con `http: alive`. `GET /health/ready` devolvió `503` con `mysql: available`, `schema: compatible`, `mysqlWrites: available`, `writesEnabled: false`, `registrations: writes_disabled` y `mailWorker: disabled`. El motivo del `503` fue la política de escrituras de la API. Se confirmó el límite efectivo de cinco conexiones por instancia y se detuvo el backend temporal al terminar. La migración y sus verificaciones finalizaron sin errores.

Las secciones 1 y 2 conservan el diagnóstico inicial del 17 de noviembre de 2026. La revisión posterior de la cola de correo y los borradores se validó con MySQL 8.0.46 aislado y SMTP de loopback. [Resultados de pruebas](PRUEBAS_V2.md)

## 1. Conexión y TLS comprobados

Se abrió una única conexión de diagnóstico mediante el controlador instalado `mysql2/promise` y se cerró al terminar. No se inició la API, el worker de correo ni una prueba de carga institucional.

| Dato                                                            | Resultado                               |
| --------------------------------------------------------------- | --------------------------------------- |
| Servidor                                                        | `mysql-institucional.example:3306`                  |
| Base seleccionada y confirmada por `DATABASE()`                 | `agenciaapp_costos_presupuestos`        |
| Cuenta autenticada                                              | `costos_presupuestos@%`                 |
| Versión confirmada por consulta                                 | MySQL `8.0.46`                          |
| Protocolo de cifrado                                            | `TLSv1.3`                               |
| Cifrado de sesión                                               | `TLS_AES_256_GCM_SHA384`                |
| Modo de confianza                                               | VERIFY_CA con la CA suministrada por TI |
| Tablas, vistas, columnas e índices visibles en la base asignada | Ninguno: la base está vacía             |
| Escrituras, migraciones o radicados institucionales generados   | Ninguno                                 |

Opciones utilizadas en el controlador: `ssl.ca` cargada del archivo externo, `rejectUnauthorized: true`, `verifyIdentity: false`, `minVersion: TLSv1.2`. Se verifica la cadena de confianza y se omite únicamente la comparación del nombre DNS/IP, conforme a la instrucción de TI. No se utilizó `rejectUnauthorized: false` ni `NODE_TLS_REJECT_UNAUTHORIZED=0`.

Se consultaron exclusivamente versión/base/cuenta autenticada, estado TLS, permisos y metadatos `information_schema` filtrados por la base asignada. No se consultaron registros de aplicaciones ni metadatos de tablas de otras bases.

## 2. Permisos observados

Los permisos devueltos por `SHOW GRANTS FOR CURRENT_USER` fueron:

```text
GRANT USAGE ON *.* TO costos_presupuestos@%
GRANT ALL PRIVILEGES ON agenciaapp_costos_presupuestos.* TO costos_presupuestos@%
```

`USAGE` no concede acceso general a los datos de todas las bases. Los permisos de trabajo observados están en la base dedicada. El límite de veinte conexiones procede de la información de TI; no se consultó `mysql.user` ni información de autenticación para comprobar cuotas. Tras la creación autorizada del esquema, TI puede limitar la cuenta de ejecución a SELECT, INSERT y UPDATE sobre las tablas de Costos y mantener una cuenta diferente para administrar estructuras. No se modificaron permisos.

## 3. Configuración local y secretos

Los archivos originales permanecen fuera del repositorio, en Descargas. El lector `server/private-environment.ts` obtiene la contraseña del documento de TI y la incorpora a `MYSQL_PASSWORD` **solo en el entorno del proceso Node**. No se imprime ni se copia al código, documentos o `.env`. Se admite el formato de texto de TI en UTF-8 o Windows-1252; si la etiqueta de contraseña no es única, se rechaza el documento sin mostrarlo.

Se preparó un `.env` local, excluido por `.gitignore`, con los parámetros públicos, referencias a los archivos externos y secretos aleatorios independientes para sesión y administración. Sus permisos Windows están restringidos al usuario local, la cuenta del agente y SYSTEM. No contiene la contraseña MySQL. No mostrar su contenido ni incorporarlo al control de versiones. En un despliegue, TI debe inyectar `MYSQL_PASSWORD` mediante su gestor de secretos o proporcionar el archivo externo con permisos restringidos a la cuenta de servicio.

Configuración relevante:

```dotenv
MYSQL_HOST=mysql-institucional.example
MYSQL_PORT=3306
MYSQL_DATABASE=agenciaapp_costos_presupuestos
MYSQL_USER=costos_presupuestos
MYSQL_SSL=true
MYSQL_SSL_MODE=VERIFY_CA
MYSQL_POOL_LIMIT=5
MYSQL_WRITES_ENABLED=false
MAIL_WORKER_ENABLED=false
```

`MYSQL_CREDENTIALS_FILE` y `MYSQL_SSL_CA_FILE` apuntan a los archivos externos. Para producción, también se necesita el origen HTTPS definitivo y la configuración de Microsoft Graph autorizada. Vite y Vitest mantienen las pruebas y el frontend separados de los secretos de producción. [Plan de puesta en producción](OPERACION_V2.md#plan-de-puesta-en-producción)

Con `MYSQL_WRITES_ENABLED=false` el proceso HTTP puede responder y consultar el esquema. La API rechaza la radicación y la reactivación de correos, y el worker no empieza a reservar. Mantener también `MAIL_WORKER_ENABLED=false` hasta autorizarlo. [Disponibilidad y estados](OPERACION_V2.md#verificación-de-disponibilidad).

## 4. Diseño final de las tablas

El archivo `server/migrations/pending/002_costos_institutional.sql` define las tres tablas dedicadas. `001_initial.sql` se conserva como antecedente histórico. El ejecutor de `002` conserva las tablas compatibles y crea únicamente las ausentes.

| Tabla                       | Propósito y campos principales                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `costos_contadores_anuales` | `year` SMALLINT UNSIGNED, clave primaria; `last_sequence` BIGINT UNSIGNED; `updated_at` DATETIME(3). Un contador por año.                                                                                                                                                                                                      |
| `costos_radicados`          | `id` UUID interno, clave primaria; `reference` VARCHAR(40), radicado único; `applicant_name` VARCHAR(200); `registered_at` DATETIME(3); `year`; `sequence` BIGINT UNSIGNED; `idempotency_key` UUID único; `payload_hash`; identidad, respuestas y preguntas JSON; estado y fechas del correo, reintentos y reserva del worker. |
| `costos_intentos_correo`    | ID interno, UUID del radicado, inicio/fin, resultado, código técnico filtrado y token de reserva. Historial persistente para recuperación y auditoría.                                                                                                                                                                         |

Todas utilizan InnoDB. En `costos_radicados` hay unicidad de `reference`, de `(year, sequence)` y de `idempotency_key`, además de índices de sesión y de cola. Las claves foráneas solo apuntan a estas nuevas tablas propias. Se conservan respuestas, identidad y estado de correo en el registro del radicado para no dividir innecesariamente la solicitud ni perder funcionalidad de V2.

El diagnóstico anterior encontró la base dedicada vacía. El ejecutor vuelve a validar los metadatos antes de crear una tabla. Si una tabla aparece fuera del ejecutor durante la operación, el `CREATE TABLE` sin `IF NOT EXISTS` detecta el conflicto. Esta migración contiene exclusivamente las tres sentencias `CREATE TABLE`.

## 5. Radicados, concurrencia y recuperación

El formato preparado es `202601`, `202602`, `202603`, …, `202610`, …, `2026100`. El consecutivo tiene al menos dos dígitos y crece sin truncarse después de 99. El año lo calcula el backend en `America/Bogota`; la fecha de radicación se guarda en UTC. El navegador no administra contadores. El adaptador HTTP acepta también el formato anterior con espacio para permitir leer confirmaciones antiguas; los nuevos radicados se generan sin espacio.

La asignación existente se conserva, ahora dirigida a las tablas de Costos:

1. Validar la solicitud y buscar su clave de idempotencia. Si ya existe, comprobar pertenencia a sesión y huella del contenido, y devolver el mismo radicado; otro contenido produce conflicto.
2. Iniciar una transacción InnoDB. Garantizar atómicamente que existe la fila del contador anual.
3. Bloquear el contador con SELECT FOR UPDATE y calcular el consecutivo siguiente.
4. Insertar la solicitud, sus respuestas y su estado de correo pendiente. Actualizar el contador dentro de la misma transacción.
5. Confirmar antes de informar éxito al navegador. Ante fallo, revertir. Una colisión de idempotencia revierte el incremento y recupera la solicitud confirmada, liberando la conexión antes de volver a usar el pool. Los interbloqueos tienen reintentos limitados.

La fila anual bloqueada y los índices únicos impiden repetir números. No se utiliza MAX(radicado)+1. Una respuesta HTTP perdida se recupera con la misma clave persistida en el borrador; no se crea una segunda solicitud. El correo se procesa después del commit y sus fallos conservan el radicado. La cola mantiene intentos y reactivación administrativa; nunca renumera solicitudes. SMTP puede duplicar un mensaje si acepta el correo y se pierde la confirmación posterior del worker; se mantiene un Message-ID estable, pero no se promete entrega SMTP exactamente una vez.

### Causa del interbloqueo en la cola de correo

La primera ejecución aislada de la suite anterior volvió a fallar con `ER_LOCK_DEADLOCK`. `SHOW ENGINE INNODB STATUS` mostró dos transacciones que habían reservado radicados distintos y que tenían bloqueos `X` en el mismo registro de fin de página de `ix_request_attempts` en `costos_intentos_correo`. Cada `INSERT` esperaba un bloqueo de intención de inserción en ese hueco y la otra transacción se lo impedía. InnoDB revirtió una víctima.

La reserva antigua ejecutaba `SELECT ... FOR UPDATE SKIP LOCKED` sobre `costos_radicados`, con un `OR` entre pendientes y reservas vencidas y orden por `next_attempt_at`. Después ejecutaba siempre `UPDATE costos_intentos_correo WHERE request_id = ? AND outcome = 'sending'`. Para una solicitud sin historial, la búsqueda de rango por `request_id` en `ix_request_attempts (request_id, started_at)` adquiría un bloqueo de hueco bajo `REPEATABLE READ`, incluso cuando no actualizaba filas. El `UPDATE` del estado de la solicitud y el `INSERT` del nuevo intento seguían dentro de la misma transacción. `SKIP LOCKED` evitaba esperar por la fila de una solicitud ya reservada, pero el conflicto ocurrió en el índice del historial.

| Alternativa                   | Decisión                                                                                                                                                                                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Orden consistente de bloqueos | Se conserva la secuencia solicitud → intento. Los workers toman solicitudes distintas y pueden competir por un mismo hueco del historial, por lo que el orden por sí solo no elimina el ciclo observado.                                                                                               |
| Transacción corta             | Se omite la actualización del historial para pendientes. El Excel y SMTP se procesan después de confirmar la reserva.                                                                                                                                                                                  |
| `SKIP LOCKED` e índices       | Se mantienen. Se usan dos búsquedas acotadas con orden determinista. Vencidos usan `ix_outbox_lease (email_status, lease_until)` y pendientes usan `ix_outbox (email_status, next_attempt_at)`. Se recupera el intento vencido por la clave única `uq_request_lease (request_id, lease_token)`.        |
| Aislamiento                   | La reserva aplica `SET TRANSACTION ISOLATION LEVEL READ COMMITTED` antes de iniciar su transacción. Es un ajuste para la siguiente transacción de esa conexión. La radicación, confirmación del correo, reactivación y aislamiento global se mantienen con la configuración habitual.                  |
| Reintentos SQL                | Hasta tres intentos en total con espera breve y variación aleatoria para `ER_LOCK_DEADLOCK` y `ER_LOCK_WAIT_TIMEOUT` antes del commit. Primero se verifica el rollback y se devuelve la conexión al pool. Ante un commit incierto se descarta la conexión y se espera la recuperación por vencimiento. |

La fila de la solicitud queda bloqueada hasta que MySQL guarda el token vigente y su historial. Otro worker solo puede reservarla después del vencimiento, con un token nuevo. La confirmación de un token reemplazado no modifica el estado ni el historial vigente. El límite de cinco intentos y la reactivación administrativa dejan intacto el radicado. SMTP y MySQL no comparten una transacción. Si SMTP acepta el mensaje y MySQL no guarda el resultado, puede haber reenvío con el mismo `Message-ID`. También es posible que un proceso que se demoró más de diez minutos todavía esté enviando al vencer su reserva. El token protege la base y el historial, pero el servidor SMTP puede aceptar ambos mensajes.

El manual de MySQL describe el alcance de la próxima transacción y los bloqueos de las lecturas. [SET TRANSACTION](https://dev.mysql.com/doc/refman/8.0/en/set-transaction.html) · [SKIP LOCKED](https://dev.mysql.com/doc/refman/8.0/en/innodb-locking-reads.html) · [Bloqueos de InnoDB](https://dev.mysql.com/doc/refman/8.0/en/innodb-locks-set.html).

## 6. Conexiones

Pool de **máximo cinco conexiones por instancia**, cola de espera acotada a 25, timeout de conexión de diez segundos e inactividad de sesenta segundos. La API y el worker comparten el pool. Cada operación transaccional libera su conexión en finally y se cierra el pool al apagar el proceso.

Con el límite de veinte indicado por TI, conviene mantener como máximo tres instancias de cinco conexiones y reservar capacidad para diagnósticos y administración. Los ejecutores separados también consumen conexiones; no se debe dimensionar solo por número de procesos HTTP. El diagnóstico utilizó una conexión, ya cerrada.

## 7. Archivos preparados o modificados

| Archivos                                         | Cambio                                                                                                                  |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `server/diagnostics/institutional.ts`            | Herramienta histórica de solo lectura con destino fijo, excluida del ZIP. Para el despliegue usa `--check` autorizado.                                           |
| `server/private-environment.ts`                  | Lectura privada de la contraseña externa e inyección en memoria.                                                        |
| `server/config.ts`, `.env.example`, `.env` local | VERIFY_CA explícito, CA externa, pool máximo cinco y protección de escritura.                                           |
| `server/domain.ts`, `server/repository.ts`       | Formato sin espacios y consultas a las nuevas tablas; conserva transacciones e idempotencia.                            |
| `server/index.ts`                                | Inicia HTTP con su política de escrituras. El worker requiere autorización de escrituras y configuración SMTP.          |
| `server/migrate.ts`, migración `002`              | Creación independiente y comprobación previa de conflictos. La ejecución requiere habilitación y argumento de aprobación explícitos. |
| `src/services/api.ts`                            | Acepta el nuevo formato de respuesta sin cambiar formulario, preguntas ni diseño.                                       |
| `vite.config.ts`, `vitest.config.ts`             | Separan los secretos del backend del build frontend y de las pruebas.                                                   |
| Pruebas y ejemplos JSON                          | Actualizan radicados esperados; verifican TLS, secretos, pool, duplicados y liberación.                                 |

El logo, componentes visuales, estilos y preguntas se conservan. La migración anterior se mantiene sin alterar.

## 8. Pruebas y límites de lo verificado

Los párrafos de esta sección reflejan el corte del 17 de noviembre. La suite InnoDB se ejecutó posteriormente con una instancia temporal 8.0.46. Consulta los resultados y el procedimiento en [PRUEBAS_V2.md](PRUEBAS_V2.md).

Se ejecutaron 51 pruebas unitarias/de integración local con datos ficticios, dobles de MySQL y SMTP local. Incluyen primer consecutivo, incremento, cambio de año Bogotá, concurrencia del servicio, idempotencia, rollback SQL simulado, recuperación de clave duplicada y liberación de la conexión, Excel, fallo SMTP, configuración VERIFY_CA y límite del pool. La prueba de InnoDB real quedó omitida por falta de MySQL/Docker local disponible. **Los dobles no demuestran por sí solos la concurrencia de InnoDB en un servidor real.**

La suite `server/tests/mysql.integration.test.ts` está preparada para el nuevo esquema y rechaza hosts que no sean loopback. Solo debe habilitarse con un MySQL local aislado, cuenta de pruebas y datos ficticios. Crea y elimina exclusivamente una base temporal aleatoria de pruebas. No puede apuntarse a la IP institucional y no se ejecutó durante esta entrega. El límite de su pool también se redujo a cinco.

La conexión institucional y TLS sí se verificaron realmente, mediante el diagnóstico de solo lectura. No se probó creación de tablas, radicación ni concurrencia institucional. Tampoco se envió correo institucional.

También pasaron las 21 pruebas de navegador (incluyendo móvil/escritorio y recuperación del mismo envío), TypeScript, ESLint y la compilación de producción. Se comprobó que el bundle del navegador no contiene variables privadas del servidor.

## 9. Próximos pasos sujetos a aprobación

1. Mantener las escrituras y el worker apagados hasta autorizar la puesta en producción. Reservar el primer consecutivo de producción para una solicitud real.
2. Coordinar con TI la cuenta de operación con permisos mínimos, HTTPS y el alcance de Microsoft Graph. [Plan de puesta en producción](OPERACION_V2.md#plan-de-puesta-en-producción)
3. Conservar la evidencia de radicación aislada, recepción del correo y apertura del Excel ya confirmadas durante la aceptación. [Evidencia de aceptación](PRUEBAS_V2.md#aceptación-de-microsoft-graph--3-de-diciembre-de-2026)

## Procedimiento de migración 002 y recuperación

El ejecutor abre una conexión dedicada y comprueba que `DATABASE()` coincide con el destino configurado. Serializa dos ejecuciones del migrador para ese esquema mediante `GET_LOCK`, con una espera máxima de cinco segundos. La validación de estructuras revisa las tablas, columnas, índices y restricciones del contrato. Un objeto incompatible detiene la operación antes de cualquier DDL. El bloqueo coordina ejecutores que usan este comando dentro del mismo servidor. TI debe coordinar cualquier otro cambio de esquema durante la ventana. [Bloqueos con nombre de MySQL](https://dev.mysql.com/doc/refman/8.0/en/locking-functions.html).

1. **Preparación.** Confirmar el destino dedicado, VERIFY_CA, la cuenta de DDL, la autorización y la ventana con TI. Mantener detenidas las escrituras de la API y el worker. Si ya existen datos, confirmar el respaldo y el procedimiento de restauración conjunta de las tres tablas. Mantener privadas las variables del proceso de migración.
2. **Diagnóstico de solo lectura.** Ejecutar `npm.cmd run db:migrate -- --check`. El estado `compatible` devuelve código `0`. `missing`, `partial` o `incompatible` devuelven `2` con la lista de tablas ausentes y las verificaciones del contrato que fallaron. Un código `1` indica un fallo operativo, como una conexión fallida o un destino inválido. En un estado `incompatible`, llevar el diagnóstico a TI para decidir un ajuste explícito y ensayado. Un estado `partial` es reanudable si las tablas presentes son compatibles.
3. **Aplicación autorizada.** Solo después de aprobar la escritura, usar la cuenta de DDL y habilitar `MYSQL_WRITES_ENABLED=true` únicamente en el proceso de migración. El servicio HTTP conserva su propia configuración. El comando vuelve a validar el esquema, crea lo que falta en orden de dependencias y verifica el contrato completo antes de informar `compatible`.

   ```powershell
   $costosPreviousWrites = $env:MYSQL_WRITES_ENABLED
   try {
     $env:MYSQL_WRITES_ENABLED = 'true'
     npm.cmd run db:migrate -- --approve-costos-schema
     if ($LASTEXITCODE -ne 0) { throw 'Revisar el estado de la migración antes de reintentar' }
   } finally {
     $env:MYSQL_WRITES_ENABLED = $costosPreviousWrites
   }
   ```

4. **Verificación.** Ejecutar `--check` de nuevo y verificar las listas `created` y `preserved` del migrador. Una repetición sobre un esquema completo devuelve `created: []`. Comparar registros y contadores con los controles de TI cuando había datos. Consultar `/health/live` y `/health/ready` desde la red de operación. Con escrituras deshabilitadas, se espera `200` en liveness y `503` en readiness con `schema: compatible` y `registrations: writes_disabled`.
5. **Interrupción o fallo.** Cada `CREATE TABLE` puede haber quedado confirmado de forma independiente. Si el proceso se detiene, vence el tiempo o se pierde la conexión, confirmar con TI que la ejecución previa terminó y empezar con `--check`. Si lo presente sigue compatible, el mismo comando autorizado reanuda solo lo ausente, incluidos los casos en que un `CREATE` alcanzó a confirmarse. Si una estructura es incompatible, conservar tablas y datos, revisar el respaldo y planear con TI el ajuste específico. El ejecutor no intenta revertir los `CREATE` automáticamente. [DDL atómico y confirmaciones implícitas](https://dev.mysql.com/doc/refman/8.0/en/atomic-ddl.html).
6. **Aceptación y apertura.** Aplicar los permisos mínimos de la cuenta de ejecución según aprobación de TI. Completar HTTPS y aceptar una radicación controlada con tratamiento del número oficial acordado. Validar SMTP en el buzón aprobado y activar el worker en un paso posterior autorizado. [Decisiones de seguridad y operación](OPERACION_V2.md#revisión-de-seguridad-y-decisiones-de-operación).
