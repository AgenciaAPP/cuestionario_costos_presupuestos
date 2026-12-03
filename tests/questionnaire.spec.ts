import { expect, test, type Page } from '@playwright/test';
import { dismissWelcome, fillIdentity, mockApi } from './helpers';
test.beforeEach(async ({ page }) => {
  await mockApi(page);
});
const words = (n: number) => Array.from({ length: n }, (_, i) => `palabra${i}`).join(' ');
async function identify(page: Page) {
  await page.goto('/');
  await dismissWelcome(page);
  await fillIdentity(page);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
}
async function newProject(page: Page, art = false) {
  await identify(page);
  await page.getByText('Sí, es una nueva solicitud', { exact: true }).click();
  await page.getByLabel('Nombre del proyecto').fill('Recuperación del parque de barrio');
  await page
    .getByLabel('Dirección/Subdirección que realiza la solicitud')
    .selectOption('Subdirección Paisaje y Patrimonio');
  await page
    .getByText(art ? 'Arte Urbano' : 'Elaboración de presupuesto de obra', { exact: true })
    .click();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByLabel('Latitud', { exact: true }).fill('6.2442');
  await page.getByLabel('Longitud', { exact: true }).fill('-75.5812');
  await page.getByText('Media', { exact: true }).click();
  await expect(page.getByText('Posición estimada en cola: 9')).toBeVisible();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByLabel('Modelo de contratación').selectOption('Administración Delegada');
  await page.getByText('Distrito', { exact: true }).click();
  await page.getByLabel('Indique el alcance').fill(words(50));
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
}
async function yesNo(page: Page, field: string, value: string) {
  await page.locator(`[data-field="${field}"]`).getByText(value, { exact: true }).click();
}
async function completeTechnical(page: Page) {
  for (const name of [
    'construction',
    'usage',
    'dimensions',
    'technicalArea',
    'materials',
    'finishes',
    'requirements',
    'installations',
  ])
    await page.locator(`[name="${name}"]`).fill('Información técnica del proyecto');
}
test('solicitud completa con planos, cantidades no, revisión y doble clic de envío', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await newProject(page);
  await yesNo(page, 'hasPlans', 'Sí');
  await yesNo(page, 'atHeight', 'No');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page
    .getByLabel('Enlace a la documentación del proyecto')
    .fill('https://example.com/planos');
  await yesNo(page, 'hasQuantities', 'No');
  await expect(page.getByText(/Las cantidades deberán estimarse/)).toBeVisible();
  await yesNo(page, 'hasSpecs', 'No');
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu solicitud', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar y continuar' }).click();
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click();
  await expect(
    page.getByText('Confirma la información y los permisos de los enlaces para enviar.'),
  ).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).dblclick();
  await expect(
    page.getByRole('heading', { name: 'Solicitud radicada correctamente' }),
  ).toBeVisible();
  await expect(page.getByText(/\d{6,}/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.getByRole('heading', { name: 'Solicitante', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('agencia-app:costos:draft:v1'))).toBeNull();
  expect(errors).toEqual([]);
});
test('Arte Urbano valida altura y permite reemplazar planos por referencias sin errores ocultos', async ({
  page,
}) => {
  await newProject(page, true);
  await yesNo(page, 'hasPlans', 'Sí');
  await yesNo(page, 'atHeight', 'No');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.locator('[data-field="height"] .field-error')).toBeVisible();
  await page.getByLabel('¿A qué altura se realizará?').fill('6');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByLabel('Enlace a la documentación del proyecto').fill('enlace incorrecto');
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(page.getByText('Ingresa un enlace válido (https://…).')).toBeVisible();
  await page.getByRole('button', { name: 'Anterior', exact: true }).click();
  await yesNo(page, 'hasPlans', 'No');
  await yesNo(page, 'hasReferences', 'Sí');
  await page.getByLabel('Altura (m)').fill('6');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByLabel('Enlace a renders').fill('https://example.com/render');
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu solicitud', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('enlace incorrecto')).toHaveCount(0);
});
test('sin planos ni referencias exige descripción técnica y permite revisión sin fotografías', async ({
  page,
}) => {
  await newProject(page);
  await yesNo(page, 'hasPlans', 'No');
  await yesNo(page, 'hasReferences', 'No');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.locator('[data-field="construction"] .field-error')).toBeVisible();
  await completeTechnical(page);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu solicitud', exact: true }),
  ).toBeVisible();
});
test('modificación por presupuesto usa pesos numéricos y pasos adaptativos', async ({ page }) => {
  await identify(page);
  await page.getByText('No, deseo modificar una solicitud anterior', { exact: true }).click();
  await page.getByLabel('Seleccione el proyecto').selectOption('PR-2026-0184');
  await page.getByText('Superó el límite presupuestal', { exact: true }).click();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await yesNo(page, 'contractChanged', 'Sí');
  await page
    .getByLabel('Modelo de contratación', { exact: false })
    .selectOption('Concurso de Méritos');
  await yesNo(page, 'fundingChanged', 'Sí');
  await page.getByText('Otro', { exact: true }).click();
  await page.getByLabel('¿Cuál es el origen de los recursos?').fill('Convenio de cooperación');
  await page.getByLabel('¿Cuál es el límite presupuestal?').fill('85000000');
  await expect(page.getByLabel('¿Cuál es el límite presupuestal?')).toHaveValue('85.000.000');
  await page.getByLabel('¿Cuáles son los elementos prescindibles').fill('Mobiliario decorativo');
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu solicitud', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Ubicación y características', exact: true }),
  ).toHaveCount(0);
});
test('borrador restaura y descarte pide confirmación', async ({ page }) => {
  await identify(page);
  await page.getByText('Sí, es una nueva solicitud', { exact: true }).click();
  await page.getByLabel('Nombre del proyecto').fill('Borrador del parque');
  await page.getByRole('button', { name: 'Guardar borrador', exact: true }).click();
  await page.reload();
  await dismissWelcome(page);
  await expect(page.getByLabel('Nombre del proyecto')).toHaveValue('Borrador del parque');
  await page.getByRole('button', { name: 'Descartar borrador', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Conservar borrador' }).click();
  await expect(page.getByLabel('Nombre del proyecto')).toHaveValue('Borrador del parque');
  await page.getByRole('button', { name: 'Descartar borrador', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Descartar borrador', exact: true })
    .click();
  await expect(page.getByLabel('Número de identificación')).toHaveValue('');
});
test('modificación de diseños exige 100 palabras, descripción y soportes', async ({ page }) => {
  await identify(page);
  await page.getByText('No, deseo modificar una solicitud anterior', { exact: true }).click();
  await page.getByLabel('Seleccione el proyecto').selectOption('PR-2026-0162');
  await page.getByText('Modificaciones en los diseños', { exact: true }).click();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await yesNo(page, 'contractChanged', 'No');
  await yesNo(page, 'fundingChanged', 'No');
  await page.getByLabel('Explique detalladamente').fill(words(99));
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByText('Describe la modificación con mínimo 100 palabras.')).toBeVisible();
  await page.getByLabel('Explique detalladamente').fill(words(100));
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await completeTechnical(page);
  await page.getByLabel('Altura (m)').fill('10');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page
    .getByLabel('Planos, renders o fotografías de los cambios realizados')
    .fill('https://example.com/cambios');
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu solicitud', exact: true }),
  ).toBeVisible();
});
test('otro motivo exige 50 palabras y los campos del proyecto nuevo no aparecen', async ({
  page,
}) => {
  await identify(page);
  await page.getByText('No, deseo modificar una solicitud anterior', { exact: true }).click();
  await page.getByLabel('Seleccione el proyecto').selectOption('PR-2026-0184');
  await page.getByText('Otro', { exact: true }).click();
  await page.getByLabel('¿Cuál es el motivo?', { exact: false }).fill('Actualización por convenio');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await yesNo(page, 'contractChanged', 'No');
  await yesNo(page, 'fundingChanged', 'No');
  await page.getByLabel('Describa brevemente').fill(words(49));
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(page.getByText('Describe la modificación con mínimo 50 palabras.')).toBeVisible();
  await page.getByLabel('Describa brevemente').fill(words(50));
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Revisa tu solicitud', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Información técnica', exact: true })).toHaveCount(
    0,
  );
});
test('el usuario sin proyectos recibe un estado vacío útil', async ({ page }) => {
  await page.goto('/');
  await dismissWelcome(page);
  await page.getByLabel('Número de identificación').fill('0000001002');
  await mockApi(page, true);
  await page.getByLabel('Nombre completo').fill('Santiago de Prueba');
  await page.getByLabel('Correo electrónico').fill('santiago@example.com');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByText('No, deseo modificar una solicitud anterior', { exact: true }).click();
  await expect(page.getByText('Aún no tienes proyectos enviados', { exact: true })).toBeVisible();
  await page.getByText('Sí, es una nueva solicitud', { exact: true }).click();
  await expect(page.getByLabel('Nombre del proyecto')).toBeVisible();
});
for (const width of [360, 390, 768, 1280, 1440]) {
  test(`responsive ${width}px, navegación y mapa sin overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await identify(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: `test-results/proyecto-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByText('Sí, es una nueva solicitud', { exact: true }).click();
    await page.getByLabel('Nombre del proyecto').fill('Parque de barrio');
    await page
      .getByLabel('Dirección/Subdirección que realiza la solicitud')
      .selectOption('Dirección General');
    await page.getByText('Arte Urbano', { exact: true }).click();
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await expect(page.getByLabel('Latitud', { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: `test-results/ubicacion-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  });
}
