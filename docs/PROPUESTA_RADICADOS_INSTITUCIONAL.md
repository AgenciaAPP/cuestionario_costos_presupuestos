# Propuesta de radicación institucional — pendiente de autorización

Fecha de preparación: 17 de noviembre de 2026.

Este documento es un diseño, no una migración. No se ha ejecutado ninguna creación ni modificación en la base institucional. La base de destino debe confirmarla TI antes de solicitar autorización de escritura.

## Cambio de formato solicitado

El formato propuesto es `202601`, `202602`, `202603`, …, `202610`, …, `2026100`. Se concatena el año de cuatro dígitos y el consecutivo con un mínimo de dos dígitos, sin espacios y sin truncar los valores mayores de 99. El año se obtiene en el backend con `America/Bogota`; la fecha se almacena en UTC.

La aplicación existente utiliza `2026 01`. En esta fase no se cambia esa función, sus pruebas, los archivos Excel ni los correos. La adopción del nuevo formato necesitará una implementación y aprobación posteriores. No se renumerarían registros confirmados existentes.

## Estructuras independientes propuestas

Nombres tentativos con prefijo específico para evitar conflictos con tablas institucionales: `costos_radicados` y `costos_contadores_anuales`. La ausencia de conflictos de nombres debe comprobarse mediante metadatos una vez TI confirme la base.

Tabla `costos_radicados`:

| Campo | Tipo propuesto | Regla |
| --- | --- | --- |
| id | CHAR(36), ASCII binario | UUID interno, clave primaria |
| radicado | VARCHAR(24), ASCII binario | Obligatorio y único; hasta 4 dígitos de año y 20 de consecutivo |
| radicado_en | DATETIME(3) | Fecha/hora del servidor en UTC, obligatoria |
| nombre_solicitante | VARCHAR(200), utf8mb4 | Nombre diligenciado, validado, obligatorio |
| anio | SMALLINT UNSIGNED | Año calculado en Bogotá, obligatorio |
| consecutivo | BIGINT UNSIGNED | Mayor que cero, obligatorio |
| solicitud_uuid | CHAR(36), ASCII binario | Clave de idempotencia, obligatoria y única |
| contenido_hash | CHAR(64), ASCII binario | Huella del contenido normalizado; detecta reutilización de clave con otro contenido |

Restricciones: clave primaria `id`, unicidad de `radicado`, unicidad conjunta `(anio, consecutivo)` y unicidad de `solicitud_uuid`. Índice de fecha para consultas administrativas. El nombre no es un identificador ni una prueba de autenticación. La recuperación idempotente debe comprobar también la pertenencia a la sesión o identidad autorizada, como hace el backend existente, sin exponer solicitudes por un radicado predecible.

Tabla `costos_contadores_anuales`:

| Campo | Tipo propuesto | Regla |
| --- | --- | --- |
| anio | SMALLINT UNSIGNED | Clave primaria |
| ultimo_consecutivo | BIGINT UNSIGNED | Último asignado, inicialmente cero |
| actualizado_en | DATETIME(3) | Actualización del servidor en UTC |

Ambas tablas usarían InnoDB. Los enteros grandes se procesarían con BigInt/cadenas para conservar precisión. El backend rechazaría el agotamiento del rango numérico; nunca reiniciaría ni reciclaría un número.

Estas estructuras cubren el registro de radicación solicitado, pero no reemplazan por sí solas las respuestas JSON y la cola persistente de correo de V2. Antes de implementar debe acordarse si serán tablas nuevas vinculadas mediante UUID a solicitudes propias de Costos o una adaptación del esquema V2 en una base dedicada. No se conectarán mediante cambios a tablas de otras aplicaciones.

## Transacción futura propuesta

Secuencia conceptual; **no ejecutada**:

1. Validar los datos y la autorización del solicitante. Conservar el mismo UUID de solicitud durante todos los reintentos.
2. Buscar una confirmación previa por UUID. Si pertenece al solicitante autorizado y coincide la huella, devolver su radicado. Si difiere el contenido, rechazar el conflicto.
3. Iniciar una transacción InnoDB.
4. Garantizar la existencia del contador del año mediante creación atómica de la fila. La clave primaria anual arbitra la concurrencia, incluido el primer envío del año.
5. Bloquear la fila del contador con una lectura `FOR UPDATE`. Revalidar la idempotencia mediante lectura actual dentro de la transacción.
6. Calcular el consecutivo siguiente y el radicado sin espacios en el servidor.
7. Registrar la nueva solicitud/radicado, respuestas y trabajo de correo propios del sistema, y actualizar el contador, dentro de la misma transacción.
8. Confirmar. Solo después de esa confirmación comunicar el radicado al navegador y permitir procesar el correo.
9. Ante un fallo anterior a la confirmación, revertir toda la transacción. Ante una clave duplicada, revertir, liberar la conexión y recuperar de forma autorizada el registro ya confirmado. Ante un interbloqueo, reintentar con límite; ante un resultado de commit incierto, resolver mediante el mismo UUID.

No se usa `MAX(radicado) + 1`. La fila anual bloqueada serializa la asignación y los índices únicos ofrecen una segunda garantía. El fallo del correo no revierte un radicado confirmado. El cambio de año utiliza otra fila de contador. No se permite borrar/reiniciar contadores ni reutilizar radicados.

## Pruebas y aprobación posteriores

Primero se requiere confirmación de TI de la base de destino y del alcance de permisos. Se recomienda una base exclusiva de Costos o un espacio expresamente asignado por TI; la visibilidad de una base no demuestra autorización para utilizarla.

Presentar los nombres definitivos y el DDL para autorización explícita antes de ejecutar cualquier escritura. Realizar las pruebas de primer número, incremento, cambio de año, solicitudes simultáneas, claves repetidas, rollback y fallo SMTP en un entorno de pruebas aislado aprobado. La suite `test:mysql` existente crea y elimina una base temporal: **no ejecutarla contra el servidor institucional durante esta fase**.

También están excluidos `db:migrate`, el backend normal y su worker, porque pueden realizar escrituras. No se cambia el `.env` ni se guardan contraseñas durante el diagnóstico.
