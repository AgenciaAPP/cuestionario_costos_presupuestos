import mysql from 'mysql2/promise';
import { createApp } from './app.js';
import { loadConfig, mysqlOptions } from './config.js';
import { MysqlRepository } from './repository.js';
import { smtpTransport, startWorker } from './mail.js';
import { createAvailability, isSmtpConfigured } from './availability.js';
import { graphRecipient, graphSender, graphTransport, readGraphMailConfig } from './graph-mail.js';

async function main() {
  const config = loadConfig();
  const pool = mysql.createPool(mysqlOptions(config));
  const repo = new MysqlRepository(pool);
  const workerAllowed = config.MYSQL_WRITES_ENABLED && config.MAIL_WORKER_ENABLED;
  const useGraph = config.MAIL_TRANSPORT === 'graph';
  const graph =
    workerAllowed && useGraph ? await readGraphMailConfig().catch(() => undefined) : undefined;
  const mailConfigured = useGraph ? Boolean(graph) : isSmtpConfigured(config);
  const readiness = createAvailability(pool, {
    database: config.MYSQL_DATABASE,
    writesEnabled: config.MYSQL_WRITES_ENABLED,
    workerEnabled: config.MAIL_WORKER_ENABLED,
    smtpConfigured: mailConfigured,
  });
  const server = createApp(repo, config, readiness).listen(config.PORT, config.HOST, () =>
    console.info(`API escuchando en ${config.HOST}:${config.PORT}`),
  );
  let stopWorker: (() => Promise<void>) | undefined;
  const from = useGraph ? graphSender : config.SMTP_FROM;
  if (workerAllowed && mailConfigured && from)
    stopWorker = startWorker(
      repo,
      graph ? graphTransport(graph) : smtpTransport(config),
      from,
      useGraph ? graphRecipient : config.SMTP_TO,
      async () => (await readiness()).mailWorker === 'enabled',
      config.EXCEL_INCLUDE_IDENTIFICATION,
    );
  else console.info('Correo pendiente: worker deshabilitado o transporte sin configurar.');
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      const workerStopped = stopWorker?.();
      server.close(() => {
        void (async () => {
          await workerStopped;
          await pool.end();
        })();
      });
    });
}
void main().catch(() => {
  console.error('No se pudo iniciar. Verifica las variables privadas indicadas en .env.example.');
  process.exitCode = 1;
});
