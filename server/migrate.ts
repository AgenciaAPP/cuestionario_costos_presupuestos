import mysql from 'mysql2/promise';
import { loadConfig, mysqlOptions } from './config.js';
import { applyCostosMigration, verifyMigrationTarget } from './schema-migration.js';
import { connectionRows, inspectCostosSchema } from './schema.js';

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || !['--check', '--approve-costos-schema'].includes(mode))
    throw new Error('AUTHORIZATION_REQUIRED');
  const config = loadConfig();
  if (mode === '--approve-costos-schema' && !config.MYSQL_WRITES_ENABLED)
    throw new Error('AUTHORIZATION_REQUIRED');
  const db = await mysql.createConnection(mysqlOptions(config));
  try {
    if (mode === '--check') {
      await verifyMigrationTarget(db, config.MYSQL_DATABASE);
      const result = await inspectCostosSchema(connectionRows(db), config.MYSQL_DATABASE);
      console.info(JSON.stringify(result, null, 2));
      if (result.state !== 'compatible') process.exitCode = 2;
    } else {
      const result = await applyCostosMigration(db, config.MYSQL_DATABASE);
      console.info(JSON.stringify({ state: 'compatible', ...result }, null, 2));
    }
  } finally {
    db.destroy();
  }
}
void main().catch((error) => {
  const code = error instanceof Error ? error.message : '';
  console.error(
    [
      'AUTHORIZATION_REQUIRED',
      'MIGRATION_TARGET_MISMATCH',
      'MIGRATION_LOCK_UNAVAILABLE',
      'SCHEMA_INCOMPATIBLE',
      'SCHEMA_VERIFICATION_FAILED',
      'MIGRATION_TIMEOUT_VERIFY_BEFORE_RETRY',
      'UNEXPECTED_MIGRATION',
    ].includes(code)
      ? code
      : 'MIGRATION_FAILED_REVIEW_WITH_TI',
  );
  process.exitCode = 1;
});
