# Instrucciones para el agente receptor

## Proyecto y objetivo

Este repositorio contiene la encuesta de **Costos y Presupuestos de la Agencia APP de Medellín**. Tu tarea es continuar su despliegue y verificar la implementación existente. In-Ova es un proyecto independiente. Mantén separados sus repositorios, bases, credenciales y operaciones, aunque compartan infraestructura.

La persona completa la encuesta en React, conserva un borrador y envía la solicitud con una clave de idempotencia. Express valida las respuestas y registra en MySQL la identidad, el radicado y las respuestas de la encuesta. El correo queda pendiente dentro de la misma transacción. Al reservar el envío, el backend reconstruye el Excel desde la solicitud persistida y lo adjunta al mensaje institucional. El radicado se confirma al guardar la solicitud y el historial de envío evoluciona por separado. Las preguntas, ramas, diseño, enlaces de Drive, validaciones y formato del Excel forman parte del alcance ya aprobado.

## Lee primero

1. [GUIA_ENTREGA_Y_DESPLIEGUE.md](GUIA_ENTREGA_Y_DESPLIEGUE.md) para los pasos del ZIP a la puesta en servicio.
2. [Guía técnica Vercel](docs/DESPLIEGUE_VERCEL.md) e [inventario de variables](docs/VARIABLES_DE_ENTORNO.md) para entorno, red, Cron, seguridad y reversión.
3. [Evidencia de pruebas](docs/PRUEBAS_V2.md), [migración ya aplicada](docs/INTEGRACION_MYSQL_VERIFY_CA.md#evidencia-de-la-migración-institucional) y [operación](docs/OPERACION_V2.md) para identificar lo comprobado y lo pendiente.
4. Revisa `package.json`, `package-lock.json`, `vercel.json`, `vite.config.ts` y `api/costos.ts`. En el backend prioriza `server/vercel.ts`, `server/config.ts`, `server/app.ts`, `server/availability.ts`, `server/repository.ts`, `server/schema.ts`, `server/graph-mail.ts`, `server/mail-batch.ts`, `server/mail.ts` y `server/excel.ts`. Para comprender la encuesta revisa `src/App.tsx`, `src/domain/flow.ts`, `src/hooks/useDraft.ts` y `src/services/api.ts`.

## Estado comprobado

- El equipo aplicó la migración institucional `002` el 27 de noviembre de 2026. La verificación de ese despliegue obtuvo un esquema compatible y **cero registros en cada una de las tres tablas**. La comprobación de solo lectura de la aceptación de correo volvió a verificar ese estado. Trata esos resultados como evidencia fechada.
- Se probaron secuencia anual de Bogotá, radicación simultánea, rollback, reintentos idempotentes, reservas concurrentes y recuperación de correo. La validación local para Vercel aprobó 81 pruebas de Vitest, 24 de Playwright y 15 casos de InnoDB en cada una de tres rondas aisladas de MySQL 8.0.46. TypeScript, ESLint y compilación pasaron.
- El 3 de diciembre de 2026 se registró el radicado ficticio `202601` en MySQL aislado. Microsoft Graph aceptó el único envío autorizado y el usuario confirmó su recepción y la apertura del Excel con 22 columnas. La hoja opcional `Identificación` se comprobó después de esa aceptación y permanece deshabilitada por defecto.
- La adaptación a Vercel se validó localmente. Quedan pendientes el primer despliegue autorizado, la comprobación de las rutas en Vercel, la conectividad de su Function hacia MySQL, Cron alojado y el escalamiento con el límite efectivo de conexiones. La apertura de radicaciones y correo de producción exige autorización independiente.

## Base institucional y garantías

El único destino de Production es `agenciaapp_costos_presupuestos`, con MySQL 8.0.46 en la verificación institucional. TI proporciona el destino de red, cuenta operativa, contraseña y CA por separado.

| Tabla InnoDB                | Responsabilidad y garantías                                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `costos_contadores_anuales` | Una fila por año de Bogotá, con clave primaria `year`, último consecutivo y fecha de actualización UTC. El registro de una solicitud bloquea y actualiza la fila anual dentro de la misma transacción.                                                                               |
| `costos_radicados`          | UUID interno, identidad, radicado, datos y preguntas JSON, pertenencia de sesión, fechas UTC y estado persistente del correo. Unicidad de `reference`, `(year, sequence)` y `idempotency_key`. La clave foránea `year` apunta al contador anual. Índices para pertenencia y reserva. |
| `costos_intentos_correo`    | Historial de intentos con clave foránea `request_id` al radicado, índice por solicitud y fecha, y unicidad de `(request_id, lease_token)`. Registra resultado y códigos técnicos.                                                                                                    |

La transacción confirma juntos contador y solicitud. Una misma clave con el mismo contenido y propietario recupera el radicado existente. Un conflicto de contenido devuelve HTTP 409 y la confirmación previa solo se comparte con la sesión propietaria. Las reservas de correo usan `READ COMMITTED` solo para esa transacción, `FOR UPDATE SKIP LOCKED`, los índices de pendientes y vencimientos y un token que impide confirmar con una reserva anterior. El correo puede cambiar de estado sin cambiar el radicado.

**No crees tablas, no vuelvas a ejecutar la migración institucional ni cambies el esquema sin autorización.** El SQL se entrega como definición, auditoría y soporte para entornos aislados. Usa `db:migrate -- --check` exclusivamente como comprobación de solo lectura si TI autorizó una conexión institucional. El modo de aplicación queda fuera del despliegue.

`VERIFY_CA` valida la cadena del certificado institucional con `rejectUnauthorized: true`; el modo acordado omite comparar nombre/IP con el certificado. Vercel recibe la CA PEM completa como `MYSQL_SSL_CA_BASE64`. Nunca deshabilites la validación de certificados. `mysql2` comparte un pool por instancia, dos conexiones por defecto en Vercel y máximo cinco configurable. `attachDatabasePool` ayuda a liberar conexiones al suspender la Function. El límite informado es veinte por cuenta sumando instancias y despliegues. TI debe confirmar el límite efectivo, dejar margen de administración y medir conexiones desde una región.

## Microsoft Graph y Excel

El backend obtiene tokens con OAuth 2.0 `client_credentials`, el scope `https://graph.microsoft.com/.default` y el permiso de aplicación `Mail.Send`. `AZURE_TENANT_ID` es el Directory ID, `AZURE_CLIENT_ID` es el Application ID y `AZURE_CLIENT_SECRET` contiene el **valor** vigente del secreto. TI los entrega por un canal seguro. Graph usa `POST /v1.0/users/{sender}/sendMail`, el remitente fijo `notificacionesmop@app.gov.co` y el destinatario fijo `costosypresupuestos@app.gov.co`. El adaptador rechaza remitente, destinatarios adicionales y cambios de sobre.

ExcelJS genera el archivo en memoria desde `payload`, `answers` y `questions`. La descarga administrativa usa el mismo generador. Conserva `Respuestas`, los enlaces y la lógica del área opcional. Activa `EXCEL_INCLUDE_IDENTIFICATION` solo con aprobación institucional de la hoja separada. Graph `202` significa aceptación y la recepción se verifica en el buzón o con trazabilidad de Exchange. La cola reintenta fallos aptos con límite de cinco intentos y respeta `Retry-After`. En Vercel, los resultados inciertos y las reservas Graph vencidas se conservan para revisión como `GRAPH_SEND_UNCERTAIN`. Concilia el historial y la trazabilidad antes de reactivar el mismo radicado.

Las pruebas automatizadas simulan Graph y usan SMTP local. La recepción real ya fue comprobada. No repitas envíos reales sin autorización. Antes de abrir el correo de producción, TI debe limitar efectivamente `Mail.Send` al buzón remitente mediante Exchange App RBAC y retirar cualquier permiso global equivalente.

## Vercel y orden de trabajo

- Vite publica `dist/`. `vercel.json` dirige `/api/*` y `/health/*` a `api/costos.ts`, una Function Express de Node.js 24 con Fluid Compute. En local, `server/index.ts` inicia Express y Vite reenvía `/api` al puerto 3001. Las cookies firmadas y el origen exacto protegen la sesión. El token Bearer administrativo es independiente del de Cron.
- Tras responder a una radicación confirmada, `waitUntil` puede procesar un correo. Cron programa `GET /api/cron/mail` cada minuto en Production, con `Authorization: Bearer <CRON_SECRET>`. La Function limita el lote a tres y deja de admitir nuevos intentos a los 60 segundos dentro de una ejecución máxima de 120. El estado persistente permite recuperarse tras un reinicio.
- Preview requiere que base y usuario empiecen con `costos_preview_`, credenciales independientes y TLS. El worker queda apagado por código. Usa escrituras únicamente en una base aislada autorizada. Production exige la base institucional, un origen HTTPS exacto y ambos indicadores inicialmente en `false`.
- Ejecuta `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npx playwright install chromium`, `npm run test:e2e` y `npm run build`. Usa `npm.cmd` y `npx.cmd` en PowerShell si la política de scripts lo requiere. `npm run test:mysql` usa un laboratorio en loopback con `MYSQL_INTEGRATION=true`. Consulta la guía antes de ejecutarla.
- Informa resultados y bloqueos. Antes de desplegar, confirma con la persona responsable equipo Vercel, destino, red, alcance y autorización. Justifica y consigue aprobación para cualquier cambio importante. No cambies la encuesta, el Excel, las garantías de radicación ni el esquema como parte del despliegue. Mantén secretos fuera de la conversación, archivos versionados, capturas y logs.
