import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import nodemailer from 'nodemailer';
import { SMTPServer } from 'smtp-server';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app';
import { readinessStatus } from '../availability';
import { bogotaYear, parsePayload, reference, validatePayload } from '../domain';
import { generateExcel } from '../excel';
import { buildMail, deliverOne, safeError } from '../mail';
import { MemoryRepository, validPayload, validValues } from './support';
import { buildPayload, getFields, validateStep } from '../../src/domain/flow';
import { randomUUID } from 'node:crypto';

const config = {
  APP_ORIGIN: 'http://127.0.0.1:5173',
  NODE_ENV: 'test' as const,
  SESSION_SECRET: 's'.repeat(64),
  ADMIN_API_TOKEN: 'a'.repeat(64),
};
const setup = (includeIdentification = false) => {
  const repo = new MemoryRepository();
  const app = createApp(
    repo,
    { ...config, EXCEL_INCLUDE_IDENTIFICATION: includeIdentification },
    async () =>
      readinessStatus(
        { mysql: 'available', schema: 'compatible', mysqlWrites: 'available' },
        { database: 'test', writesEnabled: true, workerEnabled: false, smtpConfigured: false },
      ),
  );
  return { repo, app, agent: request.agent(app) };
};
describe('Validación, radicados y seguridad API', () => {
  it('captura identidad manual, conserva ceros y exige los tres campos', () => {
    const v = validValues();
    expect(validateStep('identity', v)).toEqual({});
    for (const name of ['document', 'userName', 'email'] as const)
      expect(validateStep('identity', { ...v, [name]: '' })[name]).toBeTruthy();
    expect(buildPayload(v, randomUUID()).applicant.document).toBe('001234567');
    expect(getFields('identity', v)).toHaveLength(3);
  });
  it.each(['document', 'name', 'email'] as const)('rechaza identidad inválida: %s', (field) => {
    const p = validPayload();
    p.applicant[field] = field === 'email' ? 'no-correo' : '';
    expect(() => parsePayload(p)).toThrow();
  });
  it('revalida reglas condicionales y rechaza cantidades sin enlace', () => {
    const p = validPayload();
    p.documentation.quantitiesUrl = '';
    expect(() => validatePayload(parsePayload(p))).toThrow('quantitiesUrl');
    p.applicant.document = '1234e5';
    expect(() => parsePayload(p)).toThrow();
  });
  it('Bogotá, primer radicado, incremento, año nuevo y más de 99', async () => {
    expect(bogotaYear(new Date('2027-01-01T04:59:59Z'))).toBe(2026);
    expect(bogotaYear(new Date('2027-01-01T05:00:00Z'))).toBe(2027);
    const r = new MemoryRepository();
    expect((await r.register(validPayload(), validValues(), 'owner')).reference).toBe('202601');
    expect((await r.register(validPayload(), validValues(), 'owner')).reference).toBe('202602');
    r.now = new Date('2027-01-01T05:00:00Z');
    expect((await r.register(validPayload(), validValues(), 'owner')).reference).toBe('202701');
    expect(reference(2026, 100)).toBe('2026100');
  });
  it('HTTP concurrente: 20 envíos únicos y reintentos idénticos', async () => {
    const { agent, app, repo } = setup();
    await agent.get('/api/session');
    const payload = validPayload();
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        agent.post('/api/requests').set('Origin', config.APP_ORIGIN).send(payload),
      ),
    );
    expect(responses.every((r) => r.status === 201)).toBe(true);
    expect(new Set(responses.map((r) => r.body.reference)).size).toBe(1);
    await Promise.all(
      Array.from({ length: 20 }, () => repo.register(validPayload(), validValues(), 'owner')),
    );
    expect(new Set([...repo.records.values()].map((r) => r.reference)).size).toBe(21);
    const changed = { ...payload, applicant: { ...payload.applicant, name: 'Otro nombre' } };
    const conflict = await agent
      .post('/api/requests')
      .set('Origin', config.APP_ORIGIN)
      .send(changed)
      .expect(409);
    expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(conflict.body.receipt.reference).toBe('202601');
    const other = await request(app)
      .post('/api/requests')
      .set('Origin', config.APP_ORIGIN)
      .send(payload)
      .expect(409);
    expect(other.body.receipt).toBeUndefined();
    const recovered = await agent
      .post('/api/requests')
      .set('Origin', config.APP_ORIGIN)
      .send(payload)
      .expect(201);
    expect(recovered.body.reference).toBe('202601');
    expect(repo.records.size).toBe(21);
  });
  it('DB caída no confirma radicado; CORS, autenticación y aislamiento de sesión', async () => {
    const { app, agent, repo } = setup();
    await agent.get('/api/session');
    expect((await agent.get('/api/admin/radicados')).status).toBe(401);
    expect(
      (
        await agent
          .get('/api/admin/radicados')
          .set('Authorization', `Bearer ${config.ADMIN_API_TOKEN}`)
      ).body.ultimo_consecutivo,
    ).toBe(0);
    expect(
      (await agent.post('/api/requests').set('Origin', 'https://evil.example').send(validPayload()))
        .status,
    ).toBe(403);
    expect((await agent.post('/api/requests').send(validPayload())).status).toBe(403);
    await agent.post('/api/requests').set('Origin', config.APP_ORIGIN).send(validPayload());
    expect((await agent.get('/api/projects')).body).toHaveLength(1);
    expect((await request(app).get('/api/projects')).body).toHaveLength(0);
    expect((await request(app).get('/api/requests/2026%2001')).status).toBe(404);
    const another = validPayload();
    another.request = {
      kind: 'modification',
      projectId: [...repo.records.keys()][0],
      reason: 'Otro',
      changes: 'palabra '.repeat(60),
      contractChanged: false,
      fundingChanged: false,
    };
    expect(
      (await request(app).post('/api/requests').set('Origin', config.APP_ORIGIN).send(another))
        .status,
    ).toBe(403);
    repo.fail = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await agent
      .post('/api/requests')
      .set('Origin', config.APP_ORIGIN)
      .send(validPayload());
    expect(response.status).toBe(503);
    expect(response.body.reference).toBeUndefined();
    expect(JSON.stringify(log.mock.calls)).not.toContain('Persona de prueba');
    log.mockRestore();
  });
  it('limita envíos abusivos y no registra solicitudes inválidas', async () => {
    const { agent, repo } = setup();
    let status = 0;
    for (let i = 0; i < 21; i++)
      status = (await agent.post('/api/requests').set('Origin', config.APP_ORIGIN).send({})).status;
    expect(status).toBe(429);
    expect(repo.records.size).toBe(0);
  });
});
describe('Excel y correo', () => {
  it('descarga la identificación optativa desde la solicitud registrada y conserva Respuestas', async () => {
    const { repo, app } = setup(true);
    repo.now = new Date('2027-01-01T04:59:59Z');
    const saved = await repo.register(validPayload(), validValues(), 'owner');
    const original = await generateExcel(saved);
    const download = await request(app)
      .get(`/api/admin/requests/${saved.id}/excel`)
      .set('Authorization', `Bearer ${config.ADMIN_API_TOKEN}`)
      .buffer(true)
      .parse((response, complete) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => complete(null, Buffer.concat(chunks)));
        response.on('error', complete);
      })
      .expect(200);
    const before = new ExcelJS.Workbook();
    await before.xlsx.load(new Uint8Array(original.content).buffer);
    const after = new ExcelJS.Workbook();
    await after.xlsx.load(new Uint8Array(download.body).buffer);
    expect(before.worksheets.map((sheet) => sheet.name)).toEqual(['Respuestas']);
    expect(after.worksheets.map((sheet) => sheet.name)).toEqual(['Respuestas', 'Identificación']);
    expect(after.getWorksheet('Respuestas')!.model).toEqual(
      before.getWorksheet('Respuestas')!.model,
    );
    const answers = after.getWorksheet('Respuestas')!;
    const area = saved.questions.findIndex((field) => field.name === 'areaMode');
    expect(answers.getRow(2).getCell(area + 1).value).toBe('');
    const identification = after.getWorksheet('Identificación')!;
    expect(identification.getColumn(2).values).toEqual([
      undefined,
      'Valor',
      '202601',
      new Date('2026-12-31T23:59:59Z'),
      saved.payload.applicant.name,
      '001234567',
      saved.payload.applicant.email,
    ]);
    expect(identification.getCell('B3').numFmt).toBe('dd/mm/yyyy hh:mm:ss');
    expect(identification.getCell('B5').type).toBe(ExcelJS.ValueType.String);
    expect(identification.getCell('B5').numFmt).toBe('@');
  });
  it('xlsx real, columnas en orden, múltiples, Drive, vacíos y textos largos sin fórmulas', async () => {
    const v = validValues();
    v.materials = '=HYPERLINK("https://evil.example")';
    v.requirements = 'á'.repeat(31000);
    const r = await new MemoryRepository().register(buildPayload(v, randomUUID()), v, 'owner');
    const file = await generateExcel(r);
    expect(file.filename).toBe('Encuesta_Costos_2026_01.xlsx');
    expect(file.content.subarray(0, 2).toString()).toBe('PK');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(file.content as unknown as Parameters<typeof book.xlsx.load>[0]);
    const sheet = book.getWorksheet('Respuestas')!;
    expect(sheet.rowCount).toBe(2);
    expect(sheet.getRow(1).values).toEqual([undefined, ...r.questions.map((q) => q.label)]);
    for (const [name, value] of [
      ['materials', v.materials],
      ['requirements', v.requirements],
      ['types', v.types.join('\n')],
      ['plansUrl', v.plansUrl],
    ] as const) {
      const cell = sheet.getRow(2).getCell(r.questions.findIndex((q) => q.name === name) + 1);
      expect(cell.value).toBe(value);
      expect(cell.type).toBe(ExcelJS.ValueType.String);
    }
    expect(sheet.getRow(1).font?.bold ?? sheet.getCell('A1').font.bold).toBe(true);
    expect(JSON.stringify(sheet.getRow(1).values)).not.toContain('Correo electrónico');
  });
  it('SMTP caído conserva radicado, limita reintentos y permite reactivación administrativa', async () => {
    const repo = new MemoryRepository();
    const r = await repo.register(validPayload(), validValues(), 'owner');
    const transport = {
      sendMail: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('password=secret'), { code: 'EAUTH' })),
    };
    for (let i = 0; i < 5; i++)
      await deliverOne(repo, transport, 'sender@example.com', 'receiver@example.com');
    expect(r.reference).toBe('202601');
    expect(r.emailStatus).toBe('failed');
    expect(repo.records.size).toBe(1);
    expect(safeError(new Error('password=secret'))).toBe('DELIVERY_ERROR');
    expect(await repo.retry(r.id)).toBe(true);
    transport.sendMail.mockResolvedValue({ accepted: ['receiver@example.com'], rejected: [] });
    await deliverOne(repo, transport, 'sender@example.com', 'receiver@example.com');
    expect(r.emailStatus).toBe('sent');
    expect(await repo.retry(r.id)).toBe(false);
    const mail = transport.sendMail.mock.calls.at(-1)![0];
    expect(mail.subject).toContain('202601');
    expect(mail.text).toContain('001234567');
    expect(mail.attachments[0].filename).toBe('Encuesta_Costos_2026_01.xlsx');
  });
  it('escapa HTML y envía MIME multipart con Excel a un servidor SMTP local', async () => {
    let raw = '';
    const smtp = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData(stream, _session, callback) {
        stream.on('data', (chunk) => {
          raw += chunk.toString();
        });
        stream.on('end', () => callback());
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
    try {
      const repo = new MemoryRepository();
      const p = validPayload();
      p.applicant.name = '<script>prueba</script>';
      const r = await repo.register(p, validValues(), 'owner');
      expect((await buildMail(r, 'sender@example.com', 'receiver@example.com')).html).toContain(
        '&lt;script&gt;',
      );
      await deliverOne(repo, transport, 'sender@example.com', 'receiver@example.com');
      expect(r.emailStatus).toBe('sent');
      expect(raw).toContain('multipart/mixed');
      expect(raw).toContain('text/plain');
      expect(raw).toContain('text/html');
      expect(raw).toContain('Encuesta_Costos_2026_01.xlsx');
    } finally {
      transport.close();
      await new Promise<void>((resolve) => smtp.close(resolve));
    }
  });
});
