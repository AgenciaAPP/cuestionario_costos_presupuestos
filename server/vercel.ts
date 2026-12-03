import express from 'express';
import mysql from 'mysql2/promise';
import { attachDatabasePool, waitUntil } from '@vercel/functions';
import { createApp } from './app.js';
import { createAvailability } from './availability.js';
import { loadConfig, mysqlOptions } from './config.js';
import { graphRecipient, graphSender, graphTransport, parseGraphMailConfig } from './graph-mail.js';
import { deliverOne, safeError } from './mail.js';
import { createMailBatch } from './mail-batch.js';
import { MysqlRepository } from './repository.js';

export function loadVercelConfig(env: NodeJS.ProcessEnv) {
  const deployment = env.VERCEL_ENV;
  if (deployment !== 'production' && deployment !== 'preview' && deployment !== 'development')
    throw new Error('VERCEL_ENV_REQUIRED');

  if (deployment === 'production' && env.MYSQL_DATABASE !== 'agenciaapp_costos_presupuestos')
    throw new Error('VERCEL_PRODUCTION_DATABASE_MISMATCH');
  if (
    deployment === 'preview' &&
    (!/^costos_preview_[a-z0-9_]+$/.test(env.MYSQL_DATABASE ?? '') ||
      !/^costos_preview_[a-z0-9_]+$/.test(env.MYSQL_USER ?? ''))
  )
    throw new Error('VERCEL_PREVIEW_REQUIRES_ISOLATED_MYSQL');
  if (
    deployment === 'development' &&
    !['localhost', '127.0.0.1', '::1'].includes(env.MYSQL_HOST ?? '')
  )
    throw new Error('VERCEL_DEVELOPMENT_REQUIRES_LOCAL_MYSQL');

  const origin =
    env.APP_ORIGIN ??
    (deployment === 'preview' && env.VERCEL_URL ? `https://${env.VERCEL_URL}` : undefined);
  if (
    deployment !== 'development' &&
    (!origin || new URL(origin).origin !== origin || !origin.startsWith('https://'))
  )
    throw new Error('VERCEL_HTTPS_ORIGIN_REQUIRED');

  return loadConfig({
    ...env,
    APP_ORIGIN: origin,
    NODE_ENV: deployment === 'development' ? 'development' : 'production',
    MYSQL_CREDENTIALS_FILE: undefined,
    MYSQL_SSL_CA_FILE: undefined,
    MYSQL_POOL_LIMIT: env.MYSQL_POOL_LIMIT ?? '2',
    MAIL_TRANSPORT: 'graph',
    MAIL_WORKER_ENABLED:
      deployment === 'production' && env.MAIL_WORKER_ENABLED === 'true' ? 'true' : 'false',
  });
}

function runtime(env: NodeJS.ProcessEnv) {
  const config = loadVercelConfig(env);
  const hosted = env.VERCEL_ENV !== 'development';
  const options = mysqlOptions(config);
  const idleTimeout = 5000;
  const pool = mysql.createPool({
    ...options,
    maxIdle: Math.min(1, options.connectionLimit - 1),
    idleTimeout,
  });
  if (hosted) {
    // Expose the promise pool's release event and allow for mysql2's one-second idle sweep.
    attachDatabasePool({
      config: { idleTimeout: idleTimeout + 1000 },
      on: (event: 'release', listener: () => void) => pool.on(event, listener),
    });
  }
  const repo = new MysqlRepository(pool, undefined, 'review');
  const secret =
    env.VERCEL_ENV === 'production' &&
    (env.CRON_SECRET?.length ?? 0) >= 32 &&
    env.CRON_SECRET !== config.ADMIN_API_TOKEN
      ? env.CRON_SECRET
      : undefined;

  const graph = (() => {
    if (!secret || !config.MYSQL_WRITES_ENABLED || !config.MAIL_WORKER_ENABLED) return;
    try {
      return graphTransport(
        parseGraphMailConfig({ ...env, MAIL_TRANSPORT: config.MAIL_TRANSPORT }),
      );
    } catch {
      return undefined;
    }
  })();
  const ready = createAvailability(pool, {
    database: config.MYSQL_DATABASE,
    writesEnabled: config.MYSQL_WRITES_ENABLED,
    workerEnabled: config.MAIL_WORKER_ENABLED,
    smtpConfigured: Boolean(graph),
  });
  const batch =
    graph &&
    createMailBatch(
      async () => (await ready()).mailWorker === 'enabled',
      graph.isThrottled,
      () =>
        deliverOne(repo, graph, graphSender, graphRecipient, config.EXCEL_INCLUDE_IDENTIFICATION),
    );
  return createApp(repo, config, ready, {
    trustProxy: hosted ? 1 : undefined,
    mail: secret
      ? {
          secret,
          afterRegistration() {
            if (!batch) return;
            const report = (error: unknown) =>
              console.error(
                JSON.stringify({ event: 'mail_background_error', code: safeError(error) }),
              );
            try {
              waitUntil(batch(1).catch(report));
            } catch (error) {
              report(error);
            }
          },
          async drain() {
            return batch ? batch(3) : { state: 'disabled', processed: 0 };
          },
        }
      : undefined,
  });
}

export function createVercelApi(env = process.env) {
  const entry = express();
  entry.disable('x-powered-by');
  entry.get('/health/live', (_req, res) =>
    res.set('Cache-Control', 'no-store').json({ http: 'alive' }),
  );
  try {
    // Register Express middleware before handling traffic. The pool connects on demand.
    entry.use(runtime(env));
  } catch (error) {
    const issues =
      error && typeof error === 'object' && 'issues' in error
        ? (error as { issues: { path: PropertyKey[]; message: string }[] }).issues
            .map((i) => `${i.path.map(String).join('.')}: ${i.message}`)
            .join('; ')
        : undefined;
    console.error(
      JSON.stringify({
        event: 'config_error',
        detail: issues ?? (error instanceof Error ? error.message : 'unknown').slice(0, 300),
      }),
    );
    entry.use((_req, res) =>
      res.set('Cache-Control', 'no-store').status(503).json({ error: 'Servicio no configurado.' }),
    );
  }
  return entry;
}
