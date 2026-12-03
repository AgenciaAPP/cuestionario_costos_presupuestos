import nodemailer, { type SendMailOptions } from 'nodemailer';
import type { Config } from './config.js';
import type { StoredRequest } from './domain.js';
import { generateExcel } from './excel.js';
import type { Repository } from './repository.js';
import { GraphMailError } from './graph-mail.js';

export interface MailTransport {
  sendMail(mail: SendMailOptions): Promise<{ accepted?: unknown[]; rejected?: unknown[] }>;
  close(): void;
}
const escape = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
export function smtpTransport(c: Config) {
  if (!c.SMTP_HOST || !c.SMTP_FROM) throw new Error('SMTP_NOT_CONFIGURED');
  return nodemailer.createTransport({
    host: c.SMTP_HOST,
    port: c.SMTP_PORT,
    secure: c.SMTP_SECURE,
    requireTLS: c.SMTP_REQUIRE_TLS,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 60000,
    auth: c.SMTP_USER
      ? c.SMTP_AUTH_TYPE === 'oauth2'
        ? {
            type: 'OAuth2',
            accessUrl: c.SMTP_OAUTH_TOKEN_URL,
            user: c.SMTP_USER,
            clientId: c.SMTP_OAUTH_CLIENT_ID,
            clientSecret: c.SMTP_OAUTH_CLIENT_SECRET,
            refreshToken: c.SMTP_OAUTH_REFRESH_TOKEN,
            accessToken: c.SMTP_OAUTH_ACCESS_TOKEN,
          }
        : { user: c.SMTP_USER, pass: c.SMTP_PASSWORD }
      : undefined,
    logger: false,
    debug: false,
  });
}
export async function buildMail(
  r: StoredRequest,
  from: string,
  to: string,
  includeIdentification = false,
): Promise<SendMailOptions> {
  const date = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    dateStyle: 'long',
  }).format(r.registeredAt);
  const entries = [
    ['Número de radicado', r.reference],
    ['Nombre del solicitante', r.payload.applicant.name],
    ['Número de cédula', r.payload.applicant.document],
    ['Correo electrónico', r.payload.applicant.email],
    ['Fecha de radicación', date],
  ];
  const intro =
    'Se ha recibido una nueva solicitud a través del formulario de Costos y Presupuestos de la Agencia APP de Medellín.';
  const attachment = await generateExcel(r, includeIdentification);
  return {
    from,
    to,
    replyTo: r.payload.applicant.email,
    messageId: `<costos-${r.id}@${from.split('@')[1]}>`,
    subject: `Nueva solicitud de Costos y Presupuestos | Radicado ${r.reference}`,
    text: `Cordial saludo,\n\n${intro}\n\nInformación de la solicitud\n${entries.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nSe adjunta el archivo Excel que contiene las respuestas registradas en el formulario.\n\nCordialmente,\nSistema de Encuestas\nCostos y Presupuestos\nAgencia APP de Medellín`,
    html: `<div style="font-family:Arial,sans-serif;color:#234C46"><p>Cordial saludo,</p><p>${intro}</p><h2>Información de la solicitud</h2><ul>${entries.map(([k, v]) => `<li><strong>${k}:</strong> ${escape(v)}</li>`).join('')}</ul><p>Se adjunta el archivo Excel que contiene las respuestas registradas en el formulario.</p><p>Cordialmente,<br>Sistema de Encuestas<br>Costos y Presupuestos<br>Agencia APP de Medellín</p></div>`,
    attachments: [
      {
        ...attachment,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    ],
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}
export function safeError(error: unknown) {
  if (error instanceof GraphMailError) return error.code;
  const code = (error as { code?: string })?.code;
  return [
    'EAUTH',
    'ECONNECTION',
    'ETIMEDOUT',
    'ECONNREFUSED',
    'ESOCKET',
    'EENVELOPE',
    'EMESSAGE',
    'ER_ACCESS_DENIED_ERROR',
    'ER_LOCK_DEADLOCK',
    'ER_LOCK_WAIT_TIMEOUT',
  ].includes(code ?? '')
    ? code!
    : 'DELIVERY_ERROR';
}
export async function deliverOne(
  repo: Repository,
  transport: Pick<MailTransport, 'sendMail'>,
  from: string,
  to: string,
  includeIdentification = false,
) {
  const job = await repo.claim();
  if (!job) return false;
  let error: string | undefined;
  let delivery: { retryAt?: Date; requiresReview: boolean } | undefined;
  try {
    const info = await transport.sendMail(await buildMail(job, from, to, includeIdentification));
    if (info.rejected?.length || !info.accepted?.length)
      throw Object.assign(new Error('Recipient rejected'), { code: 'EENVELOPE' });
  } catch (e) {
    error = safeError(e);
    if (e instanceof GraphMailError)
      delivery = { retryAt: e.retryAt, requiresReview: e.requiresReview };
  }
  // A DB acknowledgement failure remains distinct from the provider's response.
  await repo.finish(job, error, delivery);
  return true;
}
export function startWorker(
  repo: Repository,
  transport: MailTransport,
  from: string,
  to: string,
  canDeliver: () => Promise<boolean>,
  includeIdentification = false,
) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let active: Promise<void> = Promise.resolve();
  const tick = () => {
    active = (async () => {
      try {
        for (let n = 0; n < 10 && !stopped; n++) {
          if (
            !(await canDeliver()) ||
            stopped ||
            !(await deliverOne(repo, transport, from, to, includeIdentification))
          )
            break;
        }
      } catch (e) {
        console.error(JSON.stringify({ event: 'mail_worker_error', code: safeError(e) }));
      }
      if (!stopped) timer = setTimeout(tick, 5000);
    })();
  };
  tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
    transport.close();
  };
}
