import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { emptyForm, type FormValues } from '../src/domain/model';
import { users } from '../src/services/fixtures';
import { dismissWelcome, mockApi } from './helpers';

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});
const email = 'costosypresupuestos@app.gov.co';
const instruction = `Importante: Antes de enviar la encuesta, asegúrate de compartir las carpetas o archivos de Google Drive con el correo ${email} y otorgarle permisos de acceso para que el equipo de Costos y Presupuestos pueda consultar la información.`;
const words = (n: number) => Array.from({ length: n }, (_, i) => `palabra${i}`).join(' ');
const validValues: FormValues = {
  ...emptyForm,
  document: users[0].document,
  userId: users[0].id,
  userName: users[0].name,
  userDepartment: users[0].department,
  email: users[0].email,
  requestType: 'new',
  projectName: 'Proyecto con documentación',
  department: users[0].department,
  types: ['Elaboración de presupuesto de obra'],
  latitude: 6.2442,
  longitude: -75.5812,
  priority: 'Media',
  contract: 'Administración Delegada',
  funding: 'Distrito',
  scope: words(50),
  hasPlans: 'Sí',
  atHeight: 'No',
  plansUrl: 'https://drive.google.com/drive/folders/planos',
  hasQuantities: 'Sí',
  quantitiesUrl: 'https://drive.google.com/drive/folders/cantidades',
  hasSpecs: 'Sí',
  specsUrl: 'https://drive.google.com/drive/folders/especificaciones',
  confirmed: true,
};

for (const width of [360, 768, 1440]) {
  test(`aviso inicial, foco y logotipo institucional a ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.setViewportSize({ width, height: 640 });
    await page.goto('/');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      'Bienvenido al formulario de Costos y Presupuestos de la Agencia APP de Medellín.',
    );
    await expect(dialog).toContainText('asterisco (*) son de carácter obligatorio');
    await expect(dialog).toContainText(
      'Por favor, revisa cuidadosamente tus respuestas antes de finalizar.',
    );
    const begin = dialog.getByRole('button', { name: 'Entendido, comenzar encuesta' });
    await expect(begin).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(begin).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(begin).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs(box!.x + box!.width / 2 - width / 2)).toBeLessThan(2);
    expect(Math.abs(box!.y + box!.height / 2 - 320)).toBeLessThan(2);
    expect(box!.height).toBeLessThanOrEqual(608);
    await page.screenshot({ path: `test-results/aviso-${width}.png`, fullPage: true });
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Primero, tus datos' })).toBeFocused();
    const logo = page.getByRole('img', { name: 'Logotipo oficial de la Agencia APP de Medellín' });
    await expect(logo).toBeVisible();
    const logoUrl = await logo.locator('image').getAttribute('href');
    expect(logoUrl).toContain('logotipoapp');
    await expect
      .poll(() =>
        page.evaluate(
          (url) =>
            new Promise<boolean>((resolve) => {
              const image = new Image();
              image.onload = () =>
                resolve(image.naturalWidth === image.naturalHeight && image.naturalWidth > 0);
              image.onerror = () => resolve(false);
              image.src = url!;
            }),
          logoUrl,
        ),
      )
      .toBe(true);
    const logoBox = await logo.boundingBox();
    expect(logoBox!.width / logoBox!.height).toBeCloseTo(900 / 960, 2);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.getByRole('button', { name: 'Ayuda' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.getByRole('link', { name: email, exact: true })).toHaveAttribute(
      'href',
      `mailto:${email}`,
    );
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Ayuda' })).toBeFocused();
    await page.reload();
    await dismissWelcome(page);
    expect(errors).toEqual([]);
  });
}

test('recargar muestra el aviso y conserva el borrador; cada enlace mantiene el recordatorio', async ({
  page,
  context,
}) => {
  await page.addInitScript((values) => {
    if (!localStorage.getItem('agencia-app:costos:draft:v1')) {
      localStorage.setItem(
        'agencia-app:costos:draft:v1',
        JSON.stringify({
          version: 1,
          values,
          step: 'documentation',
          savedAt: new Date().toISOString(),
        }),
      );
    }
  }, validValues);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await dismissWelcome(page);
  await expect(page.getByLabel('Enlace a la documentación del proyecto')).toHaveValue(
    validValues.plansUrl,
  );
  await expect(page.locator('.access-reminder')).toHaveCount(3);
  for (const reminder of await page.locator('.access-reminder').all()) {
    await expect(reminder.locator('p').first()).toHaveText(instruction);
    await expect(reminder.getByRole('link', { name: email })).toHaveAttribute(
      'href',
      `mailto:${email}`,
    );
  }
  await page.getByRole('button', { name: 'Copiar correo', exact: true }).first().click();
  await expect(page.locator('.copy-status').first()).toHaveText('Correo copiado.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(email);
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('Permiso denegado')) },
    }),
  );
  await page.getByRole('button', { name: 'Copiar correo', exact: true }).first().click();
  await expect(page.locator('.copy-status').first()).toContainText('Selecciona el correo');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page.screenshot({ path: 'test-results/permisos-drive-360.png', fullPage: true });
  await page.getByRole('button', { name: 'Guardar borrador', exact: true }).click();
  await page.reload();
  await dismissWelcome(page);
  await expect(page.getByLabel('Enlace a las cantidades de obra')).toHaveValue(
    validValues.quantitiesUrl,
  );
});

test('el envío exige confirmación y señala la documentación obligatoria pendiente', async ({
  page,
}) => {
  await page.addInitScript((values) => {
    localStorage.setItem(
      'agencia-app:costos:draft:v1',
      JSON.stringify({
        version: 1,
        values,
        step: 'send',
        savedAt: new Date().toISOString(),
      }),
    );
  }, validValues);
  await page.goto('/');
  await dismissWelcome(page);
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click();
  await expect(page.getByRole('checkbox')).toBeFocused();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Anterior', exact: true }).click();
  await page.getByRole('button', { name: 'Editar Documentación' }).click();
  await page.getByLabel('Enlace a la documentación del proyecto').fill('');
  await page.getByRole('button', { name: 'Revisar solicitud', exact: true }).click();
  await expect(page.getByLabel('Enlace a la documentación del proyecto')).toBeFocused();
  await expect(page.locator('[data-field="plansUrl"] .field-error')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Solicitud radicada correctamente' })).toHaveCount(
    0,
  );
});
