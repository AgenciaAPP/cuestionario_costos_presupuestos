# Agencia APP · Costos y Presupuestos — V2

La migración `002` se aplicó el 27 de noviembre de 2026 en MySQL institucional con `VERIFY_CA`. La verificación posterior confirmó que el esquema es compatible y las tres tablas están vacías. Las escrituras de la API y el worker permanecen deshabilitados. [Evidencia de la migración institucional](docs/INTEGRACION_MYSQL_VERIFY_CA.md#evidencia-de-la-migración-institucional)

La aceptación funcional confirmó la recepción del correo enviado por Microsoft Graph y la apertura del Excel de 22 columnas para el radicado ficticio `202601`. El despliegue se prepara para Vercel con React/Vite, una Function Express y procesamiento de correo por invocaciones. [Evidencia de aceptación](docs/PRUEBAS_V2.md#aceptación-de-microsoft-graph--3-de-diciembre-de-2026) · [Guía de despliegue en Vercel](docs/DESPLIEGUE_VERCEL.md)

Aplicación existente de encuestas integrada con un backend Node.js/TypeScript para registrar solicitudes en MySQL, asignar radicados anuales únicos y enviar un Excel por correo mediante una cola persistente.

Se conservan las preguntas, rutas condicionales, logo, aviso inicial, enlaces de Drive, estilos responsive y pruebas originales. La identificación ahora solicita cédula, nombre completo y correo directamente. El frontend ya usa la API real; no genera radicados simulados.

## Configuración y ejecución

Si recibiste el ZIP, empieza con la [guía de entrega y despliegue](GUIA_ENTREGA_Y_DESPLIEGUE.md). El agente receptor debe leer [AGENTS.md](AGENTS.md). El [inventario de variables](docs/VARIABLES_DE_ENTORNO.md) separa Development, Preview y Production.

Requisitos de este proyecto: Node.js 24.x, npm y MySQL 8+. En Windows PowerShell usar `npm.cmd` si la política bloquea `npm.ps1`.

```powershell
npm.cmd ci
Copy-Item .env.example .env
# Completar las variables privadas de MySQL y generar los dos secretos.
# Mantener MYSQL_WRITES_ENABLED y MAIL_WORKER_ENABLED en false hasta autorización.
npm.cmd run dev:server
```

En otra terminal:

```powershell
npm.cmd run dev
```

Abrir http://127.0.0.1:5173. El backend expone `GET /health/live` y `GET /health/ready` en su puerto configurado, `3001` por defecto. El proceso HTTP puede responder durante un corte o con escrituras deshabilitadas. `GET /api/session` conserva su contrato con el frontend. [Estados y tiempos de disponibilidad](docs/OPERACION_V2.md#verificación-de-disponibilidad).

- [Guía técnica y operación](docs/OPERACION_V2.md) con variables, migración, permisos, SMTP/OAuth2, endpoints y decisiones de TI.
- [Procedimiento detallado de despliegue en Vercel](docs/DESPLIEGUE_VERCEL.md) con configuración por ambiente, conectividad MySQL, Cron, seguridad, costos y reversión.
- [Pruebas y alcance de validación](docs/PRUEBAS_V2.md): pruebas locales y suite opcional con MySQL real.
- [Variables de configuración](.env.example).
- [Plantilla privada para Microsoft Graph](.env.mail.example). La configuración de correo y la verificación de recepción están en la [guía de operación](docs/OPERACION_V2.md#correo-con-microsoft-graph).
- [SQL de la migración 002](server/migrations/pending/002_costos_institutional.sql).
- [Solicitud JSON de ejemplo](docs/solicitud.example.json), [confirmación](docs/respuesta.example.json) y [consulta de radicados](docs/radicados.example.json).
- [Documentación histórica V1](docs/README_V1.md), conservada como referencia de la auditoría.

## Arquitectura

```text
api/costos.ts                 Entrada Express para Vercel Functions
src/
  App.tsx                     Navegación y envío recuperable
  components/                 Interfaz institucional existente
  domain/flow.ts              Preguntas y validación condicional compartida
  domain/submission.ts        Contrato JSON estricto compartido
  hooks/useDraft.ts           Persistencia de borrador y envío pendiente
  services/api.ts             Adaptador HTTP, sin datos ficticios
server/
  app.ts                      API, límites, CORS, sesión y administración
  availability.ts             Sondeo compartido de disponibilidad
  schema.ts                   Contrato de tablas, columnas, índices y restricciones
  schema-migration.ts          Aplicación reanudable y verificación de 002
  config.ts                   Variables privadas y TLS
  domain.ts                   Validación, año Bogotá y contrato persistido
  repository.ts               Transacciones InnoDB, idempotencia y outbox
  excel.ts                    XLSX de una solicitud
  mail.ts                     Mensaje institucional, SMTP y worker
  mail-batch.ts               Lotes acotados para Vercel
  vercel.ts                   Configuración por ambiente, pool y cron
  migrations/pending/        Archivo SQL versionado de la migración 002
  tests/                      API, Excel, SMTP, SQL y suite InnoDB opcional
tests/                        Navegador, accesibilidad y regresión institucional
```

El formato preparado para nuevos radicados es `202601`, `2026100`, etc. La secuencia empieza en 01 cada año de Bogotá. Un fallo SMTP conserva la solicitud y su radicado; el servidor controla los reintentos. Aún no se han asignado radicados institucionales.

El Excel contiene las preguntas aplicables a la solicitud en su orden original, una fila de respuestas, selecciones múltiples y enlaces legibles. Los encabezados se conservan en MySQL con cada solicitud. `EXCEL_INCLUDE_IDENTIFICATION=true` agrega los datos de radicación y del solicitante en una hoja separada. La opción está desactivada por defecto y requiere aprobación institucional para su uso en producción. [Identificación opcional en el Excel](docs/OPERACION_V2.md#identificación-opcional-en-el-excel)

## Verificación

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run test:e2e
npm.cmd run build
npm.cmd audit
```

Pasaron 81 pruebas sin MySQL real, 24 de navegador, TypeScript, ESLint y compilación. Las dos suites de MySQL 8.0.46 aislado pasaron 15 casos por ronda en tres rondas, incluidos recuperación, migración, concurrencia y SMTP local. [Cobertura y resultados](docs/PRUEBAS_V2.md#validación-local-para-vercel).

La apertura de radicaciones institucionales y el inicio del worker de producción requieren autorización. La cola operativa de atención de proyectos de V1 era ficticia y permanece como consulta no disponible hasta disponer de esa integración.
