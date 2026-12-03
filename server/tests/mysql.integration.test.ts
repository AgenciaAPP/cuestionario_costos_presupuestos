import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SMTPServer } from 'smtp-server';
import nodemailer from 'nodemailer';
import type { AddressInfo } from 'node:net';
import { MysqlRepository } from '../repository';
import { deliverOne } from '../mail';
import { validPayload, validValues } from './support';
import { applyCostosMigration } from '../schema-migration';
import { graphRecipient, graphSender, graphTransport, parseGraphMailConfig } from '../graph-mail';

// Explicit opt-in. Creates and removes ONLY a new isolated, randomly named test DB.
describe.skipIf(process.env.MYSQL_INTEGRATION !== 'true')('InnoDB real (MySQL 8+)', () => {
  const name = `costos_test_${randomBytes(8).toString('hex')}`;
  let admin: Pool;
  let pool: Pool;
  let repo: MysqlRepository;
  const connections = new Set<number>();
  let created = false;
  beforeAll(async () => {
    const host = process.env.MYSQL_TEST_HOST ?? '127.0.0.1';
    if (!['127.0.0.1', 'localhost', '::1'].includes(host))
      throw new Error(
        'Las pruebas con escrituras solo admiten MySQL local aislado; nunca el servidor institucional.',
      );
    admin = mysql.createPool({
      host: process.env.MYSQL_TEST_HOST ?? '127.0.0.1',
      port: Number(process.env.MYSQL_TEST_PORT ?? 3307),
      user: process.env.MYSQL_TEST_USER,
      password: process.env.MYSQL_TEST_PASSWORD,
      timezone: 'Z',
      connectionLimit: 1,
    });
    await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
    created = true;
    pool = mysql.createPool({
      host: process.env.MYSQL_TEST_HOST ?? '127.0.0.1',
      port: Number(process.env.MYSQL_TEST_PORT ?? 3307),
      user: process.env.MYSQL_TEST_USER,
      password: process.env.MYSQL_TEST_PASSWORD,
      database: name,
      connectionLimit: 5,
      timezone: 'Z',
      supportBigNumbers: true,
      bigNumberStrings: true,
    });
    pool.on('connection', (connection) => connections.add(connection.threadId));
    const [[session]] = await pool.query<RowDataPacket[]>(
      'SELECT @@transaction_isolation AS isolation',
    );
    expect(session.isolation).toBe('REPEATABLE-READ');
    const migration = await pool.getConnection();
    try {
      await applyCostosMigration(migration, name);
    } finally {
      migration.release();
    }
    repo = new MysqlRepository(pool, () => new Date('2026-11-06T18:00:00Z'));
  }, 30000);
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      if (created && /^costos_test_[a-f0-9]{16}$/.test(name))
        await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
      await admin.end();
    }
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM costos_intentos_correo');
    await pool.query('DELETE FROM costos_radicados');
    await pool.query('DELETE FROM costos_contadores_anuales');
  });
  const register = () => repo.register(validPayload(), validValues(), 'owner');

  it('conserva solicitudes e historial de Graph, reprograma 429 y detiene 5xx incierto', async () => {
    const config = parseGraphMailConfig({
      MAIL_TRANSPORT: 'graph',
      MAIL_FROM: graphSender,
      MAIL_TEST_TO: graphRecipient,
      AZURE_TENANT_ID: '40000000-0000-4000-a000-000000000001',
      AZURE_CLIENT_ID: '40000000-0000-4000-a000-000000000002',
      AZURE_CLIENT_SECRET: 'fixture-only',
    });
    for (const status of [429, 503]) {
      const row = await register();
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ access_token: 'test', token_type: 'Bearer', expires_in: 3600 }),
        )
        .mockResolvedValueOnce(new Response(null, { status, headers: { 'Retry-After': '120' } }));
      const transport = graphTransport(config, request);
      try {
        expect(await deliverOne(repo, transport, graphSender, graphRecipient)).toBe(true);
        expect(request).toHaveBeenCalledTimes(2);
        const [[stored]] = await pool.execute<RowDataPacket[]>(
          `SELECT reference, answers, email_status, attempts, last_error_code,
            TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(3),next_attempt_at) AS delaySeconds
           FROM costos_radicados WHERE id=?`,
          [row.id],
        );
        const code = status === 429 ? 'GRAPH_RATE_LIMITED' : 'GRAPH_SEND_UNCERTAIN';
        expect(stored).toMatchObject({
          reference: row.reference,
          answers: row.answers,
          attempts: 1,
          email_status: status === 429 ? 'pending' : 'failed',
          last_error_code: code,
        });
        if (status === 429) expect(Number(stored.delaySeconds)).toBeGreaterThanOrEqual(110);
        const [history] = await pool.execute<RowDataPacket[]>(
          'SELECT outcome, error_code FROM costos_intentos_correo WHERE request_id=?',
          [row.id],
        );
        expect(history).toEqual([{ outcome: 'failed', error_code: code }]);
        expect(await repo.claim()).toBeNull();
      } finally {
        transport.close();
      }
    }
    expect((await repo.last(2026)).ultimo_consecutivo).toBe(2);
  });
  const deadlocks = async () => {
    const [[row]] = await admin.query<RowDataPacket[]>(
      "SELECT COUNT AS total FROM information_schema.INNODB_METRICS WHERE NAME = 'lock_deadlocks' AND STATUS = 'enabled'",
    );
    return Number(row.total);
  };
  const expire = (id: string) =>
    pool.execute(
      'UPDATE costos_radicados SET lease_until = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND WHERE id = ?',
      [id],
    );

  it('conserva UTC en MySQL con la sesión en UTC+09 y cambia de año a medianoche de Bogotá', async () => {
    const zoned = mysql.createPool({
      host: process.env.MYSQL_TEST_HOST ?? '127.0.0.1',
      port: Number(process.env.MYSQL_TEST_PORT ?? 3307),
      user: process.env.MYSQL_TEST_USER,
      password: process.env.MYSQL_TEST_PASSWORD,
      database: name,
      connectionLimit: 1,
      timezone: 'Z',
    });
    try {
      await zoned.query("SET SESSION time_zone = '+09:00'");
      let now = new Date('2027-01-01T04:59:59.999Z');
      const clock = new MysqlRepository(zoned, () => now);
      const closing = await clock.register(validPayload(), validValues(), 'owner');
      expect(closing.reference).toBe('202601');
      expect((await clock.adminGet(closing.id))?.registeredAt.toISOString()).toBe(
        now.toISOString(),
      );
      now = new Date('2027-01-01T05:00:00.000Z');
      const opening = await clock.register(validPayload(), validValues(), 'owner');
      expect(opening.reference).toBe('202701');
      const [[stored]] = await zoned.execute<RowDataPacket[]>(
        "SELECT DATE_FORMAT(registered_at, '%Y-%m-%d %H:%i:%s.%f') AS timestamp_utc FROM costos_radicados WHERE id = ?",
        [opening.id],
      );
      expect(stored.timestamp_utc).toBe('2027-01-01 05:00:00.000000');
      const [counters] = await zoned.query<RowDataPacket[]>(
        'SELECT ABS(TIMESTAMPDIFF(SECOND, updated_at, UTC_TIMESTAMP(3))) AS diff FROM costos_contadores_anuales',
      );
      expect(counters).toHaveLength(2);
      for (const counter of counters) expect(Number(counter.diff)).toBeLessThan(10);
    } finally {
      await zoned.end();
    }
  });

  it('dos instancias recuperan una reserva Graph vencida sin reenviar ni duplicar radicados', async () => {
    const registered = await register();
    const first = new MysqlRepository(pool, undefined, 'review');
    const restarted = new MysqlRepository(pool, undefined, 'review');
    const abandoned = (await first.claim())!;
    expect(abandoned.id).toBe(registered.id);
    await expire(abandoned.id);
    expect(await Promise.all([first.claim(), restarted.claim()])).toEqual([null, null]);
    await first.finish(abandoned);
    const stored = await restarted.adminGet(registered.id);
    expect(stored).toMatchObject({
      reference: registered.reference,
      emailStatus: 'failed',
      attempts: 1,
    });
    const [history] = await pool.execute<RowDataPacket[]>(
      'SELECT outcome, error_code FROM costos_intentos_correo WHERE request_id = ?',
      [registered.id],
    );
    expect(history).toEqual([{ outcome: 'expired', error_code: 'GRAPH_SEND_UNCERTAIN' }]);
    expect(await restarted.retry(registered.id)).toBe(true);
    const jobs = await Promise.all([first.claim(), restarted.claim()]);
    expect(jobs.filter(Boolean)).toHaveLength(1);
    const recovered = jobs.find((job) => job)!;
    expect(recovered.id).toBe(registered.id);
    expect(recovered.leaseToken).not.toBe(abandoned.leaseToken);
    expect((await restarted.last(2026)).ultimo_consecutivo).toBe(1);
  });

  it('radica 40 solicitudes en paralelo y 20 reintentos producen un solo radicado adicional', async () => {
    const responses = await Promise.all(
      Array.from({ length: 40 }, () => repo.register(validPayload(), validValues(), 'owner')),
    );
    expect(responses.map((r) => r.reference).sort()).toEqual(
      Array.from({ length: 40 }, (_, i) => `2026${String(i + 1).padStart(2, '0')}`),
    );
    expect((await repo.last(2026)).ultimo_consecutivo).toBe(40);
    const p = validPayload();
    const duplicates = await Promise.all(
      Array.from({ length: 20 }, () => repo.register(p, validValues(), 'owner')),
    );
    expect(new Set(duplicates.map((r) => r.id)).size).toBe(1);
    expect(duplicates[0].reference).toBe('202641');
    const changed = { ...p, applicant: { ...p.applicant, name: 'Cambio ficticio' } };
    await expect(repo.register(changed, validValues(), 'owner')).rejects.toMatchObject({
      status: 409,
      existingReceipt: { reference: '202641' },
    });
    await expect(repo.register(p, validValues(), 'different-owner')).rejects.toMatchObject({
      status: 409,
      existingReceipt: undefined,
    });
    await expect(repo.register(p, validValues(), 'owner')).resolves.toMatchObject({
      reference: '202641',
    });
    expect((await repo.last(2026)).ultimo_consecutivo).toBe(41);
    const nextYear = new MysqlRepository(pool, () => new Date('2027-01-01T05:00:00Z'));
    expect((await nextYear.register(validPayload(), validValues(), 'owner')).reference).toBe(
      '202701',
    );
    // A DB failure after taking the annual lock must roll back the sequence too.
    const broken = validPayload();
    broken.applicant.name = 'x'.repeat(201);
    await expect(repo.register(broken, validValues(), 'owner')).rejects.toThrow();
    expect((await repo.last(2026)).ultimo_consecutivo).toBe(41);
  }, 60000);

  it('reserva 100 correos con cinco workers y mezcla pendientes con reservas vencidas sin interbloqueos', async () => {
    const submitted = await Promise.all(Array.from({ length: 100 }, register));
    const prior = await deadlocks();
    const abandoned = [];
    for (let i = 0; i < 10; i++) abandoned.push((await repo.claim())!);
    // Make ten prior reservations eligible while the other ninety are still pending.
    for (const job of abandoned) await expire(job.id);
    const workers = Array.from({ length: 5 }, () => new MysqlRepository(pool));
    const reserved = new Map<string, string>();
    for (let wave = 0; wave < 100 && reserved.size < submitted.length; wave++) {
      const jobs = await Promise.all(workers.map((worker) => worker.claim()));
      for (const job of jobs) {
        if (!job) continue; // SKIP LOCKED can report no candidate during an overlapping scan.
        expect(reserved.has(job.id)).toBe(false);
        reserved.set(job.id, job.leaseToken!);
      }
    }
    expect([...reserved.keys()].sort()).toEqual(submitted.map((r) => r.id).sort());
    expect(new Set(reserved.values()).size).toBe(100);
    for (const previous of abandoned)
      expect(reserved.get(previous.id)).not.toBe(previous.leaseToken);
    expect(await repo.claim()).toBeNull();
    const [[counts]] = await pool.query<RowDataPacket[]>(`SELECT
      SUM(outcome = 'sending') AS active, SUM(outcome = 'expired') AS expired,
      COUNT(DISTINCT IF(outcome = 'sending', request_id, NULL)) AS unique_active
      FROM costos_intentos_correo`);
    expect(Number(counts.active)).toBe(100);
    expect(Number(counts.expired)).toBe(10);
    expect(Number(counts.unique_active)).toBe(100);
    expect(await deadlocks()).toBe(prior);
    expect(connections.size).toBe(5);
    const [[session]] = await pool.query<RowDataPacket[]>(
      'SELECT @@transaction_isolation AS isolation',
    );
    expect(session.isolation).toBe('REPEATABLE-READ');
  }, 60000);

  it('caduca cinco reservas, conserva el radicado y permite reactivar el correo para otro intento', async () => {
    const registered = await register();
    for (let n = 1; n <= 5; n++) {
      const job = (await repo.claim())!;
      expect(job.attempts).toBe(n);
      expect(job.id).toBe(registered.id);
      expect(await repo.claim()).toBeNull();
      await expire(job.id);
    }
    expect(await repo.claim()).toBeNull();
    expect((await repo.adminGet(registered.id))?.emailStatus).toBe('failed');
    expect(await repo.retry(registered.id)).toBe(true);
    const job = (await repo.claim())!;
    expect(job.attempts).toBe(1);
    expect(job.reference).toBe(registered.reference);
    await repo.finish(job, 'EAUTH');
    expect((await repo.adminGet(job.id))?.emailStatus).toBe('pending');
    expect(await repo.claim()).toBeNull();
  });

  it('SMTP local recibe el Excel, y una confirmación perdida reutiliza el Message-ID sin otro radicado', async () => {
    const registered = await register();
    const messages: string[] = [];
    const smtp = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData(stream, _session, done) {
        let message = '';
        stream.on('data', (chunk) => {
          message += chunk.toString();
        });
        stream.on('end', () => {
          messages.push(message);
          done();
        });
      },
    });
    await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
    const port = (smtp.server.address() as AddressInfo).port;
    const transport = nodemailer.createTransport({
      host: '127.0.0.1',
      port,
      secure: false,
      ignoreTLS: true,
    });
    const finish = vi
      .spyOn(repo, 'finish')
      .mockRejectedValueOnce(new Error('confirmación perdida'));
    try {
      await expect(
        deliverOne(repo, transport, 'sender@example.com', 'receiver@example.com'),
      ).rejects.toThrow('confirmación perdida');
      const previous = finish.mock.calls[0][0];
      expect((await repo.adminGet(registered.id))?.emailStatus).toBe('sending');
      expect(await repo.claim()).toBeNull();
      await expire(registered.id);
      const replacement = (await repo.claim())!;
      expect(replacement.leaseToken).not.toBe(previous.leaseToken);
      await repo.finish(previous);
      expect((await repo.adminGet(registered.id))?.leaseToken).toBe(replacement.leaseToken);
      await expire(registered.id);
      await expect(
        deliverOne(repo, transport, 'sender@example.com', 'receiver@example.com'),
      ).resolves.toBe(true);
      const updated = await repo.adminGet(registered.id);
      expect(updated?.reference).toBe(registered.reference);
      expect(updated?.emailStatus).toBe('sent');
      expect(messages).toHaveLength(2);
      expect(messages[0]).toContain('Encuesta_Costos_2026_01.xlsx');
      expect(messages[0].match(/^Message-ID: (.+)$/im)?.[1]).toBe(
        messages[1].match(/^Message-ID: (.+)$/im)?.[1],
      );
      expect(messages[0]).toContain(`costos-${registered.id}@example.com`);
      expect((await repo.last(2026)).ultimo_consecutivo).toBe(1);
    } finally {
      finish.mockRestore();
      transport.close();
      await new Promise<void>((resolve) => smtp.close(resolve));
    }
  });
});
