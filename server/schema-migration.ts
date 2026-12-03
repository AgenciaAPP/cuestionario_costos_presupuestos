import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Connection } from 'mysql2/promise';
import { connectionRows, inspectCostosSchema, tableNames } from './schema.js';

export async function verifyMigrationTarget(db: Connection, database: string) {
  const query = connectionRows(db);
  const [current] = await query('SELECT DATABASE() AS current_database');
  if (!database || current.current_database !== database)
    throw new Error('MIGRATION_TARGET_MISMATCH');
}

export async function applyCostosMigration(db: Connection, database: string) {
  await verifyMigrationTarget(db, database);
  const sql = await readFile(
    new URL('./migrations/pending/002_costos_institutional.sql', import.meta.url),
    'utf8',
  );
  const statements = sql
    .replace(/^--.*$/gm, '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  if (
    statements.length !== tableNames.length ||
    tableNames.some((name, i) => !statements[i].startsWith(`CREATE TABLE ${name} (`))
  )
    throw new Error('UNEXPECTED_MIGRATION');

  const query = connectionRows(db);
  const name = `costos-002-${createHash('sha256').update(database).digest('hex').slice(0, 40)}`;
  const [lock] = await connectionRows(db, 7000)('SELECT GET_LOCK(?, 5) AS acquired', [name]);
  if (Number(lock.acquired) !== 1) throw new Error('MIGRATION_LOCK_UNAVAILABLE');

  let disconnected = false;
  try {
    const before = await inspectCostosSchema(query, database);
    if (before.state === 'incompatible') throw new Error('SCHEMA_INCOMPATIBLE');
    for (const name of before.missing) {
      // MySQL commits each CREATE separately. On interruption the next run checks the prefix.
      await db.query({ sql: statements[tableNames.indexOf(name)], timeout: 30000 });
    }
    const after = await inspectCostosSchema(query, database);
    if (after.state !== 'compatible') throw new Error('SCHEMA_VERIFICATION_FAILED');
    return {
      created: before.missing,
      preserved: tableNames.filter((table) => !before.missing.includes(table)),
    };
  } catch (error) {
    if ((error as { code?: string }).code === 'PROTOCOL_SEQUENCE_TIMEOUT') {
      db.destroy();
      disconnected = true;
      throw new Error('MIGRATION_TIMEOUT_VERIFY_BEFORE_RETRY', { cause: error });
    }
    throw error;
  } finally {
    // The dedicated connection owns the advisory lock. Its caller always closes it.
    if (!disconnected) {
      try {
        await query('SELECT RELEASE_LOCK(?)', [name]);
      } catch {
        db.destroy();
      }
    }
  }
}
