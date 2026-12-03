import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Repository } from './repository.js';
import {
  bogotaYear,
  HttpError,
  IdempotencyConflict,
  parsePayload,
  projectOf,
  receipt,
  validatePayload,
} from './domain.js';
import { safeError } from './mail.js';
import { generateExcel } from './excel.js';
import type { GetReadiness } from './availability.js';

type AppOptions = {
  trustProxy?: 1;
  mail?: {
    secret: string;
    afterRegistration(): void;
    drain(): Promise<unknown>;
  };
};

function authorized(header: string | undefined, token: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${token}`));
}

export function createApp(
  repo: Repository,
  config: Pick<Config, 'APP_ORIGIN' | 'NODE_ENV' | 'SESSION_SECRET' | 'ADMIN_API_TOKEN'> &
    Partial<Pick<Config, 'EXCEL_INCLUDE_IDENTIFICATION'>>,
  readiness: GetReadiness,
  options: AppOptions = {},
) {
  const app = express();
  app.disable('x-powered-by');
  if (options.trustProxy) app.set('trust proxy', options.trustProxy);
  app.use(helmet());
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.get('/health/live', (_req, res) => res.json({ http: 'alive' }));
  app.get('/health/ready', async (_req, res) => {
    const status = await readiness();
    res.status(status.registrations === 'ready' ? 200 : 503).json(status);
  });
  const mail = options.mail;
  if (mail)
    app.all('/api/cron/mail', async (req, res) => {
      if (req.method !== 'GET') return res.set('Allow', 'GET').sendStatus(405);
      if (!authorized(req.get('authorization'), mail.secret))
        throw new HttpError(401, 'Autorización requerida.');
      res.json(await mail.drain());
    });
  const requireWrites = async () => {
    if ((await readiness()).registrations !== 'ready')
      throw new HttpError(
        503,
        'La radicación no está disponible. Conserva tu borrador y reintenta más tarde.',
      );
  };
  app.use((req, _res, next) => {
    const origin = req.get('origin');
    if (origin && origin !== config.APP_ORIGIN)
      return next(new HttpError(403, 'Origen no autorizado.'));
    if (
      req.method === 'POST' &&
      !req.path.startsWith('/api/admin/') &&
      origin !== config.APP_ORIGIN
    )
      return next(new HttpError(403, 'Origen requerido.'));
    next();
  });
  app.use(
    cors({
      origin: config.APP_ORIGIN,
      credentials: true,
      methods: ['GET', 'POST'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Demasiadas consultas. Intenta más tarde.' },
    }),
  );
  app.use(express.json({ limit: '2mb', strict: true }));
  app.use(cookieParser(config.SESSION_SECRET));
  app.use('/api', (req, res, next) => {
    let token: unknown = req.signedCookies.costos_session;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      token = randomBytes(32).toString('hex');
      res.cookie('costos_session', token, {
        signed: true,
        httpOnly: true,
        secure: config.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 365 * 24 * 60 * 60 * 1000,
        path: '/api',
      });
    }
    res.locals.owner = createHash('sha256')
      .update(token as string)
      .digest('hex');
    next();
  });
  app.get('/api/session', (_req, res) => res.json({ ready: true }));
  app.get('/api/projects', async (_req, res) => res.json(await repo.projects(res.locals.owner)));
  app.get('/api/queue', (_req, res) =>
    res.status(503).json({
      error: 'La posición operativa de la cola aún no está disponible. Puedes continuar.',
    }),
  );
  app.post(
    '/api/requests',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 20,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Demasiados envíos. Conservamos tu borrador; intenta más tarde.' },
    }),
    async (req, res) => {
      const input = parsePayload(req.body);
      await requireWrites();
      const previous =
        input.request.kind === 'modification'
          ? await repo.findOwned(input.request.projectId, res.locals.owner)
          : null;
      const { payload, answers } = validatePayload(input, previous ? projectOf(previous) : null);
      const saved = await repo.register(payload, answers, res.locals.owner);
      res.status(201).json(receipt(saved));
      mail?.afterRegistration();
    },
  );
  app.use(
    '/api/admin',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 60,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    }),
    (req, _res, next) => {
      if (!authorized(req.get('authorization'), config.ADMIN_API_TOKEN))
        return next(new HttpError(401, 'Autorización requerida.'));
      next();
    },
  );
  app.get('/api/admin/radicados', async (req, res) => {
    const parsed = z.coerce
      .number()
      .int()
      .min(2000)
      .max(9999)
      .safeParse(req.query.anio ?? bogotaYear());
    if (!parsed.success) throw new HttpError(422, 'Año inválido.');
    res.json(await repo.last(parsed.data));
  });
  app.get('/api/admin/requests/:id', async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success)
      throw new HttpError(404, 'Solicitud no encontrada.');
    const r = await repo.adminGet(req.params.id);
    if (!r) throw new HttpError(404, 'Solicitud no encontrada.');
    res.json({
      id: r.id,
      ...receipt(r),
      applicant: r.payload.applicant,
      answers: r.answers,
      attempts: r.attempts,
    });
  });
  app.get('/api/admin/requests/:id/excel', async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success)
      throw new HttpError(404, 'Solicitud no encontrada.');
    const r = await repo.adminGet(req.params.id);
    if (!r) throw new HttpError(404, 'Solicitud no encontrada.');
    const file = await generateExcel(r, config.EXCEL_INCLUDE_IDENTIFICATION);
    res
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .attachment(file.filename)
      .send(file.content);
  });
  app.post('/api/admin/requests/:id/retry-email', async (req, res) => {
    await requireWrites();
    if (!z.uuid().safeParse(req.params.id).success || !(await repo.retry(req.params.id)))
      throw new HttpError(409, 'Solo se pueden reactivar envíos fallidos existentes.');
    res.status(202).json({ emailStatus: 'pending' });
  });
  app.use((_req, res) => res.status(404).json({ error: 'Recurso no encontrado.' }));
  app.use(
    (error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      void _next;
      if (error instanceof IdempotencyConflict) {
        res.status(409).json({
          error: error.message,
          code: 'IDEMPOTENCY_CONFLICT',
          receipt: error.existingReceipt,
        });
        return;
      }
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      const status = (error as { status?: number })?.status;
      if (status === 400 || status === 413) {
        res.status(status).json({ error: 'Solicitud JSON inválida o demasiado grande.' });
        return;
      }
      console.error(JSON.stringify({ event: 'api_error', code: safeError(error) }));
      res.status(503).json({
        error:
          'No pudimos confirmar la radicación. Conserva tu borrador y reintenta el mismo envío.',
      });
    },
  );
  return app;
}
