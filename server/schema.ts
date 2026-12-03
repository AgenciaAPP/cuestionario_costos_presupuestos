import type { Connection, RowDataPacket } from 'mysql2/promise';

type Column = {
  type: string;
  nullable?: boolean;
  default?: string;
  extra?: string;
  collation?: string;
};
type Index = { columns: string[]; unique: boolean };
type ForeignKey = { column: string; table: string; target: string };
type Table = {
  columns: Record<string, Column>;
  indexes: Record<string, Index>;
  foreignKeys: ForeignKey[];
};
const column = (type: string, options: Omit<Column, 'type'> = {}): Column => ({ type, ...options });
const ascii = (type: string) => column(type, { collation: 'ascii_bin' });
const unicode = (type: string) => column(type, { collation: 'utf8mb4' });
const date = (nullable = false) => column('datetime(3)', { nullable });
const index = (unique: boolean, ...columns: string[]): Index => ({ columns, unique });

// Version 002. Keep this contract and the SQL in sync. Integration tests apply the real SQL.
export const COSTOS_SCHEMA = {
  costos_contadores_anuales: {
    columns: {
      year: column('smallint unsigned'),
      last_sequence: column('bigint unsigned', { default: '0' }),
      updated_at: column('datetime(3)', {
        default: 'current_timestamp(3)',
        extra: 'default_generated on update current_timestamp(3)',
      }),
    },
    indexes: { PRIMARY: index(true, 'year') },
    foreignKeys: [],
  },
  costos_radicados: {
    columns: {
      id: ascii('char(36)'),
      year: column('smallint unsigned'),
      sequence: column('bigint unsigned'),
      reference: column('varchar(40)'),
      document: unicode('varchar(15)'),
      applicant_name: unicode('varchar(200)'),
      applicant_email: unicode('varchar(254)'),
      owner_hash: ascii('char(64)'),
      idempotency_key: ascii('char(36)'),
      payload_hash: column('char(64)'),
      payload: column('json'),
      answers: column('json'),
      questions: column('json'),
      registered_at: date(),
      email_status: column("enum('pending','sending','sent','failed')", { default: 'pending' }),
      email_sent_at: date(true),
      attempts: column('int unsigned', { default: '0' }),
      next_attempt_at: date(),
      lease_token: column('char(36)', { nullable: true }),
      lease_until: date(true),
      last_error_code: column('varchar(40)', { nullable: true }),
    },
    indexes: {
      PRIMARY: index(true, 'id'),
      uq_reference: index(true, 'reference'),
      uq_year_sequence: index(true, 'year', 'sequence'),
      uq_idempotency: index(true, 'idempotency_key'),
      ix_owner: index(false, 'owner_hash', 'registered_at'),
      ix_outbox: index(false, 'email_status', 'next_attempt_at'),
      ix_outbox_lease: index(false, 'email_status', 'lease_until'),
    },
    foreignKeys: [{ column: 'year', table: 'costos_contadores_anuales', target: 'year' }],
  },
  costos_intentos_correo: {
    columns: {
      id: column('bigint unsigned', { extra: 'auto_increment' }),
      request_id: ascii('char(36)'),
      started_at: date(),
      finished_at: date(true),
      outcome: column("enum('sending','sent','failed','expired','manual_retry')"),
      error_code: column('varchar(40)', { nullable: true }),
      lease_token: column('char(36)', { nullable: true }),
    },
    indexes: {
      PRIMARY: index(true, 'id'),
      ix_request_attempts: index(false, 'request_id', 'started_at'),
      uq_request_lease: index(true, 'request_id', 'lease_token'),
    },
    foreignKeys: [{ column: 'request_id', table: 'costos_radicados', target: 'id' }],
  },
} satisfies Record<string, Table>;
export type TableName = keyof typeof COSTOS_SCHEMA;
export const tableNames = Object.keys(COSTOS_SCHEMA) as TableName[];
export type ReadRows = (sql: string, values?: string[]) => Promise<RowDataPacket[]>;

function matchesColumn(row: RowDataPacket, spec: Column) {
  const encoding =
    spec.collation === 'utf8mb4'
      ? row.character_set === 'utf8mb4'
      : !spec.collation || row.collation_name === spec.collation;
  return (
    row.column_type === spec.type &&
    (row.is_nullable === 'YES') === Boolean(spec.nullable) &&
    (row.default_value == null ? null : String(row.default_value).toLowerCase()) ===
      (spec.default ?? null) &&
    String(row.extra).toLowerCase() === (spec.extra ?? '') &&
    encoding
  );
}

export async function inspectCostosSchema(query: ReadRows, database: string) {
  const scope = [database, ...tableNames];
  const tables = await query(
    `SELECT TABLE_NAME AS table_name, TABLE_TYPE AS kind, ENGINE AS engine
    FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?, ?, ?)`,
    scope,
  );
  const missing = tableNames.filter((name) => !tables.some((row) => row.table_name === name));
  const problems: string[] = [];
  if (missing.length === tableNames.length) return { state: 'missing' as const, missing, problems };

  const columns = await query(
    `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name, COLUMN_TYPE AS column_type,
    IS_NULLABLE AS is_nullable, COLUMN_DEFAULT AS default_value, EXTRA AS extra,
    CHARACTER_SET_NAME AS character_set, COLLATION_NAME AS collation_name
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?, ?, ?)`,
    scope,
  );
  const indexes = await query(
    `SELECT TABLE_NAME AS table_name, INDEX_NAME AS index_name, NON_UNIQUE AS non_unique,
    COLUMN_NAME AS column_name, SUB_PART AS sub_part, IS_VISIBLE AS is_visible, COLLATION AS direction, INDEX_TYPE AS index_type
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?, ?, ?)
    ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
    scope,
  );
  const constraints = await query(
    `SELECT t.TABLE_NAME AS table_name, t.CONSTRAINT_TYPE AS kind,
    k.COLUMN_NAME AS column_name, k.REFERENCED_TABLE_SCHEMA AS target_schema,
    k.REFERENCED_TABLE_NAME AS target_table, k.REFERENCED_COLUMN_NAME AS target_column,
    r.UPDATE_RULE AS update_rule, r.DELETE_RULE AS delete_rule
    FROM information_schema.TABLE_CONSTRAINTS t
    LEFT JOIN information_schema.KEY_COLUMN_USAGE k USING (CONSTRAINT_SCHEMA, TABLE_NAME, CONSTRAINT_NAME)
    LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r USING (CONSTRAINT_SCHEMA, TABLE_NAME, CONSTRAINT_NAME)
    WHERE t.TABLE_SCHEMA = ? AND t.TABLE_NAME IN (?, ?, ?) AND t.CONSTRAINT_TYPE IN ('FOREIGN KEY', 'CHECK')`,
    scope,
  );

  for (const name of tableNames) {
    const table = tables.find((row) => row.table_name === name);
    if (!table) continue;
    const spec: Table = COSTOS_SCHEMA[name];
    if (table.kind !== 'BASE TABLE' || table.engine !== 'InnoDB') problems.push(`${name}.engine`);
    const tableColumns = columns.filter((row) => row.table_name === name);
    for (const [field, definition] of Object.entries(spec.columns)) {
      const actual = tableColumns.find((row) => row.column_name === field);
      if (!actual || !matchesColumn(actual, definition)) problems.push(`${name}.column.${field}`);
    }
    if (tableColumns.some((row) => !Object.hasOwn(spec.columns, row.column_name)))
      problems.push(`${name}.extra_columns`);
    const tableIndexes = indexes.filter((row) => row.table_name === name);
    for (const [key, definition] of Object.entries(spec.indexes)) {
      const parts = tableIndexes.filter((row) => row.index_name === key);
      if (
        parts.length !== definition.columns.length ||
        parts.some(
          (part, i) =>
            part.column_name !== definition.columns[i] ||
            (Number(part.non_unique) === 0) !== definition.unique ||
            part.sub_part !== null ||
            part.is_visible !== 'YES' ||
            part.direction !== 'A' ||
            part.index_type !== 'BTREE',
        )
      )
        problems.push(`${name}.index.${key}`);
    }
    if (
      tableIndexes.some(
        (row) => Number(row.non_unique) === 0 && !Object.hasOwn(spec.indexes, row.index_name),
      )
    )
      problems.push(`${name}.extra_unique`);
    const keys = constraints.filter((row) => row.table_name === name);
    if (
      keys.length !== spec.foreignKeys.length ||
      spec.foreignKeys.some(
        (key) =>
          !keys.some(
            (row) =>
              row.kind === 'FOREIGN KEY' &&
              row.column_name === key.column &&
              row.target_schema === database &&
              row.target_table === key.table &&
              row.target_column === key.target &&
              ['RESTRICT', 'NO ACTION'].includes(row.update_rule) &&
              ['RESTRICT', 'NO ACTION'].includes(row.delete_rule),
          ),
      )
    )
      problems.push(`${name}.constraints`);
  }
  const state = problems.length ? 'incompatible' : missing.length ? 'partial' : 'compatible';
  return { state, missing, problems } as const;
}

export function connectionRows(
  db: Pick<Connection, 'query'>,
  timeout: number | (() => number) = 3000,
): ReadRows {
  return async (sql, values = []) => {
    const remaining = typeof timeout === 'number' ? timeout : timeout();
    if (remaining <= 0) throw Object.assign(new Error('PROBE_TIMEOUT'), { code: 'PROBE_TIMEOUT' });
    const [rows] = await db.query<RowDataPacket[]>({ sql, values, timeout: Math.ceil(remaining) });
    return rows;
  };
}
