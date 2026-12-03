import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { FormValues, RequestPayload } from '../src/domain/model.js';
import {
  bogotaYear,
  fingerprint,
  IdempotencyConflict,
  projectOf,
  questionSnapshot,
  receipt,
  reference,
  type StoredRequest,
} from './domain.js';

export interface Repository {
  register(payload: RequestPayload, answers: FormValues, owner: string): Promise<StoredRequest>;
  findOwned(id: string, owner: string): Promise<StoredRequest | null>;
  projects(owner: string): Promise<ReturnType<typeof projectOf>[]>;
  last(year: number): Promise<{
    anio: number;
    ultimo_consecutivo: number | string;
    ultimo_radicado: string | null;
    siguiente_estimado: string;
  }>;
  claim(): Promise<StoredRequest | null>;
  finish(job: StoredRequest, error?: string, delivery?: MailDeliveryFailure): Promise<void>;
  retry(id: string): Promise<boolean>;
  adminGet(id: string): Promise<StoredRequest | null>;
}

type MailDeliveryFailure = { retryAt?: Date; requiresReview: boolean };
const decode = (r: RowDataPacket): StoredRequest => ({
  id: r.id,
  year: r.year,
  sequence: String(r.sequence),
  reference: r.reference,
  ownerHash: r.owner_hash,
  payloadHash: r.payload_hash,
  payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
  answers: typeof r.answers === 'string' ? JSON.parse(r.answers) : r.answers,
  questions: typeof r.questions === 'string' ? JSON.parse(r.questions) : r.questions,
  registeredAt: new Date(r.registered_at),
  emailStatus: r.email_status,
  attempts: r.attempts,
  leaseToken: r.lease_token,
});

export class MysqlRepository implements Repository {
  constructor(
    readonly pool: Pool,
    private now = () => new Date(),
    private expiredDelivery: 'retry' | 'review' = 'retry',
  ) {}
  async register(
    payload: RequestPayload,
    answers: FormValues,
    owner: string,
  ): Promise<StoredRequest> {
    const hash = fingerprint(payload);
    const existing = async () => {
      const [rows] = await this.pool.execute<RowDataPacket[]>(
        'SELECT * FROM costos_radicados WHERE idempotency_key = ?',
        [payload.metadata.idempotencyKey],
      );
      if (!rows[0]) return null;
      const r = decode(rows[0]);
      if (r.ownerHash !== owner) throw new IdempotencyConflict();
      if (r.payloadHash !== hash) throw new IdempotencyConflict(receipt(r));
      return r;
    };
    const prior = await existing();
    if (prior) return prior;
    // Retry only transactions rolled back by InnoDB, never an ambiguous commit.
    for (let attempt = 0; ; attempt++) {
      const db = await this.pool.getConnection();
      let released = false;
      try {
        await db.beginTransaction();
        const date = this.now();
        const year = bogotaYear(date);
        await db.execute(
          'INSERT INTO costos_contadores_anuales (year,last_sequence,updated_at) VALUES (?,0,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE year = year',
          [year],
        );
        const [rows] = await db.execute<RowDataPacket[]>(
          'SELECT last_sequence FROM costos_contadores_anuales WHERE year = ? FOR UPDATE',
          [year],
        );
        const sequence = (BigInt(rows[0].last_sequence) + 1n).toString();
        const id = randomUUID();
        const ref = reference(year, sequence);
        const questions = questionSnapshot(answers);
        await db.execute(
          `INSERT INTO costos_radicados
          (id,year,sequence,reference,document,applicant_name,applicant_email,owner_hash,idempotency_key,payload_hash,payload,answers,questions,registered_at,next_attempt_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            id,
            year,
            sequence,
            ref,
            payload.applicant.document,
            payload.applicant.name,
            payload.applicant.email,
            owner,
            payload.metadata.idempotencyKey,
            hash,
            JSON.stringify(payload),
            JSON.stringify(answers),
            JSON.stringify(questions),
            date,
            date,
          ],
        );
        await db.execute(
          'UPDATE costos_contadores_anuales SET last_sequence = ?, updated_at = UTC_TIMESTAMP(3) WHERE year = ?',
          [sequence, year],
        );
        await db.commit();
        return {
          id,
          year,
          sequence,
          reference: ref,
          ownerHash: owner,
          payloadHash: hash,
          payload,
          answers,
          questions,
          registeredAt: date,
          emailStatus: 'pending',
          attempts: 0,
        };
      } catch (error) {
        await db.rollback().catch(() => undefined);
        const code = (error as { code?: string }).code;
        if (code === 'ER_DUP_ENTRY') {
          // Release before querying the pool again: duplicate bursts must not exhaust it.
          db.release();
          released = true;
          const r = await existing();
          if (r) return r;
        }
        if (code === 'ER_LOCK_DEADLOCK' && attempt < 2) continue;
        throw error;
      } finally {
        if (!released) db.release();
      }
    }
  }
  async findOwned(id: string, owner: string) {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT * FROM costos_radicados WHERE id = ? AND owner_hash = ?',
      [id, owner],
    );
    return rows[0] ? decode(rows[0]) : null;
  }
  async adminGet(id: string) {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT * FROM costos_radicados WHERE id = ?',
      [id],
    );
    return rows[0] ? decode(rows[0]) : null;
  }
  async projects(owner: string) {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT * FROM costos_radicados WHERE owner_hash = ? ORDER BY registered_at DESC LIMIT 100',
      [owner],
    );
    return rows.map((r) => projectOf(decode(r)));
  }
  async last(year: number) {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT last_sequence FROM costos_contadores_anuales WHERE year = ?',
      [year],
    );
    const seq = BigInt(rows[0]?.last_sequence ?? 0);
    return {
      anio: year,
      ultimo_consecutivo: seq <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(seq) : String(seq),
      ultimo_radicado: seq ? reference(year, seq) : null,
      siguiente_estimado: reference(year, seq + 1n),
    };
  }
  private async mailTransaction<T>(
    work: (db: PoolConnection) => Promise<T>,
    readCommitted = false,
  ) {
    for (let attempt = 0; ; attempt++) {
      const db = await this.pool.getConnection();
      let committing = false;
      let reusable = true;
      try {
        if (readCommitted) await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        try {
          await db.beginTransaction();
        } catch (error) {
          // Do not return a connection with an unconsumed one-shot isolation setting.
          reusable = false;
          throw error;
        }
        const result = await work(db);
        committing = true;
        await db.commit();
        return result;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (committing) reusable = false;
        if (reusable) {
          try {
            await db.rollback();
          } catch {
            reusable = false;
          }
        }
        if (
          !reusable ||
          attempt >= 2 ||
          !['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(code ?? '')
        )
          throw error;
      } finally {
        if (reusable) db.release();
        else db.destroy();
      }
      await delay(15 * 2 ** attempt + Math.floor(Math.random() * 15));
    }
  }

  async claim() {
    const claimed = await this.mailTransaction(async (db) => {
      const [expired] = await db.query<RowDataPacket[]>(`SELECT * FROM costos_radicados
        WHERE email_status = 'sending' AND lease_until <= UTC_TIMESTAMP(3)
        ORDER BY lease_until, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
      const [pending] = expired.length
        ? [expired]
        : await db.query<RowDataPacket[]>(`SELECT * FROM costos_radicados
        WHERE email_status = 'pending' AND next_attempt_at <= UTC_TIMESTAMP(3)
        ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
      const row = pending[0];
      if (!row) return null;
      const review = Boolean(expired.length && this.expiredDelivery === 'review');
      if (expired.length && row.lease_token) {
        await db.execute(
          "UPDATE costos_intentos_correo SET outcome = 'expired', finished_at = UTC_TIMESTAMP(3), error_code = COALESCE(?, error_code) WHERE request_id = ? AND lease_token = ? AND outcome = 'sending'",
          [review ? 'GRAPH_SEND_UNCERTAIN' : null, row.id, row.lease_token],
        );
      }
      if (review || row.attempts >= 5) {
        await db.execute(
          "UPDATE costos_radicados SET email_status = 'failed', last_error_code = ?, lease_until = NULL, lease_token = NULL WHERE id = ?",
          [review ? 'GRAPH_SEND_UNCERTAIN' : 'RETRY_LIMIT', row.id],
        );
        return null;
      }
      const token = randomUUID();
      await db.execute(
        "UPDATE costos_radicados SET email_status = 'sending', attempts = attempts + 1, lease_token = ?, lease_until = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 10 MINUTE) WHERE id = ?",
        [token, row.id],
      );
      await db.execute(
        "INSERT INTO costos_intentos_correo (request_id, started_at, outcome, lease_token) VALUES (?, UTC_TIMESTAMP(3), 'sending', ?)",
        [row.id, token],
      );
      return { row, token };
    }, true);
    if (!claimed) return null;
    const r = decode(claimed.row);
    return {
      ...r,
      emailStatus: 'sending' as const,
      attempts: r.attempts + 1,
      leaseToken: claimed.token,
    };
  }
  async finish(job: StoredRequest, error?: string, delivery?: MailDeliveryFailure) {
    if (!job.leaseToken) return;
    const token = job.leaseToken;
    await this.mailTransaction(async (db) => {
      const status = error
        ? job.attempts >= 5 || delivery?.requiresReview
          ? 'failed'
          : 'pending'
        : 'sent';
      const backoff = Date.now() + Math.min(3600, 30 * 2 ** (job.attempts - 1)) * 1000;
      const next = new Date(Math.max(backoff, delivery?.retryAt?.getTime() ?? 0));
      const [changed] = await db.execute<ResultSetHeader>(
        `UPDATE costos_radicados SET email_status = ?, email_sent_at = ?, last_error_code = ?, next_attempt_at = ?, lease_until = NULL, lease_token = NULL
        WHERE id = ? AND lease_token = ? AND email_status = 'sending'`,
        [status, error ? null : new Date(), error ?? null, next, job.id, token],
      );
      if (!changed.affectedRows) return;
      await db.execute(
        "UPDATE costos_intentos_correo SET outcome = ?, finished_at = UTC_TIMESTAMP(3), error_code = ? WHERE request_id = ? AND lease_token = ? AND outcome = 'sending'",
        [error ? 'failed' : 'sent', error ?? null, job.id, token],
      );
    });
  }
  async retry(id: string) {
    return this.mailTransaction(async (db) => {
      const [r] = await db.execute<ResultSetHeader>(
        "UPDATE costos_radicados SET email_status = 'pending', attempts = 0, next_attempt_at = UTC_TIMESTAMP(3), last_error_code = NULL WHERE id = ? AND email_status = 'failed'",
        [id],
      );
      if (r.affectedRows)
        await db.execute(
          "INSERT INTO costos_intentos_correo (request_id,started_at,finished_at,outcome) VALUES (?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3),'manual_retry')",
          [id],
        );
      return Boolean(r.affectedRows);
    });
  }
}
