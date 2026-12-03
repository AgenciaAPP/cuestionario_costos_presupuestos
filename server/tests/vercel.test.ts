import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { readinessStatus } from '../availability';
import { mysqlOptions } from '../config';
import { createMailBatch } from '../mail-batch';
import { createVercelApi, loadVercelConfig } from '../vercel';
import { MemoryRepository, validPayload } from './support';

const production = {
  VERCEL_ENV: 'production',
  APP_ORIGIN: 'https://costos.example',
  SESSION_SECRET: 's'.repeat(32),
  ADMIN_API_TOKEN: 'a'.repeat(32),
  MYSQL_HOST: 'mysql.example',
  MYSQL_DATABASE: 'agenciaapp_costos_presupuestos',
  MYSQL_USER: 'cuenta-ficticia',
  MYSQL_PASSWORD: 'credencial-ficticia',
  MYSQL_SSL_MODE: 'VERIFY_CA',
  MYSQL_SSL_CA_BASE64: Buffer.from('CA de prueba').toString('base64'),
};
const preview = {
  ...production,
  VERCEL_ENV: 'preview',
  APP_ORIGIN: undefined,
  VERCEL_URL: 'preview.costos.example',
  MYSQL_DATABASE: 'costos_preview_acceptance',
  MYSQL_USER: 'costos_preview_api',
};

describe('Configuración y API de Vercel', () => {
  it('arranca con escrituras y correo apagados y conserva VERIFY_CA sin rutas locales', async () => {
    const env = { ...production, MYSQL_SSL_CA_FILE: 'C:/inexistente/ca.pem' };
    const config = loadVercelConfig(env);
    expect(config).toMatchObject({
      MYSQL_WRITES_ENABLED: false,
      MAIL_WORKER_ENABLED: false,
      MYSQL_POOL_LIMIT: 2,
      NODE_ENV: 'production',
    });
    expect(mysqlOptions(config)).toMatchObject({
      ssl: { ca: Buffer.from('CA de prueba'), rejectUnauthorized: true, verifyIdentity: false },
    });
    const session = await request(createVercelApi(env)).get('/api/session').expect(200);
    expect(session.headers['set-cookie'][0]).toMatch(/HttpOnly; Secure; SameSite=Strict/);
  });

  it('limita el pool y falla de forma segura ante configuración institucional inválida', () => {
    expect(() => loadVercelConfig({ ...production, MYSQL_POOL_LIMIT: '6' })).toThrow();
    expect(() => loadVercelConfig({ ...production, MYSQL_SSL_MODE: 'DISABLED' })).toThrow();
    expect(() => loadVercelConfig({ ...production, MYSQL_SSL_CA_BASE64: undefined })).toThrow();
    expect(() =>
      loadVercelConfig({ ...production, MYSQL_DATABASE: preview.MYSQL_DATABASE }),
    ).toThrow();
    expect(() =>
      loadVercelConfig({ ...production, APP_ORIGIN: 'http://costos.example' }),
    ).toThrow();
  });

  it('exige base y usuario aislados para Preview y bloquea el worker aunque se habilite por error', async () => {
    const env = { ...preview, MAIL_WORKER_ENABLED: 'true', CRON_SECRET: 'c'.repeat(32) };
    expect(loadVercelConfig(env)).toMatchObject({
      MAIL_WORKER_ENABLED: false,
      APP_ORIGIN: 'https://preview.costos.example',
    });
    for (const key of ['MYSQL_DATABASE', 'MYSQL_USER'] as const)
      expect(() => loadVercelConfig({ ...env, [key]: production[key] })).toThrow();
    await request(createVercelApi(env)).get('/api/cron/mail').expect(404);
    expect(() => loadVercelConfig({ ...env, VERCEL_ENV: 'development' })).toThrow();
  });

  it('mantiene liveness con secretos ausentes y redacta errores de configuración', async () => {
    const entry = request(createVercelApi({}));
    await entry
      .get('/health/live')
      .expect('Cache-Control', 'no-store')
      .expect(200, { http: 'alive' });
    const ready = await entry.get('/health/ready').expect(503);
    expect(Object.keys(ready.body)).toEqual(['error']);
  });

  it('Cron solo ejecuta GET con Bearer dedicado y no crea cookies', async () => {
    const secret = 'c'.repeat(32);
    const drain = vi.fn(async () => ({ state: 'finished', processed: 0 }));
    const entry = request(createVercelApi({ ...production, CRON_SECRET: secret }));
    await entry.get('/api/cron/mail').set('Authorization', secret).expect(401);
    await entry
      .get('/api/cron/mail')
      .set('Authorization', `Bearer ${production.ADMIN_API_TOKEN}`)
      .expect(401);
    await entry.head('/api/cron/mail').set('Authorization', `Bearer ${secret}`).expect(405);
    await entry.post('/api/cron/mail').set('Authorization', `Bearer ${secret}`).expect(405);
    const disabled = await entry
      .get('/api/cron/mail')
      .set('Authorization', `Bearer ${secret}`)
      .expect(200);
    expect(disabled.body).toEqual({ state: 'disabled', processed: 0 });
    expect(disabled.headers['set-cookie']).toBeUndefined();
    await entry.get('/api/admin/radicados').set('Authorization', `Bearer ${secret}`).expect(401);

    const app = createApp(new MemoryRepository(), loadVercelConfig(production), vi.fn(), {
      mail: { secret, afterRegistration: vi.fn(), drain },
    });
    await request(app).get('/api/cron/mail').expect(401);
    expect(drain).not.toHaveBeenCalled();
    await request(app).get('/api/cron/mail').set('Authorization', `Bearer ${secret}`).expect(200);
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it('programa correo después de registrar y conserva el radicado en el mismo reintento', async () => {
    const repo = new MemoryRepository();
    const afterRegistration = vi.fn(() => expect(repo.records.size).toBe(1));
    const config = { ...loadVercelConfig(production), NODE_ENV: 'test' as const };
    const ready = readinessStatus(
      { mysql: 'available', schema: 'compatible', mysqlWrites: 'available' },
      { database: 'test', writesEnabled: true, workerEnabled: true, smtpConfigured: true },
    );
    const entry = request.agent(
      createApp(repo, config, async () => ready, {
        mail: { secret: 'c'.repeat(32), afterRegistration, drain: vi.fn() },
      }),
    );
    await entry.get('/api/session').expect(200);
    await entry.post('/api/requests').set('Origin', config.APP_ORIGIN).send({}).expect(422);
    expect(afterRegistration).not.toHaveBeenCalled();
    const payload = validPayload();
    for (let i = 0; i < 2; i++) {
      const result = await entry
        .post('/api/requests')
        .set('Origin', config.APP_ORIGIN)
        .send(payload)
        .expect(201);
      expect(result.body.reference).toBe('202601');
    }
    expect(afterRegistration).toHaveBeenCalledTimes(2);
    expect(repo.records.size).toBe(1);
  });
});

describe('Lotes de correo', () => {
  it('mantiene una ejecución activa por instancia y limita la vía rápida a un intento', async () => {
    let complete!: (value: boolean) => void;
    const deliver = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          complete = resolve;
        }),
    );
    const batch = createMailBatch(
      async () => true,
      () => false,
      deliver,
    );
    const first = batch(1);
    await expect(batch(3)).resolves.toEqual({ state: 'busy', processed: 0 });
    complete(true);
    await expect(first).resolves.toEqual({ state: 'finished', processed: 1 });
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('corta el lote por cupo, tiempo, indisponibilidad o Retry-After', async () => {
    const deliver = vi.fn(async () => true);
    const batch = createMailBatch(
      async () => true,
      () => false,
      deliver,
    );
    await expect(batch(3)).resolves.toEqual({ state: 'finished', processed: 3 });
    const clock = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(1).mockReturnValue(60_000);
    await expect(
      createMailBatch(
        async () => true,
        () => false,
        deliver,
        clock,
      )(3),
    ).resolves.toEqual({ state: 'finished', processed: 1 });
    await expect(
      createMailBatch(
        async () => false,
        () => false,
        deliver,
      )(3),
    ).resolves.toEqual({ state: 'not_ready', processed: 0 });
    await expect(
      createMailBatch(
        async () => true,
        () => true,
        deliver,
      )(3),
    ).resolves.toEqual({ state: 'throttled', processed: 0 });
    expect(deliver).toHaveBeenCalledTimes(4);
  });
});
