import { readFile } from 'node:fs/promises';
import { mkdtempSync, writeFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, mysqlOptions } from '../config';
import { parsePayload, validatePayload } from '../domain';
const testEnvironment = {
  SESSION_SECRET: 'session-test-only-'.repeat(3),
  ADMIN_API_TOKEN: 'admin-test-only-'.repeat(3),
  MYSQL_HOST: '127.0.0.1',
  MYSQL_DATABASE: 'costos_test',
  MYSQL_USER: 'test',
  MYSQL_PASSWORD: 'test-only',
};
describe('Configuración privada y ejemplos', () => {
  it('VERIFY_CA conserva la confianza de CA, desactiva solo identidad y limita el pool a cinco', () => {
    const dir = mkdtempSync(join(tmpdir(), 'costos-config-test-'));
    const file = join(dir, 'test-ca.pem');
    writeFileSync(file, 'TEST_CERTIFICATE_PLACEHOLDER');
    try {
      const c = loadConfig({
        ...testEnvironment,
        MYSQL_SSL_MODE: 'VERIFY_CA',
        MYSQL_SSL_CA_FILE: file,
      });
      const options = mysqlOptions(c);
      expect(options.ssl?.rejectUnauthorized).toBe(true);
      expect(options.ssl?.verifyIdentity).toBe(false);
      expect(options.ssl?.ca?.toString()).toBe('TEST_CERTIFICATE_PLACEHOLDER');
      expect(options.connectionLimit).toBe(5);
      expect(options.queueLimit).toBe(25);
      expect(c.MYSQL_WRITES_ENABLED).toBe(false);
      expect(() => loadConfig({ ...testEnvironment, MYSQL_POOL_LIMIT: '6' })).toThrow();
      expect(() => loadConfig({ ...testEnvironment, MYSQL_SSL_MODE: 'VERIFY_CA' })).toThrow();
      expect(() => loadConfig({ ...testEnvironment, NODE_TLS_REJECT_UNAUTHORIZED: '0' })).toThrow();
    } finally {
      rmSync(file);
      rmdirSync(dir);
    }
  });
  it('exige secretos privados y conexiones cifradas en producción', () => {
    expect(() => loadConfig({})).toThrow();
    expect(() => loadConfig({ ...testEnvironment, NODE_ENV: 'production' })).toThrow();
    const c = loadConfig({
      ...testEnvironment,
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://costos.example.com',
      MYSQL_SSL: 'true',
    });
    expect(mysqlOptions(c).ssl?.rejectUnauthorized).toBe(true);
    expect(c.SMTP_REQUIRE_TLS).toBe(true);
  });
  it('mantiene la identificación del Excel desactivada hasta habilitarla explícitamente', () => {
    expect(loadConfig(testEnvironment).EXCEL_INCLUDE_IDENTIFICATION).toBe(false);
    expect(
      loadConfig({ ...testEnvironment, EXCEL_INCLUDE_IDENTIFICATION: 'false' })
        .EXCEL_INCLUDE_IDENTIFICATION,
    ).toBe(false);
    expect(
      loadConfig({ ...testEnvironment, EXCEL_INCLUDE_IDENTIFICATION: 'true' })
        .EXCEL_INCLUDE_IDENTIFICATION,
    ).toBe(true);
  });
  it('permite remitente independiente, mantiene receptor institucional y SMTP pendiente sin configurar', () => {
    const c = loadConfig({ ...testEnvironment, SMTP_FROM: 'remitente@example.com' });
    expect(c.SMTP_FROM).toBe('remitente@example.com');
    expect(c.SMTP_TO).toBe('costosypresupuestos@app.gov.co');
    expect(loadConfig({ ...testEnvironment, SMTP_FROM: '' }).SMTP_FROM).toBeUndefined();
  });
  it('el ejemplo documentado cumple el contrato y todas las reglas originales', async () => {
    const json = JSON.parse(
      await readFile(new URL('../../docs/solicitud.example.json', import.meta.url), 'utf8'),
    );
    expect(validatePayload(parsePayload(json)).answers.document).toBe('001234567');
  });
});
