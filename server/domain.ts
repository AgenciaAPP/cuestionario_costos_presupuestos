import { createHash } from 'node:crypto';
import { payloadSchema } from '../src/domain/submission.js';
import { buildPayload, cleanValues, getFields, getSteps, validateStep } from '../src/domain/flow.js';
import {
  emptyForm,
  type FormValues,
  type Project,
  type Receipt,
  type RequestPayload,
} from '../src/domain/model.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export class IdempotencyConflict extends HttpError {
  constructor(public readonly existingReceipt?: Receipt) {
    super(
      409,
      existingReceipt
        ? 'El envío ya fue radicado. Puedes consultar el número y revisar las respuestas que conservaste.'
        : 'No podemos recuperar este envío con la sesión actual. Conserva el borrador y usa la sesión original o contacta al Equipo de Costos.',
    );
  }
}
export function parsePayload(input: unknown): RequestPayload {
  const parsed = payloadSchema.safeParse(input);
  if (!parsed.success)
    throw new HttpError(422, 'Revisa los campos obligatorios y el formato de la solicitud.');
  return parsed.data as RequestPayload;
}
export function validatePayload(p: RequestPayload, previousProject: Project | null = null) {
  let v: FormValues = {
    ...emptyForm,
    ...p.procurement,
    ...p.technical,
    ...p.documentation,
    document: p.applicant.document,
    userName: p.applicant.name,
    email: p.applicant.email,
    confirmed: true,
    requestType: p.request.kind,
  };
  if (p.request.kind === 'new') {
    const q = p.request.project;
    v = {
      ...v,
      projectName: q.name,
      department: q.department,
      types: q.types,
      otherType: q.otherType ?? '',
      latitude: q.location.latitude,
      longitude: q.location.longitude,
      address: q.location.address ?? '',
      area: q.area ?? '',
      areaMode: (q.areaMode ?? '') as FormValues['areaMode'],
      priority: q.priority,
      scope: q.scope,
    };
  } else {
    const q = p.request;
    if (!previousProject || previousProject.id !== q.projectId)
      throw new HttpError(403, 'El proyecto no está disponible en esta sesión.');
    v = {
      ...v,
      projectId: q.projectId,
      previousProject,
      reason: q.reason,
      otherReason: q.otherReason ?? '',
      changes: q.changes ?? '',
      budget: q.budget ?? null,
      dispensable: q.dispensable ?? '',
      contractChanged: q.contractChanged ? 'Sí' : 'No',
      fundingChanged: q.fundingChanged ? 'Sí' : 'No',
    };
  }
  v = cleanValues(v);
  const errors = getSteps(v).flatMap((s) => Object.entries(validateStep(s.id, v)));
  if (errors.length)
    throw new HttpError(422, errors.map(([key, message]) => `${key}: ${message}`).join(' '));
  const payload = buildPayload(v, p.metadata.idempotencyKey);
  // Client time is not authoritative; it is excluded from the idempotency fingerprint.
  payload.metadata.submittedAt = p.metadata.submittedAt;
  return { payload, answers: v };
}
export const fingerprint = (p: RequestPayload) =>
  createHash('sha256')
    .update(JSON.stringify({ ...p, metadata: { ...p.metadata, submittedAt: undefined } }))
    .digest('hex');
export const bogotaYear = (date = new Date()) =>
  Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', year: 'numeric' }).format(date),
  );
export const reference = (year: number, sequence: string | number | bigint) =>
  `${year}${String(sequence).padStart(2, '0')}`;
export interface StoredRequest {
  id: string;
  year: number;
  sequence: string;
  reference: string;
  ownerHash: string;
  payloadHash: string;
  payload: RequestPayload;
  answers: FormValues;
  questions: ReturnType<typeof questionSnapshot>;
  registeredAt: Date;
  emailStatus: NonNullable<Receipt['emailStatus']>;
  attempts: number;
  leaseToken?: string;
}
export function receipt(r: StoredRequest): Receipt {
  return {
    reference: r.reference,
    date: r.registeredAt.toISOString(),
    projectName: r.answers.projectName || r.answers.previousProject?.name || '',
    priority: r.answers.priority || r.answers.previousProject?.priority,
    emailStatus: r.emailStatus,
  };
}
export function projectOf(r: StoredRequest): Project {
  return {
    id: r.id,
    userId: '',
    name: r.answers.projectName || r.answers.previousProject?.name || '',
    department: r.answers.department || r.answers.previousProject?.department || '',
    types:
      r.answers.requestType === 'new' ? r.answers.types : (r.answers.previousProject?.types ?? []),
    priority: r.answers.priority || r.answers.previousProject?.priority || 'Media',
    status: 'Radicado',
    lastSubmitted: r.registeredAt.toISOString(),
  };
}
// Freeze the wording with each submission so later questionnaire changes cannot alter its export.
export const questionSnapshot = (v: FormValues) =>
  getSteps(v)
    .filter((s) => !['identity', 'review', 'send'].includes(s.id))
    .flatMap((s) => getFields(s.id, v));
