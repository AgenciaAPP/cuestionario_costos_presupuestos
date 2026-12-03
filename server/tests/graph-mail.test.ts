import { describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { graphRecipient, graphSender, graphTransport, parseGraphMailConfig } from '../graph-mail';
import { buildMail, deliverOne } from '../mail';
import { MemoryRepository, validPayload, validValues } from './support';

const env = {
  MAIL_TRANSPORT: 'graph',
  MAIL_FROM: graphSender,
  MAIL_TEST_TO: graphRecipient,
  AZURE_TENANT_ID: '40000000-0000-4000-a000-000000000001',
  AZURE_CLIENT_ID: '40000000-0000-4000-a000-000000000002',
  AZURE_CLIENT_SECRET: 'fixture-only',
};
const config = parseGraphMailConfig(env);
const accessToken = (token = 'token-of-fixture', expires = 3600) =>
  Response.json({ access_token: token, token_type: 'Bearer', expires_in: expires });

async function submission(includeIdentification = false) {
  const repo = new MemoryRepository();
  const row = await repo.register(validPayload(), validValues(), 'example-owner');
  return {
    repo,
    row,
    mail: await buildMail(row, graphSender, graphRecipient, includeIdentification),
  };
}

describe('Microsoft Graph', () => {
  it('fija exclusivamente el remitente y destinatario sin incluir secretos en el error', () => {
    for (const override of [
      { MAIL_FROM: 'other@example.com' },
      { MAIL_TEST_TO: 'other@example.com' },
      { GRAPH_SENDER_ID: 'other@example.com' },
      { AZURE_CLIENT_ID: 'invalid' },
      { AZURE_CLIENT_SECRET: '' },
    ])
      expect(() => parseGraphMailConfig({ ...env, ...override })).toThrow('GRAPH_CONFIG_INVALID');
  });

  it('autentica por client_credentials y envía MIME con texto, HTML y Excel, con aceptación 202', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(accessToken())
      .mockResolvedValueOnce(new Response(null, { status: 202 }));
    const transport = graphTransport(config, fetch);
    const { mail, row } = await submission(true);
    await transport.authenticate();
    await expect(transport.sendMail(mail)).resolves.toEqual({ accepted: [graphRecipient] });
    const [tokenUrl, tokenReq] = fetch.mock.calls[0];
    expect(tokenUrl).toBe(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`);
    expect(Object.fromEntries(tokenReq!.body as URLSearchParams)).toEqual({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'client_credentials',
      scope: 'https://graph.microsoft.com/.default',
    });
    const [sendUrl, sendReq] = fetch.mock.calls[1];
    expect(sendUrl).toBe(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(graphSender)}/sendMail`,
    );
    expect(sendReq).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { authorization: 'Bearer token-of-fixture', 'content-type': 'text/plain' },
    });
    const mime = Buffer.from(sendReq!.body as string, 'base64').toString();
    expect(mime).toContain(`From: ${graphSender}`);
    expect(mime).toContain(`To: ${graphRecipient}`);
    expect(mime).toContain(`Message-ID: <costos-${row.id}@app.gov.co>`);
    expect(mime).toContain('Content-Type: text/plain');
    expect(mime).toContain('Content-Type: text/html');
    const file =
      /Content-Disposition: attachment;\s*filename=Encuesta_Costos_2026_01\.xlsx\r\n\r\n([\s\S]+?)\r\n--/.exec(
        mime,
      );
    expect(file).not.toBeNull();
    const excel = new ExcelJS.Workbook();
    const attachment = Buffer.from(file![1], 'base64');
    await excel.xlsx.load(new Uint8Array(attachment).buffer);
    expect(excel.getWorksheet('Respuestas')!.getRow(2).values).toContain(row.answers.projectName);
    expect(excel.getWorksheet('Respuestas')!.getRow(2).values).toContain(row.answers.plansUrl);
    expect(excel.getWorksheet('Identificación')!.getCell('B5').value).toBe('001234567');
    transport.close();
  });

  it('comparte un token en concurrencia y renueva antes de vencer', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(accessToken('old-token', 100))
      .mockResolvedValueOnce(accessToken('new-token', 100));
    let time = 0;
    const transport = graphTransport(config, fetch, () => time);
    await Promise.all([
      transport.authenticate(),
      transport.authenticate(),
      transport.authenticate(),
    ]);
    time = 89_000;
    await transport.authenticate();
    expect(fetch).toHaveBeenCalledTimes(1);
    time = 90_000;
    await transport.authenticate();
    expect(fetch).toHaveBeenCalledTimes(2);
    transport.close();
  });

  it('rechaza credenciales inválidas sin enviar o exponer el cuerpo de Entra', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ error_description: 'confidential detail' }, { status: 401 }),
      );
    const transport = graphTransport(config, fetch);
    const { mail } = await submission();
    await expect(transport.sendMail(mail)).rejects.toMatchObject({
      message: 'GRAPH_AUTH_REJECTED',
      status: 401,
      requiresReview: true,
    });
    expect(fetch).toHaveBeenCalledOnce();
    transport.close();
  });

  it('recupera un 401 descartando el token, sin repetir el mismo POST', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(accessToken('old-token'))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(accessToken('new-token'))
      .mockResolvedValueOnce(new Response(null, { status: 202 }));
    const transport = graphTransport(config, fetch);
    const { mail } = await submission();
    await expect(transport.sendMail(mail)).rejects.toMatchObject({
      code: 'GRAPH_SEND_UNAUTHORIZED',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    await transport.sendMail(mail);
    expect(fetch.mock.calls[3][1]?.headers).toMatchObject({ authorization: 'Bearer new-token' });
    transport.close();
  });

  it.each(['120', 'Fri, 06 Nov 2026 18:02:00 GMT'])(
    'respeta Retry-After %s y conserva el radicado',
    async (header) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(accessToken())
        .mockResolvedValueOnce(
          new Response(null, { status: 429, headers: { 'Retry-After': header } }),
        );
      const transport = graphTransport(config, fetch, () => Date.parse('2026-11-06T18:00:00Z'));
      const { repo, row, mail } = await submission();
      const finish = vi.spyOn(repo, 'finish');
      await deliverOne(repo, transport, graphSender, graphRecipient);
      expect(finish).toHaveBeenCalledWith(
        expect.objectContaining({ reference: row.reference }),
        'GRAPH_RATE_LIMITED',
        {
          retryAt: new Date('2026-11-06T18:02:00Z'),
          requiresReview: false,
        },
      );
      await expect(transport.sendMail(mail)).rejects.toMatchObject({ code: 'GRAPH_RATE_LIMITED' });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(await repo.adminGet(row.id)).toMatchObject({
        reference: row.reference,
        emailStatus: 'pending',
      });
      expect((await repo.last(2026)).ultimo_consecutivo).toBe(1);
      transport.close();
    },
  );

  it.each([
    [403, 'GRAPH_SEND_FORBIDDEN'],
    [503, 'GRAPH_SEND_UNCERTAIN'],
    [0, 'GRAPH_SEND_UNCERTAIN'],
  ] as const)(
    'detiene nuevos intentos ante un fallo %s y conserva el radicado',
    async (status, code) => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(accessToken());
      if (status) fetch.mockResolvedValueOnce(new Response(null, { status }));
      else fetch.mockRejectedValueOnce(new DOMException('simulated', 'TimeoutError'));
      const transport = graphTransport(config, fetch);
      const { repo, row } = await submission();
      const finish = vi.spyOn(repo, 'finish');
      await deliverOne(repo, transport, graphSender, graphRecipient);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(finish).toHaveBeenCalledWith(
        expect.objectContaining({ reference: row.reference }),
        code,
        { retryAt: undefined, requiresReview: true },
      );
      expect(await repo.adminGet(row.id)).toMatchObject({
        reference: row.reference,
        answers: row.answers,
      });
      expect((await repo.last(2026)).ultimo_consecutivo).toBe(1);
      transport.close();
    },
  );

  it('rechaza cambiar destinatarios antes de solicitar el token', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const transport = graphTransport(config, fetch);
    const { mail } = await submission();
    await expect(transport.sendMail({ ...mail, bcc: 'another@example.com' })).rejects.toThrow(
      'GRAPH_SEND_REJECTED',
    );
    expect(fetch).not.toHaveBeenCalled();
    transport.close();
  });
});
