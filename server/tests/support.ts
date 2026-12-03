import { randomUUID } from 'node:crypto';
import { emptyForm, type FormValues, type RequestPayload } from '../../src/domain/model';
import { buildPayload } from '../../src/domain/flow';
import {
  bogotaYear,
  fingerprint,
  IdempotencyConflict,
  projectOf,
  questionSnapshot,
  receipt,
  reference,
  type StoredRequest,
} from '../domain';
import type { Repository } from '../repository';
export const validValues = (): FormValues => ({
  ...emptyForm,
  document: '001234567',
  userName: 'Persona de prueba',
  email: 'prueba@example.com',
  requestType: 'new',
  projectName: 'Parque barrial',
  department: 'Dirección General',
  types: ['Elaboración de presupuesto de obra', 'Concepto técnico en costos y presupuestos'],
  latitude: 6.24,
  longitude: -75.58,
  priority: 'Media',
  contract: 'Administración Delegada',
  funding: 'Distrito',
  scope: Array(60).fill('palabra').join(' '),
  hasPlans: 'Sí',
  atHeight: 'No',
  hasQuantities: 'Sí',
  hasSpecs: 'No',
  plansUrl: 'https://drive.google.com/drive/folders/planos',
  quantitiesUrl: 'https://drive.google.com/drive/folders/cantidades',
  confirmed: true,
});
export const validPayload = () => buildPayload(validValues(), randomUUID());
// Deterministic test double; does not claim to emulate InnoDB locking.
export class MemoryRepository implements Repository {
  records = new Map<string, StoredRequest>();
  counters = new Map<number, number>();
  fail = false;
  constructor(public now = new Date('2026-11-06T18:00:00Z')) {}
  async register(p: RequestPayload, answers: FormValues, owner: string) {
    if (this.fail) throw new Error('DB unavailable');
    const prior = [...this.records.values()].find(
      (r) => r.payload.metadata.idempotencyKey === p.metadata.idempotencyKey,
    );
    if (prior) {
      if (prior.ownerHash !== owner) throw new IdempotencyConflict();
      if (prior.payloadHash !== fingerprint(p)) throw new IdempotencyConflict(receipt(prior));
      return prior;
    }
    const year = bogotaYear(this.now);
    const n = (this.counters.get(year) ?? 0) + 1;
    const r: StoredRequest = {
      id: randomUUID(),
      year,
      sequence: String(n),
      reference: reference(year, n),
      ownerHash: owner,
      payloadHash: fingerprint(p),
      payload: p,
      answers,
      questions: questionSnapshot(answers),
      registeredAt: this.now,
      emailStatus: 'pending',
      attempts: 0,
    };
    this.records.set(r.id, r);
    this.counters.set(year, n);
    return r;
  }
  async findOwned(id: string, owner: string) {
    const r = this.records.get(id);
    return r?.ownerHash === owner ? r : null;
  }
  async adminGet(id: string) {
    return this.records.get(id) ?? null;
  }
  async projects(owner: string) {
    return [...this.records.values()].filter((r) => r.ownerHash === owner).map(projectOf);
  }
  async last(year: number) {
    const n = this.counters.get(year) ?? 0;
    return {
      anio: year,
      ultimo_consecutivo: n,
      ultimo_radicado: n ? reference(year, n) : null,
      siguiente_estimado: reference(year, n + 1),
    };
  }
  async claim() {
    const r = [...this.records.values()].find((r) => r.emailStatus === 'pending');
    if (!r) return null;
    r.emailStatus = 'sending';
    r.attempts++;
    r.leaseToken = randomUUID();
    return r;
  }
  async finish(r: StoredRequest, error?: string) {
    r.emailStatus = error ? (r.attempts >= 5 ? 'failed' : 'pending') : 'sent';
  }
  async retry(id: string) {
    const r = this.records.get(id);
    if (r?.emailStatus !== 'failed') return false;
    r.emailStatus = 'pending';
    r.attempts = 0;
    return true;
  }
}
