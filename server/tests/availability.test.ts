import request from 'supertest';
import type { Pool, PoolConnection } from 'mysql2/promise';
import type { Transporter } from 'nodemailer';
import { describe, expect, it, vi } from 'vitest';
import { createAvailability, readinessStatus } from '../availability';
import { createApp } from '../app';
import { startWorker } from '../mail';
import { MemoryRepository, validPayload } from './support';

const policy = {
  database: 'costos_test',
  writesEnabled: true,
  workerEnabled: true,
  smtpConfigured: true,
};
const appConfig = {
  APP_ORIGIN: 'http://127.0.0.1:5173',
  NODE_ENV: 'test' as const,
  SESSION_SECRET: 'sessions'.repeat(5),
  ADMIN_API_TOKEN: 'test-only-token'.repeat(4),
};
const good = { mysql: 'available', schema: 'compatible', mysqlWrites: 'available' } as const;
function fakeConnection() {
  const query = vi.fn(async (options: { sql: string }) =>
    options.sql.includes('DATABASE()')
      ? [[{ db: policy.database, read_only: 0, super_read_only: 0 }], []]
      : [[], []],
  );
  const release = vi.fn();
  const destroy = vi.fn();
  return { db: { query, release, destroy } as unknown as PoolConnection, query, release, destroy };
}

describe('Disponibilidad del backend', () => {
  it('liveness y sesión conservan HTTP cuando MySQL está desconectado y readiness no revela el error', async () => {
    const pool = {
      getConnection: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('private host and password'), { code: 'ECONNREFUSED' }),
        ),
    };
    const ready = createAvailability(pool, policy);
    const api = request(createApp(new MemoryRepository(), appConfig, ready));
    const live = await api.get('/health/live').expect(200, { http: 'alive' });
    expect(live.headers['cache-control']).toBe('no-store');
    expect(live.headers['set-cookie']).toBeUndefined();
    await api.get('/api/session').expect(200, { ready: true });
    expect(pool.getConnection).not.toHaveBeenCalled();
    const response = await api.get('/health/ready').expect(503);
    expect(response.body).toEqual({
      http: 'alive',
      mysql: 'unavailable',
      mysqlWrites: 'unknown',
      schema: 'unchecked',
      writesEnabled: true,
      registrations: 'mysql_unavailable',
      mailWorker: 'blocked',
    });
    expect(response.text).not.toMatch(/private|password|ECONNREFUSED/i);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('limita la espera, agrupa sondeos y libera una adquisición que llega después del plazo', async () => {
    const { db, query, release } = fakeConnection();
    let acquire!: (db: PoolConnection) => void;
    const pool = {
      getConnection: vi
        .fn<Pool['getConnection']>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              acquire = resolve;
            }),
        )
        .mockResolvedValue(db),
    };
    const ready = createAvailability(pool, policy, { timeoutMs: 25, unhealthyMs: 0 });
    const responses = await Promise.all(Array.from({ length: 15 }, () => ready()));
    expect(responses.every((status) => status.mysql === 'timeout')).toBe(true);
    await ready();
    expect(pool.getConnection).toHaveBeenCalledTimes(1);
    acquire(db);
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    expect(query).not.toHaveBeenCalled();
    await vi.waitFor(async () => expect((await ready()).schema).toBe('missing'));
    expect(pool.getConnection).toHaveBeenCalledTimes(2);
  });

  it('distingue el timeout de metadatos y descarta la conexión ocupada', async () => {
    const { db, query, destroy, release } = fakeConnection();
    query.mockResolvedValueOnce([[{ db: policy.database, read_only: 0, super_read_only: 0 }], []]);
    query.mockRejectedValueOnce(
      Object.assign(new Error('SQL privado'), { code: 'PROTOCOL_SEQUENCE_TIMEOUT' }),
    );
    const ready = createAvailability({ getConnection: async () => db }, policy);
    await expect(ready()).resolves.toMatchObject({
      mysql: 'available',
      schema: 'timeout',
      registrations: 'schema_unavailable',
    });
    expect(destroy).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
  });

  it('informa esquema compatible con escrituras deshabilitadas y bloquea los dos endpoints de escritura', async () => {
    const repo = new MemoryRepository();
    const register = vi.spyOn(repo, 'register');
    const retry = vi.spyOn(repo, 'retry');
    const get = async () => readinessStatus(good, { ...policy, writesEnabled: false });
    const api = request(createApp(repo, appConfig, get));
    expect((await api.get('/health/ready').expect(503)).body).toMatchObject({
      schema: 'compatible',
      registrations: 'writes_disabled',
      writesEnabled: false,
      mailWorker: 'blocked',
    });
    await api
      .post('/api/requests')
      .set('Origin', appConfig.APP_ORIGIN)
      .send(validPayload())
      .expect(503);
    await api
      .post('/api/admin/requests/c1a3525a-a3b2-41a2-bf68-cecc18fa4db7/retry-email')
      .set('Authorization', `Bearer ${appConfig.ADMIN_API_TOKEN}`)
      .expect(503);
    expect(register).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
  });

  it('la configuración SMTP no bloquea la radicación y un servidor MySQL de solo lectura sí', async () => {
    const repo = new MemoryRepository();
    const api = request(
      createApp(repo, appConfig, async () =>
        readinessStatus(good, { ...policy, smtpConfigured: false }),
      ),
    );
    expect((await api.get('/health/ready').expect(200)).body).toMatchObject({
      registrations: 'ready',
      mailWorker: 'unconfigured',
    });
    expect(readinessStatus({ ...good, mysqlWrites: 'read_only' }, policy)).toMatchObject({
      registrations: 'mysql_read_only',
      mailWorker: 'blocked',
    });
    expect(readinessStatus(good, { ...policy, workerEnabled: false }).mailWorker).toBe('disabled');
  });

  it('el worker espera a que la base y el esquema estén disponibles antes de reservar', async () => {
    vi.useFakeTimers();
    let ready = false;
    const repo = new MemoryRepository();
    const claim = vi.spyOn(repo, 'claim');
    const transport = { close: vi.fn(), sendMail: vi.fn() };
    const stop = startWorker(
      repo,
      transport as unknown as Transporter,
      'sender@example.com',
      'receiver@example.com',
      async () => ready,
    );
    try {
      await vi.advanceTimersByTimeAsync(1);
      expect(claim).not.toHaveBeenCalled();
      ready = true;
      await vi.advanceTimersByTimeAsync(5000);
      expect(claim).toHaveBeenCalledOnce();
      expect(transport.sendMail).not.toHaveBeenCalled();
    } finally {
      await stop();
      vi.useRealTimers();
    }
  });
});
