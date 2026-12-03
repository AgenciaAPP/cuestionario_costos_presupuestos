import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dismissWelcome, fillIdentity, mockApi } from './helpers';
test.beforeEach(async ({ page }) => {
  await mockApi(page);
});
test('accesibilidad WCAG AA: identificación, proyecto, diálogos y teclado', async ({ page }) => {
  await page.goto('/');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  const begin = page.getByRole('button', { name: 'Entendido, comenzar encuesta' });
  await expect(begin).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(begin).toBeFocused();
  await dismissWelcome(page);
  await expect(page.getByRole('heading', { name: 'Primero, tus datos' })).toBeFocused();
  await page.getByRole('link', { name: 'Ir al contenido' }).focus();
  await expect(page.getByRole('link', { name: 'Ir al contenido' })).toBeFocused();
  await page.getByRole('button', { name: 'Ayuda' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Ayuda' })).toBeFocused();
  await fillIdentity(page);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByText('Sí, es una nueva solicitud', { exact: true }).click();
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page.getByLabel('Nombre del proyecto').fill('Proyecto accesible');
  await page
    .getByLabel('Dirección/Subdirección que realiza la solicitud')
    .selectOption('Dirección General');
  await page.getByText('Arte Urbano', { exact: true }).click();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByLabel('Latitud', { exact: true })).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
});
