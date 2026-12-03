import { describe, expect, it, vi } from 'vitest';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { MysqlRepository } from '../repository';
import { validPayload, validValues } from './support';
describe('Contrato SQL transaccional (conexión simulada)', () => {
  function setup(fail = false) {
    const calls: string[] = [];
    const db = {
      beginTransaction: vi.fn(async () => {
        calls.push('BEGIN');
      }),
      commit: vi.fn(async () => {
        calls.push('COMMIT');
      }),
      rollback: vi.fn(async () => {
        calls.push('ROLLBACK');
      }),
      release: vi.fn(),
      execute: vi.fn(async (sql: string, params: unknown[]) => {
        calls.push(sql);
        expect(params).toBeDefined();
        if (sql.startsWith('SELECT last_sequence')) return [[{ last_sequence: '99' }]];
        if (sql.startsWith('INSERT INTO costos_radicados') && fail)
          throw new Error('insert failed');
        return [{ affectedRows: 1 }];
      }),
    };
    const pool = {
      getConnection: vi.fn(async () => db),
      execute: vi.fn(async () => [[]]),
    } as unknown as Pool;
    return { repo: new MysqlRepository(pool, () => new Date('2026-11-06T12:00:00Z')), db, calls };
  }
  it('bloquea la fila anual y confirma solicitud y consecutivo en una transacción', async () => {
    const { repo, db, calls } = setup();
    const r = await repo.register(validPayload(), validValues(), 'owner');
    expect(r.reference).toBe('2026100');
    expect(calls[0]).toBe('BEGIN');
    expect(calls[2]).toContain('FOR UPDATE');
    expect(calls.at(-1)).toBe('COMMIT');
    expect(db.release).toHaveBeenCalledOnce();
    expect(db.rollback).not.toHaveBeenCalled();
  });
  it('revierte la transacción si falla el registro y no confirma un radicado', async () => {
    const { repo, db, calls } = setup(true);
    await expect(repo.register(validPayload(), validValues(), 'owner')).rejects.toThrow();
    expect(calls.at(-1)).toBe('ROLLBACK');
    expect(db.commit).not.toHaveBeenCalled();
    expect(db.release).toHaveBeenCalledOnce();
  });
  it('un reintento duplicado libera la conexión antes de consultar el pool y recupera el mismo radicado', async () => {
    const { repo, db } = setup();
    const payload = validPayload();
    const first = await repo.register(payload, validValues(), 'owner');
    db.release.mockClear();
    const execute = vi.spyOn(repo.pool, 'execute');
    execute.mockResolvedValueOnce([[], []]);
    execute.mockImplementationOnce(async () => {
      expect(db.release).toHaveBeenCalledOnce();
      return [
        [
          {
            id: first.id,
            year: first.year,
            sequence: first.sequence,
            reference: first.reference,
            owner_hash: first.ownerHash,
            payload_hash: first.payloadHash,
            payload: first.payload,
            answers: first.answers,
            questions: first.questions,
            registered_at: first.registeredAt,
            email_status: first.emailStatus,
            attempts: first.attempts,
          },
        ] as RowDataPacket[],
        [],
      ];
    });
    db.execute.mockRejectedValueOnce(
      Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' }),
    );
    const retried = await repo.register(payload, validValues(), 'owner');
    expect(retried.id).toBe(first.id);
    expect(retried.reference).toBe(first.reference);
    expect(db.release).toHaveBeenCalledOnce();
  });
});

describe('Reintentos de transacciones de correo', () => {
  function setup() {
    const db = {
      query: vi.fn(async () => [[], []]),
      beginTransaction: vi.fn(async () => undefined),
      commit: vi.fn(async () => undefined),
      rollback: vi.fn(async () => undefined),
      release: vi.fn(),
      destroy: vi.fn(),
    };
    const pool = { getConnection: vi.fn(async () => db) };
    return { db, pool, repo: new MysqlRepository(pool as unknown as Pool) };
  }

  it('revierte y libera ante un deadlock antes de reintentar una reserva', async () => {
    const { db, pool, repo } = setup();
    db.query
      .mockResolvedValueOnce([[], []])
      .mockRejectedValueOnce(Object.assign(new Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' }));
    await expect(repo.claim()).resolves.toBeNull();
    expect(pool.getConnection).toHaveBeenCalledTimes(2);
    expect(db.rollback).toHaveBeenCalledTimes(1);
    expect(db.release).toHaveBeenCalledTimes(2);
    expect(db.commit).toHaveBeenCalledTimes(1);
    expect(db.query).toHaveBeenCalledWith('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  });

  it('agota los tres intentos ante timeouts de bloqueo sin retener conexiones', async () => {
    const { db, pool, repo } = setup();
    for (let i = 0; i < 3; i++) {
      db.query
        .mockResolvedValueOnce([[], []])
        .mockRejectedValueOnce(
          Object.assign(new Error('timeout'), { code: 'ER_LOCK_WAIT_TIMEOUT' }),
        );
    }
    await expect(repo.claim()).rejects.toMatchObject({ code: 'ER_LOCK_WAIT_TIMEOUT' });
    expect(pool.getConnection).toHaveBeenCalledTimes(3);
    expect(db.rollback).toHaveBeenCalledTimes(3);
    expect(db.release).toHaveBeenCalledTimes(3);
    expect(db.commit).not.toHaveBeenCalled();
  });

  it('descarta la conexión y no repite una transacción con COMMIT incierto', async () => {
    const { db, pool, repo } = setup();
    db.commit.mockRejectedValueOnce(
      Object.assign(new Error('conexión perdida'), { code: 'PROTOCOL_CONNECTION_LOST' }),
    );
    await expect(repo.claim()).rejects.toMatchObject({ code: 'PROTOCOL_CONNECTION_LOST' });
    expect(pool.getConnection).toHaveBeenCalledTimes(1);
    expect(db.destroy).toHaveBeenCalledTimes(1);
    expect(db.release).not.toHaveBeenCalled();
  });
});
