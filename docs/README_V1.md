# Agencia APP · Equipo de Costos

Aplicación institucional para diligenciar solicitudes de estructuración presupuestal mediante pasos adaptativos. Incluye nueva solicitud, modificaciones, revisión editable, borrador local y envío simulado. La implementación es frontend: no autentica usuarios, no envía correos ni registra solicitudes en un backend institucional.

## Ejecutar

Requisitos: Node.js 22.13+ o 24 LTS y npm. Desarrollado y verificado con Node 24.

```sh
npm ci
npm run dev
```

Abre http://127.0.0.1:5173. El servidor permanece accesible solo en el equipo local.

Usuarios de demostración, centralizados en `src/services/fixtures.ts`:

| Cédula     | Persona ficticia         | Proyectos                         |
| ---------- | ------------------------ | --------------------------------- |
| 0000001001 | Mariana de Prueba | Dos proyectos; uno de Arte Urbano |
| 0000001002 | Santiago de Prueba   | Sin proyectos anteriores          |

Los demás documentos muestran «No encontramos una persona». El enlace de demostración del primer paso completa la primera cédula.

## Comandos

```sh
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm run preview
```

`build` genera `dist/`. `preview` permite revisar ese build. Playwright inicia y detiene su propio servidor y verifica el navegador Chromium; las capturas y trazas quedan en `test-results/` (no se versionan).

## Stack y arquitectura

React 19, TypeScript estricto, Vite, Tailwind CSS 4, React Hook Form, Zod 4, Lucide, React Leaflet y OpenStreetMap. Manrope se sirve localmente desde el paquete de fuentes. Controles propios reutilizables, inputs nativos y `<dialog>` mantienen una interfaz ligera y accesible sin una biblioteca adicional de componentes. Las transiciones se realizan con CSS y respetan `prefers-reduced-motion`; no se necesita Framer Motion.

```text
src/
  App.tsx                    Orquestación, navegación y envío
  components/                Shell, controles, mapa y pantallas por responsabilidad
  domain/
    model.ts                 Tipos, opciones originales y contratos de datos
    flow.ts                  Campos activos, pasos, Zod, limpieza y payload
    flow.test.ts             Pruebas de las reglas de negocio
  hooks/useDraft.ts          Guardado automático con debounce
  services/
    api.ts                   Contrato CostRequestService y adaptador mock
    fixtures.ts              Usuarios, proyectos, prioridades y latencia
    draft.ts                 Contrato DraftStorage y adaptador localStorage
    services.test.ts         Persistencia, estados vacíos e idempotencia
  styles/
    tokens.css               Colores y tokens de identidad centralizados
    app.css                  Componentes, estados y responsive
tests/                       Pruebas de navegador y accesibilidad
```

El encabezado utiliza el logotipo institucional oficial de `logotipoapp.png`, conservando sus proporciones. El color primario y los colores semánticos se pueden cambiar desde `tokens.css`.

## Fuente funcional y decisiones

Se conserva `Cuestionario Equipo de Costos (1).txt`, documento original encontrado en la raíz, con el correo del área actualizado. No existía `docs/cuestionario-costos.txt`. Las instrucciones del encargo complementan ese flujo.

El correo oficial del área es `costosypresupuestos@app.gov.co`. Cada campo de enlace recuerda que debe otorgarse acceso a ese correo y permite copiarlo. Al ingresar o recargar se muestra un aviso sobre los campos obligatorios; cerrarlo conserva el borrador y lleva el foco al título del paso actual.

- La selección nueva/modificación está en Proyecto. Una nueva solicitud tiene ocho pasos; las modificaciones por presupuesto u otro motivo tienen cinco y las modificaciones de diseños tienen siete.
- Las preguntas de decisión Sí/No son obligatorias porque determinan qué campos aplican. Las propiedades técnicas de planos/referencias sin asterisco permanecen opcionales. La sección «Descripción técnica obligatoria» exige los datos descriptivos; estado actual y fotografías siguen siendo opcionales cuando no aplican. Puede escribirse «No aplica» en requerimientos o instalaciones.
- «Estimación presupuestal preliminar» conserva la misma lógica documental: el original menciona menos requerimientos sin definir exenciones concretas. No se inventaron reglas que omitan preguntas.
- La altura es obligatoria para Arte Urbano (también se consulta el tipo del proyecto anterior) y cuando se declara trabajo en altura. Se registra numéricamente en metros. El área general permite m² o una descripción global; no es obligatoria según el original.
- Las propiedades técnicas se agrupan antes de Documentación para mantener pasos coherentes. Los enlaces, formatos esperados y recordatorios de permisos originales están conservados.
- Se normaliza «Propio» de las modificaciones a «Propios (Agencia APP)», sin cambiar su significado.
- Las reglas activas se calculan en `flow.ts`. El formulario elimina campos exclusivos de ramas ocultas y sus errores. Los datos compartidos que conservan significado (por ejemplo, materiales o acabados) se mantienen al cambiar entre planos y referencias. Cambiar nueva/modificación reinicia todos los datos del proyecto; cambiar motivo reinicia la explicación y los datos específicos del motivo.
- Antes de construir el payload se vuelve a limpiar y validar **todo** el flujo, incluso cuando se restaura un borrador. La revisión muestra solo campos de la ruta vigente. El payload usa grupos explícitos y una unión discriminada nueva/modificación; nunca envía el objeto completo del formulario.
- La moneda se guarda como número de pesos COP; el formato de miles es solo visual. El contador de palabras reconoce letras y números Unicode y no cuenta puntuación aislada.
- El mapa inicia en Medellín. Se puede hacer clic, arrastrar el marcador o ingresar coordenadas con teclado. La dirección textual es opcional. No se incluye geocodificación: una búsqueda requeriría acordar proveedor y política de uso. Las teselas de OpenStreetMap requieren internet; ante errores se conservan los campos de coordenadas y se ofrece reintento.

## Borradores y envío

El borrador se almacena con versión en `agencia-app:costos:draft:v1`, con debounce de 650 ms, guardado explícito y validación estructural Zod al restaurar. Solo existe un borrador por navegador. Los errores de almacenamiento se muestran. El descarte requiere confirmación. La confirmación de envío siempre se solicita nuevamente al restaurar.

El formulario valida por paso, asocia errores al control y enfoca el primero. Volver atrás conserva información aplicable. No se permite saltar a pasos futuros. Un bloqueo síncrono y un estado de carga impiden doble envío; el servicio reutiliza la promesa por clave de idempotencia. La simulación usa latencia fija, sin fallos aleatorios. Después del éxito se elimina el borrador y se permite consultar el resumen o iniciar otra solicitud.

## Conectar un backend real

Implementa `CostRequestService` y sustituye el objeto exportado `costService` en `src/services/api.ts`. Los componentes dependen de ese contrato; los métodos son:

- `getUserByDocument(documentNumber): Promise<User | null>`
- `getProjectsByUser(userId): Promise<Project[]>`
- `getQueuePosition(priority): Promise<number>`
- `saveDraft(draft): Promise<void>`
- `submitCostRequest(payload): Promise<Receipt>`

Usa `fetch` o Axios dentro del adaptador, valida las respuestas y transforma los DTO al contrato del dominio. Para borradores remotos, adapta además la carga y eliminación de `DraftStorage`/el arranque de `App` a operaciones asíncronas. Implementa guardado con versión y control de concurrencia, no solo el endpoint de escritura. El adaptador actual guarda localmente sin una petición en vuelo.

El servidor debe verificar sesión/permisos, pertenencia del proyecto al usuario, las mismas reglas condicionales y la clave de idempotencia (`metadata.idempotencyKey`), y asignar radicados únicos. La cédula simulada **no es autenticación**. La cola y el radicado definitivos deben provenir del backend. El backend también debe aplicar su política de privacidad y retención; el borrador local actual no es un almacén multiusuario. No incluir secretos en variables `VITE_*`.

Los enlaces aceptan HTTP/HTTPS, rechazan credenciales embebidas y esquemas ejecutables, y abren con `noopener noreferrer`. No se usa HTML del usuario. El frontend recuerda los permisos de las carpetas, pero no puede verificarlos en servicios externos.

## Validación y accesibilidad

Las pruebas cubren las ramas con/sin planos, cantidades y referencias, Arte Urbano, mínimos de palabras, modificaciones por presupuesto/diseños/otro, limpieza de campos, URLs, borradores corruptos y doble envío. Playwright comprueba recorridos completos, persistencia, diálogos, teclado y ausencia de desbordamiento en 360, 390, 768, 1280 y 1440 px. Axe comprueba reglas automatizables WCAG A/AA. Estas pruebas no sustituyen una auditoría manual integral con lectores de pantalla.

Verificación de entrega (1 de octubre de 2026, Windows y Node 24.19): lint y typecheck aprobados; 22 pruebas unitarias y 14 pruebas de navegador aprobadas; build de producción generado; auditoría npm sin vulnerabilidades. Rollup muestra dos avisos de anotaciones en comentarios internos de Zod: elimina esos comentarios y completa el build. Playwright puede mostrar un aviso de variables de color de la terminal; no afecta las pruebas.

Verificación de la actualización institucional (3 de noviembre de 2026): lint y typecheck sin errores ni advertencias; 28 pruebas unitarias y 19 pruebas de navegador aprobadas; compilación de producción correcta. Se comprobaron los campos obligatorios de seis ramas del formulario, el aviso en cada recarga, el foco y el teclado, la conservación del borrador, los permisos de Drive y la copia del correo (incluido el permiso denegado). Axe no reportó infracciones en las pantallas verificadas y se revisaron capturas de móvil y escritorio. El PNG del build es idéntico al original. No quedan referencias al correo anterior en el proyecto. Continúan los avisos internos de Zod durante la compilación y el envío simulado existente. No había un favicon anterior que reemplazar.
