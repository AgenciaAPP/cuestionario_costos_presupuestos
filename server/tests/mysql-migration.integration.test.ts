import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import mysql, { type Pool } from 'mysql2/promise';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { createAvailability } from '../availability';
import { MysqlRepository } from '../repository';
import { connectionRows, inspectCostosSchema, tableNames } from '../schema';
import { applyCostosMigration } from '../schema-migration';
import { validPayload, validValues } from './support';

describe.skipIf(process.env.MYSQL_INTEGRATION !== 'true')(
  'Migración 002 y disponibilidad con MySQL aislado',
  () => {
    const host = process.env.MYSQL_TEST_HOST ?? '127.0.0.1';
    const port = Number(process.env.MYSQL_TEST_PORT ?? 3307);
    const opts = {
      host,
      port,
      user: process.env.MYSQL_TEST_USER,
      password: process.env.MYSQL_TEST_PASSWORD,
      timezone: 'Z',
      supportBigNumbers: true,
      bigNumberStrings: true,
      connectionLimit: 5,
      connectTimeout: 1200,
    };
    let admin: Pool;
    let pool: Pool;
    let name: string;
    let created: boolean;
    const policy = () => ({
      database: name,
      writesEnabled: true,
      workerEnabled: true,
      smtpConfigured: true,
    });
    const appConfig = {
      APP_ORIGIN: 'http://127.0.0.1:5173',
      NODE_ENV: 'test' as const,
      SESSION_SECRET: 'test-only-session'.repeat(3),
      ADMIN_API_TOKEN: 'test-only-admin'.repeat(3),
    };
    const inspect = () => inspectCostosSchema(connectionRows(pool), name);
    const migrate = async (target = name) => {
      const db = await pool.getConnection();
      try {
        return await applyCostosMigration(db, target);
      } finally {
        db.release();
      }
    };
    const readiness = (otherPool = pool, writesEnabled = true) =>
      createAvailability(
        otherPool,
        { ...policy(), writesEnabled },
        { timeoutMs: 300, healthyMs: 0, unhealthyMs: 0 },
      );

    beforeAll(() => {
      if (!['127.0.0.1', 'localhost', '::1'].includes(host))
        throw new Error('Las escrituras de prueba requieren MySQL aislado por loopback.');
      admin = mysql.createPool({ ...opts, connectionLimit: 1 });
    });
    beforeEach(async () => {
      name = `costos_test_${randomBytes(8).toString('hex')}`;
      created = false;
      await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
      created = true;
      pool = mysql.createPool({ ...opts, database: name });
    });
    afterEach(async () => {
      await pool?.end();
      if (created && /^costos_test_[a-f0-9]{16}$/.test(name))
        await admin.query(`DROP DATABASE \`${name}\``);
    });
    afterAll(async () => {
      await admin?.end();
    });

    it('detecta una base vacía, instala las tres tablas y comprueba todo el contrato', async () => {
      const ready = readiness();
      const api = request(createApp(new MysqlRepository(pool), appConfig, ready));
      expect((await api.get('/health/ready').expect(503)).body).toMatchObject({
        mysql: 'available',
        schema: 'missing',
        registrations: 'schema_unavailable',
        mailWorker: 'blocked',
      });
      await expect(migrate()).resolves.toEqual({ created: tableNames, preserved: [] });
      await expect(inspect()).resolves.toEqual({ state: 'compatible', missing: [], problems: [] });
      expect((await api.get('/health/ready').expect(200)).body).toMatchObject({
        schema: 'compatible',
        registrations: 'ready',
        mailWorker: 'enabled',
      });
      await expect(readiness(pool, false)()).resolves.toMatchObject({
        schema: 'compatible',
        registrations: 'writes_disabled',
        mailWorker: 'blocked',
      });
      const disabled = request(
        createApp(new MysqlRepository(pool), appConfig, readiness(pool, false)),
      );
      await disabled
        .post('/api/requests')
        .set('Origin', appConfig.APP_ORIGIN)
        .send(validPayload())
        .expect(503);
      const [requests] = await pool.query('SELECT id FROM costos_radicados');
      expect(requests).toEqual([]);
    });

    it('repite la migración sin alterar el contador, solicitud y reserva almacenados', async () => {
      await migrate();
      const repo = new MysqlRepository(pool);
      const payload = validPayload();
      const saved = await repo.register(payload, validValues(), 'test-owner');
      expect((await repo.claim())?.id).toBe(saved.id);
      const allRows = () =>
        Promise.all(
          tableNames.map(async (table) => (await pool.query(`SELECT * FROM \`${table}\``))[0]),
        );
      const before = await allRows();
      await expect(migrate()).resolves.toEqual({ created: [], preserved: tableNames });
      expect(await allRows()).toEqual(before);
      expect((await repo.register(payload, validValues(), 'test-owner')).id).toBe(saved.id);
    });

    it('reanuda una instalación parcial después de dos CREATE confirmados y conserva las solicitudes', async () => {
      const sql = await readFile(
        new URL('../migrations/pending/002_costos_institutional.sql', import.meta.url),
        'utf8',
      );
      const [counterSql, requestsSql] = sql.replace(/^--.*$/gm, '').split(';');
      await pool.query(counterSql);
      await pool.query(requestsSql);
      const repo = new MysqlRepository(pool);
      const saved = await repo.register(validPayload(), validValues(), 'test-owner');
      await expect(readiness()()).resolves.toMatchObject({
        schema: 'partial',
        registrations: 'schema_unavailable',
      });
      await expect(migrate()).resolves.toEqual({
        created: ['costos_intentos_correo'],
        preserved: tableNames.slice(0, 2),
      });
      expect(await repo.adminGet(saved.id)).toMatchObject({
        id: saved.id,
        reference: saved.reference,
      });
      expect((await repo.claim())?.id).toBe(saved.id);
      expect((await inspect()).state).toBe('compatible');
    });

    it('rechaza un esquema seleccionado distinto y una tabla homónima incompatible sin crear otras', async () => {
      await expect(migrate('costos_test_wrong_target')).rejects.toThrow(
        'MIGRATION_TARGET_MISMATCH',
      );
      await pool.query(
        'CREATE TABLE costos_contadores_anuales (year SMALLINT UNSIGNED PRIMARY KEY) ENGINE=InnoDB',
      );
      await pool.query('INSERT INTO costos_contadores_anuales (year) VALUES (2026)');
      expect((await inspect()).state).toBe('incompatible');
      await expect(migrate()).rejects.toThrow('SCHEMA_INCOMPATIBLE');
      expect((await inspect()).missing).toEqual(tableNames.slice(1));
      const [rows] = await pool.query('SELECT year FROM costos_contadores_anuales');
      expect(rows).toEqual([{ year: 2026 }]);
    });

    it('detecta un índice operativo ausente, una restricción de unicidad debilitada y una clave foránea ausente', async () => {
      await migrate();
      await pool.query(
        'ALTER TABLE costos_radicados DROP INDEX ix_outbox_lease, DROP INDEX uq_idempotency, ADD KEY uq_idempotency (idempotency_key), DROP FOREIGN KEY fk_costos_sequence_year',
      );
      const result = await inspect();
      expect(result.problems).toEqual(
        expect.arrayContaining([
          'costos_radicados.index.ix_outbox_lease',
          'costos_radicados.index.uq_idempotency',
          'costos_radicados.constraints',
        ]),
      );
      await expect(readiness()()).resolves.toMatchObject({
        mysql: 'available',
        schema: 'incompatible',
      });
      await expect(migrate()).rejects.toThrow('SCHEMA_INCOMPATIBLE');
    });

    it('serializa dos ejecutores concurrentes de migración sobre la misma base', async () => {
      const results = await Promise.all([migrate(), migrate()]);
      expect(results.map((result) => result.created.length).sort()).toEqual([0, 3]);
      expect((await inspect()).state).toBe('compatible');
    });

    it('permite comprobar metadatos con la cuenta local de permisos mínimos de operación', async () => {
      await migrate();
      const user = `costos_lab_${randomBytes(6).toString('hex')}`;
      const password = randomBytes(24).toString('hex');
      await admin.query("CREATE USER ?@'127.0.0.1' IDENTIFIED BY ?", [user, password]);
      const runtime = mysql.createPool({ ...opts, database: name, user, password });
      try {
        for (const table of tableNames)
          await admin.query(
            `GRANT SELECT, INSERT, UPDATE ON \`${name}\`.\`${table}\` TO ?@'127.0.0.1'`,
            [user],
          );
        await expect(readiness(runtime)()).resolves.toMatchObject({
          schema: 'compatible',
          registrations: 'ready',
        });
      } finally {
        await runtime.end();
        await admin.query("DROP USER ?@'127.0.0.1'", [user]);
      }
    });

    it('pasa HTTP 200 → 503 por desconexión y timeout → 200 al recuperar MySQL, usando el mismo pool', async () => {
      await migrate();
      let mode: 'forward' | 'reject' | 'stall' = 'forward';
      const sockets = new Set<Socket>();
      const track = (socket: Socket) => {
        sockets.add(socket);
        socket.on('error', () => socket.destroy());
        socket.on('close', () => sockets.delete(socket));
      };
      const proxy = createServer((client) => {
        track(client);
        if (mode === 'reject') return client.destroy();
        if (mode === 'stall') return;
        const upstream = connect({ host, port });
        track(upstream);
        client.on('close', () => upstream.destroy());
        upstream.on('close', () => client.destroy());
        client.pipe(upstream).pipe(client);
      });
      await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
      const proxied = mysql.createPool({
        ...opts,
        host: '127.0.0.1',
        port: (proxy.address() as AddressInfo).port,
        database: name,
      });
      const api = request(createApp(new MysqlRepository(proxied), appConfig, readiness(proxied)));
      const closeSockets = () => {
        for (const socket of sockets) socket.destroy();
      };
      try {
        await api.get('/health/ready').expect(200);
        mode = 'reject';
        closeSockets();
        expect((await api.get('/health/ready').expect(503)).body.mysql).toBe('unavailable');
        await api.get('/health/live').expect(200);
        mode = 'stall';
        expect((await api.get('/health/ready').expect(503)).body.mysql).toBe('timeout');
        mode = 'forward';
        closeSockets();
        await vi.waitFor(
          async () => {
            await api.get('/health/ready').expect(200);
          },
          { timeout: 3000, interval: 30 },
        );
      } finally {
        closeSockets();
        await proxied.end();
        await new Promise<void>((resolve) => proxy.close(() => resolve()));
      }
    }, 10000);
  },
);
