import { readFile } from 'node:fs/promises';
import { parse } from 'dotenv';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import type { MailTransport } from './mail.js';

export const graphSender = 'notificacionesmop@app.gov.co';
export const graphRecipient = 'costosypresupuestos@app.gov.co';
const graphScope = 'https://graph.microsoft.com/.default';
const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseGraphMailConfig(env: Record<string, string | undefined>) {
  const tenantId = env.AZURE_TENANT_ID;
  const clientId = env.AZURE_CLIENT_ID;
  const clientSecret = env.AZURE_CLIENT_SECRET;
  if (
    env.MAIL_TRANSPORT !== 'graph' ||
    !tenantId ||
    !guid.test(tenantId) ||
    !clientId ||
    !guid.test(clientId) ||
    !clientSecret?.trim() ||
    env.MAIL_FROM?.toLowerCase() !== graphSender ||
    env.MAIL_TEST_TO?.toLowerCase() !== graphRecipient ||
    (env.GRAPH_SENDER_ID && env.GRAPH_SENDER_ID.toLowerCase() !== graphSender)
  )
    throw new Error('GRAPH_CONFIG_INVALID');
  return { tenantId, clientId, clientSecret };
}

export async function readGraphMailConfig() {
  return parseGraphMailConfig(parse(await readFile(new URL('../.env.mail', import.meta.url))));
}

type GraphCode =
  | 'GRAPH_AUTH_REJECTED'
  | 'GRAPH_AUTH_TEMPORARY'
  | 'GRAPH_RATE_LIMITED'
  | 'GRAPH_SEND_UNAUTHORIZED'
  | 'GRAPH_SEND_FORBIDDEN'
  | 'GRAPH_SEND_REJECTED'
  | 'GRAPH_SEND_UNCERTAIN';

export class GraphMailError extends Error {
  constructor(
    readonly code: GraphCode,
    readonly status?: number,
    readonly retryAt?: Date,
  ) {
    super(code);
  }

  get requiresReview() {
    return [
      'GRAPH_AUTH_REJECTED',
      'GRAPH_SEND_FORBIDDEN',
      'GRAPH_SEND_REJECTED',
      'GRAPH_SEND_UNCERTAIN',
    ].includes(this.code);
  }
}

function retryDate(value: string | null, now: number) {
  if (!value) return undefined;
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  if (!Number.isFinite(time) || time < now || time > Date.UTC(9999, 11, 31)) return undefined;
  return new Date(time);
}

export function graphTransport(
  config: ReturnType<typeof parseGraphMailConfig>,
  request: typeof fetch = fetch,
  now: () => number = Date.now,
): MailTransport & { authenticate(): Promise<void>; isThrottled(): boolean } {
  if (!guid.test(config.tenantId) || !guid.test(config.clientId))
    throw new Error('GRAPH_CONFIG_INVALID');
  const tokenUrl = `https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`;
  const sendUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(graphSender)}/sendMail`;
  const mime = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'windows',
  });
  let cached: { value: string; renewAt: number } | undefined;
  let refreshing: Promise<string> | undefined;
  let throttledUntil: Date | undefined;
  let closed = false;
  const isThrottled = () => Boolean(throttledUntil && now() < throttledUntil.getTime());

  function rateLimited(response: Response) {
    const time = now();
    throttledUntil =
      retryDate(response.headers.get('Retry-After'), time) ?? new Date(time + 30_000);
    return new GraphMailError('GRAPH_RATE_LIMITED', 429, throttledUntil);
  }

  async function renew() {
    const start = now();
    let response: Response;
    try {
      response = await request(tokenUrl, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          grant_type: 'client_credentials',
          scope: graphScope,
        }),
      });
    } catch {
      throw new GraphMailError('GRAPH_AUTH_TEMPORARY');
    }
    if (response.status === 429) throw rateLimited(response);
    if (!response.ok)
      throw new GraphMailError(
        response.status >= 500 ? 'GRAPH_AUTH_TEMPORARY' : 'GRAPH_AUTH_REJECTED',
        response.status,
      );
    const body = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      token_type?: unknown;
      expires_in?: unknown;
    } | null;
    const lifetime = typeof body?.expires_in === 'number' ? body.expires_in * 1000 : 0;
    if (
      typeof body?.access_token !== 'string' ||
      !/^\S+$/.test(body.access_token) ||
      typeof body.token_type !== 'string' ||
      body.token_type.toLowerCase() !== 'bearer' ||
      !Number.isFinite(lifetime) ||
      start + lifetime <= now() ||
      closed
    )
      throw new GraphMailError('GRAPH_AUTH_TEMPORARY');
    cached = {
      value: body.access_token,
      renewAt: start + lifetime - Math.min(60_000, lifetime / 10),
    };
    return cached.value;
  }

  function token() {
    if (closed) throw new GraphMailError('GRAPH_AUTH_TEMPORARY');
    if (isThrottled()) throw new GraphMailError('GRAPH_RATE_LIMITED', 429, throttledUntil);
    if (cached && now() < cached.renewAt) return Promise.resolve(cached.value);
    refreshing ??= renew().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  }

  return {
    isThrottled,
    async authenticate() {
      await token();
    },
    async sendMail(mail: SendMailOptions) {
      if (
        mail.from !== graphSender ||
        mail.to !== graphRecipient ||
        mail.cc ||
        mail.bcc ||
        mail.envelope
      )
        throw new GraphMailError('GRAPH_SEND_REJECTED');
      const { message } = await mime.sendMail({
        from: graphSender,
        to: graphRecipient,
        replyTo: mail.replyTo,
        messageId: mail.messageId,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: mail.attachments,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      const value = await token();
      let response: Response;
      try {
        response = await request(sendUrl, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
          headers: { authorization: `Bearer ${value}`, 'content-type': 'text/plain' },
          body: message.toString('base64'),
        });
      } catch {
        throw new GraphMailError('GRAPH_SEND_UNCERTAIN');
      }
      const status = response.status;
      if (status === 202) return { accepted: [graphRecipient] };
      if (status === 401) {
        if (cached?.value === value) cached = undefined;
        throw new GraphMailError('GRAPH_SEND_UNAUTHORIZED', status);
      }
      if (status === 403) throw new GraphMailError('GRAPH_SEND_FORBIDDEN', status);
      if (status === 429) throw rateLimited(response);
      throw new GraphMailError(
        status >= 500 || status < 400 || status === 408
          ? 'GRAPH_SEND_UNCERTAIN'
          : 'GRAPH_SEND_REJECTED',
        status,
      );
    },
    close() {
      closed = true;
      cached = undefined;
      mime.close();
    },
  };
}
