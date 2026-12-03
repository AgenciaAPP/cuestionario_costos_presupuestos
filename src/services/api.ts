import type { Draft, Priority, Project, Receipt, RequestPayload, User } from '../domain/model';
import { draftStorage } from './draft';
export interface CostRequestService {
  getUserByDocument(documentNumber: string): Promise<User | null>;
  getProjectsByUser(userId: string): Promise<Project[]>;
  getQueuePosition(priority: Priority): Promise<number>;
  saveDraft(draft: Draft): Promise<void>;
  submitCostRequest(payload: RequestPayload): Promise<Receipt>;
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public existingReceipt?: Receipt,
  ) {
    super(message);
  }
}
function isReceipt(r: unknown): r is Receipt {
  if (!r || typeof r !== 'object' || !('reference' in r) || !('date' in r) || !('emailStatus' in r))
    return false;
  return (
    typeof r.reference === 'string' &&
    /^\d{4} ?\d{2,}$/.test(r.reference) &&
    typeof r.date === 'string' &&
    Number.isFinite(Date.parse(r.date)) &&
    ['pending', 'sending', 'sent', 'failed'].includes(String(r.emailStatus))
  );
}
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(
      response.status,
      typeof data.error === 'string'
        ? data.error
        : 'No pudimos confirmar el envío. Intenta nuevamente.',
      response.status === 409 && data.code === 'IDEMPOTENCY_CONFLICT' && isReceipt(data.receipt)
        ? data.receipt
        : undefined,
    );
  return data;
}
const inflight = new Map<string, Promise<Receipt>>();
export const costService: CostRequestService = {
  // Kept as an integration boundary, never used to identify citizens.
  async getUserByDocument() {
    return null;
  },
  getProjectsByUser() {
    return request<Project[]>('/api/projects');
  },
  async getQueuePosition(priority) {
    return (
      await request<{ position: number }>('/api/queue?priority=' + encodeURIComponent(priority))
    ).position;
  },
  async saveDraft(draft) {
    draftStorage.save(draft);
  },
  submitCostRequest(payload) {
    const key = payload.metadata.idempotencyKey;
    const existing = inflight.get(key);
    if (existing) return existing;
    const pending = (async () => {
      await request('/api/session');
      const r = await request<Receipt>('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!isReceipt(r))
        throw new Error(
          'La respuesta del servidor no confirmó un radicado. Conservamos tu borrador.',
        );
      return r;
    })();
    inflight.set(key, pending);
    void pending.finally(() => inflight.delete(key)).catch(() => undefined);
    return pending;
  },
};
