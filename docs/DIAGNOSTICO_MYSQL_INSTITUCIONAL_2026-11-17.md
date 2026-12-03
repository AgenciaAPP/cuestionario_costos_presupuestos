# Diagnóstico MySQL institucional — primera fase

Fecha: 17 de noviembre de 2026. Alcance: conectividad, autenticación segura y metadatos de solo lectura. Estado: **detenido por fallo de validación TLS, antes de autenticación**.

## 1. Configuración existente

El proyecto dispone de `mysql2/promise`, configuración privada en `server/config.ts` y repositorio transaccional en `server/repository.ts`. La aplicación requiere `MYSQL_DATABASE`; actualmente no existe `.env` en la raíz. No se creó ni modificó ese archivo.

No se inició el backend, no se ejecutó `db:migrate` ni `test:mysql`, y no se inició el worker. Esos mecanismos pueden escribir en MySQL y quedan excluidos de esta fase. Se usaron diagnósticos independientes, sin importar código de arranque de la aplicación.

## 2. Resultado de conexión

| Comprobación | Resultado observado |
| --- | --- |
| Host y puerto | `mysql-legado.example:3306` accesible mediante TCP |
| Saludo del protocolo | Protocolo MySQL 10 |
| Versión anunciada | `8.0.46`, obtenida del saludo; pendiente confirmarla con una consulta autenticada |
| Soporte TLS anunciado | Sí |
| Usuario configurado para el intento | `la cuenta histórica de TI` |
| Entrada de contraseña | Ventana local con campo oculto; transmitida al proceso diagnóstico por entrada estándar, sin archivo ni argumento de comando |
| Intento con mysql2 | `HANDSHAKE_SSL_ERROR`; no se estableció una sesión autenticada |
| Comprobación TLS independiente sin credenciales | `SELF_SIGNED_CERT_IN_CHAIN` |

Una comprobación TLS independiente terminó primero por tiempo de espera; una repetición identificó el error de certificado. No se desactivó la validación TLS ni se hizo una conexión alternativa sin cifrado. El error no permite concluir si la contraseña o los permisos son correctos: ocurrió antes de completar la autenticación.

El cliente no confía en un certificado autofirmado presente en la cadena ofrecida por el servidor. Esto requiere obtener de TI la autoridad certificadora adecuada o corregir la cadena/certificado del servidor. No se adoptó como confiable ningún certificado descargado del mismo servidor sin verificación de TI.

## 3. Bases disponibles y permisos

**No obtenidos.** Al fallar la conexión TLS no se ejecutaron `SHOW DATABASES`, `SHOW GRANTS FOR CURRENT_USER` ni consultas de versión/cuenta autenticada. No se consultaron registros de aplicaciones, datos personales, tablas ni columnas institucionales.

Los diagnósticos permiten únicamente las consultas fijas `SELECT VERSION(), CURRENT_USER(), USER()`, `SHOW SESSION STATUS LIKE 'Ssl_cipher'`, `SHOW DATABASES` y `SHOW GRANTS FOR CURRENT_USER`, después de autenticar. No incluyen comandos de escritura. Las cláusulas de autenticación que versiones antiguas pudieran incluir en los permisos se omiten del informe para evitar mostrar hashes.

## 4. Base recomendada

**No se puede recomendar una base concreta con certeza.** No se inventa un nombre ni se selecciona una base por su mera disponibilidad. TI debe confirmar el espacio asignado a Costos y Presupuestos. Se propone preferentemente una base dedicada o un espacio expresamente autorizado dentro de una base existente, sin tocar tablas de otras aplicaciones. Esta recomendación no autoriza crear una base.

## 5. Diseño propuesto y unicidad

La propuesta completa está en `PROPUESTA_RADICADOS_INSTITUCIONAL.md` y no es una migración ejecutable.

Se proponen `costos_radicados` (UUID interno, radicado único, fecha UTC, nombre, año Bogotá, consecutivo, UUID de idempotencia y huella de contenido) y `costos_contadores_anuales` (año como clave primaria, último consecutivo y actualización). Los nombres son provisionales hasta comprobar posibles conflictos mediante metadatos en la base aprobada.

Formato solicitado: `202601`, `202602`, …, `2026100`, sin espacio, con un mínimo de dos dígitos para el consecutivo. El formato actual `2026 01` de la aplicación permanece intacto durante esta inspección.

La asignación futura bloquearía la fila del contador anual dentro de una transacción InnoDB y confirmaría juntos el registro y el incremento. Unicidad de radicado, de `(anio, consecutivo)` y del UUID de solicitud; reintentos con el mismo UUID recuperan el resultado existente comprobando pertenencia y contenido. No se utiliza una simple consulta del máximo como garantía de exclusión. El fallo SMTP no reutiliza números confirmados.

## 6. Información necesaria para continuar

Solicitar a TI:

1. Certificado de la CA que firma el servidor y, si corresponde, certificados intermedios, en formato PEM, mediante un canal confiable. Alternativamente, que TI configure una cadena de certificados confiable para el cliente.
2. Nombre DNS previsto para la conexión y presente en el certificado, o confirmación de que el certificado incluye la IP `mysql-legado.example` en sus nombres alternativos.
3. Confirmación de la base asignada a Costos y Presupuestos y de los permisos previstos para `la cuenta histórica de TI`.

Con esos datos se repetirá la conexión con TLS validado y nueva entrada local de contraseña. A continuación se consultarán solo metadatos y se detendrá la inspección si la base correcta sigue sin estar identificada con certeza.

Después se presentará el esquema definitivo para **autorización explícita de escritura**. Solo con esa aprobación se crearían estructuras y se adaptarían las funciones del backend al formato nuevo. Las pruebas que crean o eliminan bases temporales se realizarían exclusivamente en un entorno separado autorizado, no como parte de este diagnóstico institucional.

## 7. Cambios locales y límites

Solo se añadieron herramientas de diagnóstico independientes y documentos. No se modificaron funcionalidades del formulario, configuración operativa, migraciones ni tablas institucionales. El resultado técnico local se conserva en `.test-data/mysql-inspection.json`, directorio ya excluido por `.gitignore`; no contiene la contraseña. No se guardó la contraseña en el proyecto ni se incluyó en comandos, logs o informes.

No se ejecutaron INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE, CREATE ni migraciones contra el servidor institucional. La inspección queda detenida en este punto.
