import { config as loadEnv } from 'dotenv';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { injectMysqlPassword, externalFile } from './private-environment.js';
if (process.env.NODE_ENV !== 'test' && !process.env.VERCEL_ENV && process.env.VERCEL !== '1')
  loadEnv({ quiet: true });
const bool = (fallback: string) =>
  z
    .enum(['true', 'false'])
    .default(fallback as 'true' | 'false')
    .transform((v) => v === 'true');
export function loadConfig(env = process.env) {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('UNSAFE_TLS_ENVIRONMENT');
  if (!env.MYSQL_PASSWORD && env.MYSQL_CREDENTIALS_FILE) injectMysqlPassword(env);
  const c = z
    .object({
      NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
      HOST: z.string().default('127.0.0.1'),
      PORT: z.coerce.number().int().min(1).max(65535).default(3001),
      APP_ORIGIN: z.url().default('http://127.0.0.1:5173'),
      SESSION_SECRET: z.string().min(32),
      ADMIN_API_TOKEN: z.string().min(32),
      MYSQL_HOST: z.string().min(1),
      MYSQL_PORT: z.coerce.number().int().default(3306),
      MYSQL_DATABASE: z.string().min(1),
      MYSQL_USER: z.string().min(1),
      MYSQL_PASSWORD: z.string(),
      MYSQL_CREDENTIALS_FILE: z.string().optional(),
      MYSQL_SSL: bool('false'),
      MYSQL_SSL_MODE: z.enum(['DISABLED', 'VERIFY_CA', 'VERIFY_IDENTITY']).optional(),
      MYSQL_SSL_CA_FILE: z.string().optional(),
      MYSQL_SSL_CA_BASE64: z.preprocess((v) => (v === '' ? undefined : v), z.base64().optional()),
      MYSQL_POOL_LIMIT: z.coerce.number().int().min(1).max(5).default(5),
      MYSQL_WRITES_ENABLED: bool('false'),
      EXCEL_INCLUDE_IDENTIFICATION: bool('false'),
      MAIL_TRANSPORT: z.enum(['smtp', 'graph']).default('smtp'),
      SMTP_HOST: z.string().default(''),
      SMTP_PORT: z.coerce.number().int().default(587),
      SMTP_SECURE: bool('false'),
      SMTP_REQUIRE_TLS: bool('true'),
      SMTP_USER: z.string().default(''),
      SMTP_PASSWORD: z.string().default(''),
      SMTP_FROM: z.preprocess((v) => (v === '' ? undefined : v), z.email().optional()),
      SMTP_TO: z.email().default('costosypresupuestos@app.gov.co'),
      SMTP_AUTH_TYPE: z.enum(['password', 'oauth2']).default('password'),
      SMTP_OAUTH_CLIENT_ID: z.string().optional(),
      SMTP_OAUTH_CLIENT_SECRET: z.string().optional(),
      SMTP_OAUTH_REFRESH_TOKEN: z.string().optional(),
      SMTP_OAUTH_ACCESS_TOKEN: z.string().optional(),
      SMTP_OAUTH_TOKEN_URL: z.url().optional(),
      MAIL_WORKER_ENABLED: bool('true'),
    })
    .parse(env);
  const mode = c.MYSQL_SSL_MODE ?? (c.MYSQL_SSL ? 'VERIFY_IDENTITY' : 'DISABLED');
  c.MYSQL_SSL = mode !== 'DISABLED';
  c.MYSQL_SSL_MODE = mode;
  if (c.MYSQL_SSL_CA_FILE && c.MYSQL_SSL_CA_BASE64) throw new Error('MYSQL_CA_SOURCE_CONFLICT');
  if (mode === 'VERIFY_CA' && !c.MYSQL_SSL_CA_FILE && !c.MYSQL_SSL_CA_BASE64)
    throw new Error('VERIFY_CA requiere una CA de MySQL.');
  if (
    c.NODE_ENV === 'production' &&
    (!c.APP_ORIGIN.startsWith('https://') || !c.MYSQL_SSL || !c.SMTP_REQUIRE_TLS)
  )
    throw new Error('Producción requiere HTTPS, TLS MySQL y TLS SMTP.');
  return c;
}
export type Config = ReturnType<typeof loadConfig>;
export function mysqlOptions(c: Config) {
  return {
    host: c.MYSQL_HOST,
    port: c.MYSQL_PORT,
    database: c.MYSQL_DATABASE,
    user: c.MYSQL_USER,
    password: c.MYSQL_PASSWORD,
    timezone: 'Z',
    charset: 'utf8mb4',
    connectionLimit: c.MYSQL_POOL_LIMIT,
    maxIdle: c.MYSQL_POOL_LIMIT,
    idleTimeout: 60000,
    waitForConnections: true,
    queueLimit: 25,
    connectTimeout: 10000,
    multipleStatements: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    ssl: c.MYSQL_SSL
      ? {
          rejectUnauthorized: true,
          verifyIdentity: c.MYSQL_SSL_MODE === 'VERIFY_IDENTITY',
          minVersion: 'TLSv1.2' as const,
          ...(c.MYSQL_SSL_CA_FILE ? { ca: readFileSync(externalFile(c.MYSQL_SSL_CA_FILE)) } : {}),
          ...(c.MYSQL_SSL_CA_BASE64 ? { ca: Buffer.from(c.MYSQL_SSL_CA_BASE64, 'base64') } : {}),
        }
      : undefined,
  };
}
