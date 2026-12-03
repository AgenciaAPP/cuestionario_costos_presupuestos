import type { Pool, PoolConnection } from 'mysql2/promise';
import type { Config } from './config.js';
import { connectionRows, inspectCostosSchema } from './schema.js';

type DatabaseCheck = {
  mysql: 'available' | 'unavailable' | 'timeout';
  schema: 'unchecked' | 'missing' | 'partial' | 'incompatible' | 'compatible' | 'timeout';
  mysqlWrites: 'unknown' | 'read_only' | 'available';
};
type Policy = {
  database: string;
  writesEnabled: boolean;
  workerEnabled: boolean;
  smtpConfigured: boolean;
};
type Registrations =
  'ready' | 'writes_disabled' | 'mysql_unavailable' | 'schema_unavailable' | 'mysql_read_only';
export type Readiness = DatabaseCheck & {
  http: 'alive';
  writesEnabled: boolean;
  registrations: Registrations;
  mailWorker: 'disabled' | 'unconfigured' | 'blocked' | 'enabled';
};
export type GetReadiness = () => Promise<Readiness>;

export function isSmtpConfigured(c: Config) {
  if (!c.SMTP_HOST || !c.SMTP_FROM) return false;
  if (c.SMTP_AUTH_TYPE === 'oauth2') {
    return Boolean(
      c.SMTP_USER &&
      (c.SMTP_OAUTH_ACCESS_TOKEN || (c.SMTP_OAUTH_CLIENT_ID && c.SMTP_OAUTH_REFRESH_TOKEN)),
    );
  }
  return !c.SMTP_USER || Boolean(c.SMTP_PASSWORD);
}

export function readinessStatus(check: DatabaseCheck, policy: Policy): Readiness {
  let registrations: Registrations = 'ready';
  if (!policy.writesEnabled) registrations = 'writes_disabled';
  else if (check.mysql !== 'available') registrations = 'mysql_unavailable';
  else if (check.schema !== 'compatible') registrations = 'schema_unavailable';
  else if (check.mysqlWrites !== 'available') registrations = 'mysql_read_only';
  return {
    http: 'alive',
    ...check,
    writesEnabled: policy.writesEnabled,
    registrations,
    mailWorker: !policy.workerEnabled
      ? 'disabled'
      : !policy.smtpConfigured
        ? 'unconfigured'
        : registrations !== 'ready'
          ? 'blocked'
          : 'enabled',
  };
}

const timeoutCodes = ['ETIMEDOUT', 'PROTOCOL_SEQUENCE_TIMEOUT', 'PROBE_TIMEOUT'];
const disconnectedCodes = [
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
];

export function createAvailability(
  pool: Pick<Pool, 'getConnection'>,
  policy: Policy,
  {
    timeoutMs = 1500,
    healthyMs = 10000,
    unhealthyMs = 2000,
  }: {
    timeoutMs?: number;
    healthyMs?: number;
    unhealthyMs?: number;
  } = {},
): GetReadiness {
  let cache: { result: Readiness; expires: number } | undefined;
  let inFlight: Promise<Readiness> | undefined;

  function probe() {
    const deadline = performance.now() + timeoutMs;
    let connected = false;
    let mysqlWrites: DatabaseCheck['mysqlWrites'] = 'unknown';
    const failure = (timedOut: boolean): DatabaseCheck => ({
      mysql: connected ? 'available' : timedOut ? 'timeout' : 'unavailable',
      schema: connected && timedOut ? 'timeout' : 'unchecked',
      mysqlWrites,
    });

    const work = (async (): Promise<DatabaseCheck> => {
      let db: PoolConnection | undefined;
      try {
        db = await pool.getConnection();
        const query = connectionRows(db, () => deadline - performance.now());
        const [server] = await query(
          'SELECT DATABASE() AS db, @@global.read_only AS read_only, @@global.super_read_only AS super_read_only',
        );
        connected = true;
        mysqlWrites =
          Number(server.read_only) === 0 && Number(server.super_read_only) === 0
            ? 'available'
            : 'read_only';
        if (server.db !== policy.database)
          return { mysql: 'available', schema: 'incompatible', mysqlWrites };
        const schema = await inspectCostosSchema(query, policy.database);
        return { mysql: 'available', schema: schema.state, mysqlWrites };
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (disconnectedCodes.includes(code ?? '')) {
          connected = false;
          mysqlWrites = 'unknown';
        }
        if (code === 'PROTOCOL_SEQUENCE_TIMEOUT') {
          // The driver's timeout only ends the callback, not the command on its connection.
          db?.destroy();
          db = undefined;
        }
        return failure(timeoutCodes.includes(code ?? ''));
      } finally {
        db?.release();
      }
    })();

    // A pool acquisition is not cancellable. Keep it single-flight until its connection
    // arrives and is released, even after callers have received the timeout response.
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<DatabaseCheck>((resolve) => {
      timer = setTimeout(() => resolve(failure(true)), timeoutMs);
    });
    const result = Promise.race([work, timeout]).then((check) => {
      clearTimeout(timer);
      const result = readinessStatus(check, policy);
      const healthy =
        check.mysql === 'available' &&
        check.schema === 'compatible' &&
        check.mysqlWrites === 'available';
      cache = { result, expires: performance.now() + (healthy ? healthyMs : unhealthyMs) };
      return result;
    });
    void work
      .then(() => result)
      .then(() => {
        inFlight = undefined;
      });
    return result;
  }

  return async () => {
    if (inFlight) return inFlight;
    if (cache && cache.expires > performance.now()) return cache.result;
    inFlight = probe();
    return inFlight;
  };
}
