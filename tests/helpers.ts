import { expect, type Page } from '@playwright/test';
import { projects } from '../src/services/fixtures';

// Network mocks exist only in tests; production always calls the backend.
export async function mockApi(page: Page, empty = false) {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body =
      path === '/api/projects'
        ? empty
          ? []
          : projects
        : path === '/api/queue'
          ? { position: 9 }
          : path === '/api/session'
            ? { ready: true }
            : {
                reference: '202601',
                date: '2026-11-06T18:00:00Z',
                projectName: 'Recuperación del parque de barrio',
                emailStatus: 'pending',
              };
    await route.fulfill({
      status: path === '/api/requests' ? 201 : 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}
export async function fillIdentity(page: Page) {
  await page.getByLabel('Número de identificación').fill('001234567');
  await page.getByLabel('Nombre completo').fill('Mariana de Prueba');
  await page.getByLabel('Correo electrónico').fill('mariana@example.com');
}

export async function dismissWelcome(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Información importante antes de comenzar' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Entendido, comenzar encuesta' }).click();
  await expect(dialog).toHaveCount(0);
}
