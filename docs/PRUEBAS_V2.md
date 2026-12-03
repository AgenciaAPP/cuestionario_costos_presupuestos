# Verificación V2

La conexión institucional se verificó previamente en solo lectura con VERIFY_CA. Las correcciones de concurrencia se validaron en una instancia aislada y las escrituras de prueba solo apuntan a loopback. [Informe de integración](INTEGRACION_MYSQL_VERIFY_CA.md).

## Validación local para Vercel

- **Vitest** aprobó 81 pruebas fuera de MySQL. La suite verificó separación de entornos, TLS con CA desde Base64, cookies seguras, liveness sin configuración, cron autenticado, límites de lote, concurrencia local, Excel y Graph simulado.
- **MySQL 8.0.46 aislado** aprobó 15 casos por ronda en tres rondas. Cada ronda verificó 40 radicados simultáneos, 20 reintentos de una misma solicitud que resolvieron un único radicado adicional y 100 reservas de correo únicas con un pool de cinco conexiones. El contador de interbloqueos de los lotes se mantuvo estable. Dos repositorios recuperaron una reserva Graph vencida que pasó a `failed` con historial `expired` y motivo `GRAPH_SEND_UNCERTAIN`. La reactivación manual posterior produjo una única reserva para el mismo radicado. También pasó la entrega con Excel a SMTP local.
- **Zona horaria**. Se registraron instantes en UTC con la sesión de MySQL desplazada a UTC+09. `2027-01-01T04:59:59.999Z` generó `202601` y `2027-01-01T05:00:00.000Z` generó `202701`. El correo y la hoja `Identificación` usan Bogotá. En la aceptación anterior las 15:33:31 del Excel correspondían a la radicación y las 15:41:42 a la aceptación posterior por Graph. Los aproximadamente ocho minutos entre esos eventos son distintos del desfase de cinco horas entre UTC y Bogotá.
- **Navegador y compilación**. Playwright pasó 24 pruebas, además de TypeScript, ESLint y el build. Una primera ejecución registró un timeout de Arte Urbano. La traza mostró una segunda navegación al cargar el mapa. Vite ahora optimiza Leaflet y React Leaflet desde el arranque. Se conservaron las advertencias conocidas de listeners de la prueba HTTP paralela y de anotaciones de Zod al compilar.
- **Dependencias**. Se corrigieron los avisos detectados en `cross-spawn` y `minimatch`. La auditoría de npm final devolvió cero vulnerabilidades conocidas.
- **Configuración Vercel**. `vercel.json` pasó la validación contra el esquema público de Vercel. La compilación usó valores privados ficticios para MySQL, Graph y Cron. Una inspección de `dist/` confirmó la ausencia de esos valores y de los nombres privados comprobados.

Quedan para el primer Preview autorizado la verificación de las rutas en el borde de Vercel, conectividad desde la región elegida hacia MySQL, ejecución de Cron en Production cerrado y observación del número de conexiones con instancias multiplicadas. [Guía de despliegue en Vercel](DESPLIEGUE_VERCEL.md)

## Aceptación de Microsoft Graph · 3 de diciembre de 2026

Pasaron 71 pruebas de Vitest sin MySQL real, 13 con MySQL 8.0.46 aislado, 24 pruebas de Playwright, TypeScript, ESLint y la compilación. Las pruebas de Graph simularon autenticación, renovación, `202`, `401`, `403`, `429` con `Retry-After`, `5xx` y tiempos de espera. Con InnoDB se comprobó que `429` preserva el radicado y difiere el reintento, y que un `5xx` queda para revisión manual con su historial.

El frontend y backend reales registraron la solicitud ficticia `202601` en MySQL aislado. Se comprobó un reintento idempotente, el rechazo `422`, los estados HTTP de disponibilidad y 22 columnas del Excel. Vite rechazó con `403` una petición al archivo privado. La autenticación inicial de Entra devolvió `401` con `AADSTS7000215`. La solicitud quedó `pending` con cero intentos y cero filas de historial.

Tras corregir el valor del secreto privado, Entra respondió `200`. Se recuperó el mismo radicado y se realizó una sola llamada `sendMail`, con asunto `[PRUEBA] Nueva solicitud de Costos y Presupuestos | Radicado 202601` y el Excel verificado. Graph respondió `202` el 3 de diciembre de 2026 a las 15:41:42 (Bogotá). El registro y la única fila del historial quedaron `sent`, sin código de error. Se detuvo el laboratorio con el worker apagado.

**Recepción y apertura confirmadas por el usuario.** El mensaje de Notificaciones MOP llegó al buzón de Costos y Presupuestos con el asunto, el cuerpo y el radicado ficticio `202601` correctos. El usuario descargó `Encuesta_Costos_2026_01.xlsx`, lo abrió y comprobó las 22 columnas de las preguntas. Esta confirmación deja evidencia de entrega efectiva, además de la aceptación `202` registrada por Graph.

En la copia del adjunto verificada por su SHA-256 de envío, `Respuestas!F2` está vacía. El escenario dejó el área aproximada general sin seleccionar. Por ello la columna de la pregunta activa conservó la celda vacía y no se generó una columna de detalle en m² o de estimación global. El cuestionario original marca las preguntas obligatorias con `(*)` y el área general no lleva esa marca. [Cuestionario original](<../Cuestionario Equipo de Costos (1).txt>) · [Identificación opcional en el Excel](OPERACION_V2.md#identificación-opcional-en-el-excel)

La consulta de solo lectura confirmó `compatible` en MySQL institucional y cero registros en cada tabla. Las escrituras de la API y el worker de producción permanecieron deshabilitados.

## Excel con identificación opcional

Pasaron 73 pruebas de Vitest, 24 de Playwright, TypeScript, ESLint y la compilación. Se verificaron la opción apagada por defecto, la descarga administrativa con la opción activa, el adjunto en Graph simulado, la fecha en el límite de día y año para Bogotá y los ceros iniciales de la cédula.

El ejemplo se regeneró desde el radicado ficticio `202601` en una copia aislada de MySQL 8.0.46 consultada en modo de solo lectura. Su `Respuestas` conserva las 22 columnas y su XML es idéntico al del Excel enviado durante la aceptación. El área de intervención permanece vacía. Excel de escritorio en solo lectura mostró la fecha `03/12/2026 15:33:31` (Bogotá) y la cédula ficticia `0000001234` guardada como texto. La regeneración usó el esquema ya disponible en la copia. La suite opcional que crea esquemas temporales quedó fuera de esta corrida.

## Comandos

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run test:e2e
npm.cmd run build
npm.cmd audit
```

Playwright requiere Chromium (`npx.cmd playwright install chromium` si no está instalado). Inicia Vite automáticamente en loopback. Los mocks de red están exclusivamente en `tests/`; no hay selector de simulación en producción.

## Cobertura

| Requisito                                                        | Evidencia automatizada                                            |
| ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| Cédula con ceros, nombre y correo manuales                       | `tests/v2.spec.ts`, `server/tests/system.test.ts`                 |
| Obligatorios y reglas de todas las ramas                         | Pruebas originales de `src/domain/flow.test.ts` y navegador       |
| Borrador, recarga, no sobrescritura vacía, clave persistente     | `src/services/services.test.ts`, `tests/v2.spec.ts`               |
| Conflictos entre pestañas, envío pendiente y `409`               | `tests/v2.spec.ts`, `system.test.ts`, `mysql.integration.test.ts` |
| XLSX real, orden y textos largos, selecciones y Drive            | Lectura del Excel generado con ExcelJS, `system.test.ts`          |
| Fórmulas no ejecutables y HTML escapado                          | Tipos de celdas string y cuerpo HTML comprobados                  |
| Año Bogotá, incremento, reinicio y 100                           | `system.test.ts`                                                  |
| Idempotencia HTTP y concurrencia del servicio                    | HTTP concurrente sobre repositorio de memoria en `system.test.ts` |
| Transacción SQL, bloqueo anual, rollback                         | Contrato de conexión MySQL simulado en `transaction.test.ts`      |
| Concurrencia InnoDB real, múltiples workers                      | `mysql.integration.test.ts`, ejecución opcional descrita abajo    |
| Migración, conservación de filas y compatibilidad del esquema    | `mysql-migration.integration.test.ts` en MySQL aislado            |
| Liveness, readiness, timeout, recuperación y escrituras apagadas | `availability.test.ts` y `mysql-migration.integration.test.ts`    |
| Fallo SMTP, conservación y reactivación                          | `system.test.ts`                                                  |
| Asunto, identidad, texto/HTML y adjunto                          | SMTP local efímero; no se envían mensajes externos                |
| Admin, CORS, aislamiento de sesión, validación y abuso           | Supertest en `system.test.ts`                                     |
| Móvil/escritorio, modal, logo, Drive y accesibilidad             | Playwright existente adaptado, anchos 360, 390, 768, 1280 y 1440  |

## MySQL real de prueba

Esta suite es optativa y necesita una cuenta **exclusiva de pruebas** con permisos de crear/eliminar bases. No apuntar a producción. Crea una base `costos_test_<aleatorio>` y elimina únicamente esa base al terminar. No borra tablas existentes ni usa `MYSQL_DATABASE` de la aplicación.

Con Docker disponible:

```powershell
$env:MYSQL_TEST_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
docker compose -f compose.test.yml up -d
# Esperar a que MySQL acepte conexiones (consultar docker compose logs).
$env:MYSQL_INTEGRATION = 'true'
$env:MYSQL_TEST_HOST = '127.0.0.1'
$env:MYSQL_TEST_PORT = '3307'
$env:MYSQL_TEST_USER = 'root'
npm.cmd run test:mysql
docker compose -f compose.test.yml down
```

Para reproducir la validación institucional usa MySQL 8.0.46 y `REPEATABLE READ`. La entrega se probó con el binario oficial en un directorio temporal y en `127.0.0.1`, con una cuenta de pruebas. El contenedor de ejemplo guarda su información en tmpfs y solo publica el puerto en loopback. [Distribución oficial de MySQL](https://dev.mysql.com/downloads/mysql/8.0.html).

`test:mysql` ejecuta dos archivos en serie. Los cuatro casos de radicación y correo prueban cuarenta solicitudes en paralelo, veinte reintentos concurrentes de una clave, conflictos de idempotencia, reinicio anual y rollback. Cinco workers reservan cien solicitudes, diez vencidas y noventa pendientes. La prueba contrasta los UUID, los cien tokens únicos, los diez intentos vencidos y el contador `INNODB_METRICS.lock_deadlocks`. Comprueba además el pool de cinco conexiones, el token obsoleto y la confirmación perdida con Excel en SMTP local.

Los ocho casos nuevos comprueban base vacía, instalación, repetición con datos conservados, reanudación tras dos `CREATE` ya confirmados, incompatibilidades, índices y claves faltantes, dos migradores concurrentes, verificación con permisos mínimos y recuperación HTTP tras un corte. La prueba de red usa un proxy TCP en loopback. El mismo proceso HTTP y pool pasan de `200` a `503` por desconexión, muestran `timeout` al retener el saludo y recuperan `200` al restablecer el enlace. Las pruebas con dobles verifican el plazo, una sola adquisición para quince solicitudes, devolución de una conexión tardía y descarte de una consulta vencida.

## Resultados de disponibilidad y migración

Pasaron 72 pruebas de Vitest en la ejecución conjunta, 60 sin MySQL real y 12 de integración con MySQL aislado. También pasaron las 24 de Playwright, TypeScript, ESLint y compilación. Las tres rondas finales de MySQL 8.0.46 aislado aprobaron los 12 casos por ronda. En esas rondas, los lotes produjeron 120 radicados consecutivos únicos y 60 reintentos de clave que resolvieron a tres radicados adicionales. La cola comprobó 300 reservas activas únicas, 30 recuperaciones por vencimiento y cero incrementos del contador de interbloqueos durante esos lotes.

También se verificaron los comandos reales en una base ficticia. `--check` sobre la base vacía devolvió `2`, el comando de aplicación con escrituras deshabilitadas devolvió `AUTHORIZATION_REQUIRED`, la aplicación autorizada en el laboratorio creó tres tablas y la repetición creó cero. `--check` posterior devolvió `0`. Con el backend real arrancado y escrituras apagadas se obtuvo liveness `200` y readiness `503` con el esquema `compatible` y worker `disabled`.

La primera revisión de ESLint señaló un error envuelto sin conservar su causa. Se corrigió y la verificación final pasó. Persisten advertencias de listeners en la prueba HTTP paralela y de anotaciones de Zod durante la compilación.

## Resultados de la etapa anterior

Pasaron 54 pruebas de Vitest sin InnoDB, 24 de Playwright, TypeScript, ESLint y compilación. Los cuatro casos de InnoDB pasaron diez rondas tras corregir la cola y diez rondas con la versión final del código y las pruebas.

Las diez rondas finales verificaron 400 radicados de los lotes concurrentes, 200 reintentos que resolvieron a diez radicados adicionales, mil reservas activas únicas, cien recuperaciones por vencimiento y cero incrementos del contador de interbloqueos durante esas reservas. Verificaron además que el aislamiento de sesión siguió en `REPEATABLE READ` y que el pool utilizó cinco conexiones.

La ejecución de referencia del código anterior falló con `ER_LOCK_DEADLOCK`. La primera versión de la prueba nueva falló al buscar el contador en `SHOW GLOBAL STATUS`, donde MySQL 8.0.46 no lo expuso. Se corrigió la medición con `INNODB_METRICS`. Vitest emitió una advertencia de listeners durante una prueba HTTP paralela y el build emitió advertencias de anotaciones de Zod. Ninguna impidió completar las suites. Las entregas de correo de esta validación se hicieron a SMTP de loopback.
