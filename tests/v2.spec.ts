import { expect, test } from '@playwright/test';
import { dismissWelcome, fillIdentity, mockApi } from './helpers';
import { validValues } from '../server/tests/support';
import { DRAFT_KEY, TAB_DRAFT_KEY } from '../src/services/draft';

test('identificación manual obligatoria, sin consulta de cédula, recuperable tras recarga', async ({
  page,
}) => {
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) calls.push(r.url());
  });
  await page.goto('/');
  await dismissWelcome(page);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  for (const field of ['document', 'userName', 'email'])
    await expect(page.locator(`[data-field="${field}"] .field-error`)).toBeVisible();
  await fillIdentity(page);
  await page.getByLabel('Número de identificación').fill('00abc1234567');
  await expect(page.getByLabel('Número de identificación')).toHaveValue('001234567');
  await page.getByLabel('Correo electrónico').fill('correo-inválido');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByText('Ingresa un correo electrónico válido.')).toBeVisible();
  await page.getByLabel('Correo electrónico').fill('mariana@example.com');
  await page.reload();
  await dismissWelcome(page);
  await expect(page.getByLabel('Número de identificación')).toHaveValue('001234567');
  await expect(page.getByLabel('Nombre completo')).toHaveValue('Mariana de Prueba');
  await expect(page.getByLabel('Correo electrónico')).toHaveValue('mariana@example.com');
  expect(calls).toEqual([]);
});

test('dos pestañas conservan ambas versiones y piden una elección antes de reemplazar', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await dismissWelcome(page);
  const name = 'Nombre completo';
  const savedName = (value: string) =>
    page.waitForFunction(
      ({ key, value }) =>
        JSON.parse(localStorage.getItem(key) ?? 'null')?.values.userName === value,
      { key: DRAFT_KEY, value },
    );
  await page.getByLabel(name).fill('Borrador inicial');
  await savedName('Borrador inicial');

  const second = await context.newPage();
  await second.goto('/');
  await dismissWelcome(second);
  await expect(second.getByLabel(name)).toHaveValue('Borrador inicial');
  await page.getByLabel(name).fill('Versión compartida reciente');
  await savedName('Versión compartida reciente');
  await second.getByLabel(name).fill('Respuestas de la segunda pestaña');
  await expect(second.getByText('El borrador compartido cambió en otra pestaña.')).toBeVisible();
  await second.waitForFunction(
    ({ key }) =>
      JSON.parse(sessionStorage.getItem(key) ?? 'null')?.draft.values.userName ===
      'Respuestas de la segunda pestaña',
    { key: TAB_DRAFT_KEY },
  );
  await second.reload();
  await dismissWelcome(second);
  await expect(second.getByLabel(name)).toHaveValue('Respuestas de la segunda pestaña');
  await expect(second.getByRole('button', { name: 'Reemplazar con mis respuestas' })).toBeVisible();
  await savedName('Versión compartida reciente');

  await second.getByRole('button', { name: 'Reemplazar con mis respuestas' }).click();
  await savedName('Respuestas de la segunda pestaña');
  await expect(page.getByRole('button', { name: 'Cargar borrador compartido' })).toBeVisible();
  await page.getByRole('button', { name: 'Cargar borrador compartido' }).click();
  await expect(page.getByLabel(name)).toHaveValue('Respuestas de la segunda pestaña');
});

test('409 muestra el radicado existente, permite revisar y conserva la clave y las respuestas', async ({
  page,
}) => {
  await mockApi(page);
  const idempotencyKey = 'bde8d7c1-cc8b-4b34-9f39-20573511863e';
  await page.addInitScript(
    ({ key, values, idempotencyKey }) => {
      if (sessionStorage.getItem('seed-409')) return;
      sessionStorage.setItem('seed-409', 'true');
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          values,
          step: 'send',
          savedAt: new Date().toISOString(),
          idempotencyKey,
        }),
      );
    },
    { key: DRAFT_KEY, values: validValues(), idempotencyKey },
  );
  const submittedKeys: string[] = [];
  let responseLost = true;
  const originalReceipt = {
    reference: '202609',
    date: '2026-11-06T18:00:00Z',
    projectName: 'Parque barrial',
    emailStatus: 'pending',
  };
  await page.route('**/api/requests', async (route) => {
    submittedKeys.push(route.request().postDataJSON().metadata.idempotencyKey);
    if (responseLost) {
      responseLost = false;
      await route.fulfill({
        status: 409,
        json: {
          code: 'IDEMPOTENCY_CONFLICT',
          error: 'El envío ya fue radicado.',
          receipt: originalReceipt,
        },
      });
    } else {
      await route.fulfill({ status: 201, json: originalReceipt });
    }
  });
  await page.goto('/');
  await dismissWelcome(page);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enviar solicitud' }).click();
  await expect(page.getByText(/Radicado existente: 202609/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anterior' })).toBeEnabled();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), DRAFT_KEY);
  expect(stored.pendingPayload).toBeUndefined();
  expect(stored.idempotencyKey).toBe(idempotencyKey);
  expect(stored.values.projectName).toBe(validValues().projectName);
  await page.getByRole('button', { name: 'Anterior' }).click();
  await expect(page.getByText(validValues().projectName, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar y continuar' }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enviar solicitud' }).click();
  await expect(
    page.getByRole('heading', { name: 'Solicitud radicada correctamente' }),
  ).toBeVisible();
  expect(submittedKeys).toEqual([idempotencyKey, idempotencyKey]);
});

test('un envío pendiente compartido conserva su reserva frente a otra pestaña', async ({
  page,
  context,
}) => {
  await mockApi(page);
  await page.addInitScript(
    ({ key, values }) => {
      if (!localStorage.getItem(key)) {
        localStorage.setItem(
          key,
          JSON.stringify({
            version: 1,
            values,
            step: 'send',
            savedAt: new Date().toISOString(),
            idempotencyKey: crypto.randomUUID(),
          }),
        );
      }
    },
    { key: DRAFT_KEY, values: validValues() },
  );
  await page.route('**/api/requests', (route) => route.abort('failed'));
  await page.goto('/');
  await dismissWelcome(page);
  const second = await context.newPage();
  await mockApi(second);
  await second.goto('/');
  await dismissWelcome(second);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enviar solicitud' }).click();
  await expect(page.getByText(/Hay un envío pendiente/)).toBeVisible();
  await expect(
    second.getByRole('button', { name: 'Reemplazar con mis respuestas' }),
  ).toBeDisabled();
  await second.getByRole('button', { name: 'Cargar borrador compartido' }).click();
  await expect(second.getByText(/Hay un envío pendiente/)).toBeVisible();
  const stored = await second.evaluate((key) => JSON.parse(localStorage.getItem(key)!), DRAFT_KEY);
  expect(stored.pendingPayload.metadata.idempotencyKey).toBe(stored.idempotencyKey);
});

test('respuesta interrumpida conserva envío y clave tras recarga; solo borra al confirmar', async ({
  page,
}) => {
  await mockApi(page);
  await page.addInitScript((values) => {
    if (!localStorage.getItem('v2-seeded')) {
      localStorage.setItem('v2-seeded', 'yes');
      localStorage.setItem(
        'agencia-app:costos:draft:v1',
        JSON.stringify({ version: 1, values, step: 'send', savedAt: new Date().toISOString() }),
      );
    }
  }, validValues());
  const payloads: unknown[] = [];
  await page.route('**/api/requests', async (route) => {
    payloads.push(route.request().postDataJSON());
    if (payloads.length === 1) await route.abort('failed');
    else
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          reference: '202609',
          date: '2026-11-06T18:00:00Z',
          projectName: 'Parque barrial',
          emailStatus: 'pending',
        }),
      });
  });
  await page.goto('/');
  await dismissWelcome(page);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click();
  await expect(page.getByText(/Hay un envío pendiente/)).toBeVisible();
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('agencia-app:costos:draft:v1')!),
  );
  expect(stored.pendingPayload.metadata.idempotencyKey).toBe(stored.idempotencyKey);
  await page.reload();
  await dismissWelcome(page);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Solicitud radicada correctamente' }),
  ).toBeVisible();
  expect(payloads).toHaveLength(2);
  expect(payloads[1]).toEqual(payloads[0]);
  await expect(page.getByText('202609', { exact: true })).toBeVisible();
  await expect(page.getByText(/está pendiente de envío/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('agencia-app:costos:draft:v1'))).toBeNull();
});
