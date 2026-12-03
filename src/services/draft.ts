import { z } from 'zod';
import { payloadSchema } from '../domain/submission';
import type { RequestPayload } from '../domain/model';
import { cleanValues } from '../domain/flow';
import { emptyForm, type Draft, type FormValues } from '../domain/model';
export const DRAFT_KEY = 'agencia-app:costos:draft:v1';
export const TAB_DRAFT_KEY = `${DRAFT_KEY}:tab`;
const projectSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  lastSubmitted: z.string(),
  status: z.string(),
  department: z.string(),
  types: z.array(z.string()),
  priority: z.enum(['Alta', 'Media', 'Baja']),
});
const fields = Object.fromEntries(
  Object.entries(emptyForm).map(([key, value]) => [
    key,
    key === 'previousProject'
      ? projectSchema.nullable()
      : value === null
        ? z.number().finite().nullable()
        : Array.isArray(value)
          ? z.array(z.string())
          : typeof value === 'boolean'
            ? z.boolean()
            : z.string(),
  ]),
);
const schema = z
  .object({
    version: z.literal(1),
    revision: z.uuid().optional(),
    idempotencyKey: z.uuid().optional(),
    pendingPayload: payloadSchema.transform((value) => value as RequestPayload).optional(),
    values: z.object(fields),
    step: z.enum([
      'identity',
      'project',
      'location',
      'resources',
      'changes',
      'technical',
      'documentation',
      'review',
      'send',
    ]),
    savedAt: z.iso.datetime(),
  })
  .refine(
    (draft) =>
      !draft.pendingPayload ||
      draft.pendingPayload.metadata.idempotencyKey === draft.idempotencyKey,
  );
export interface DraftStorage {
  load(): Draft | null;
  save(draft: Draft): void;
  remove(): void;
}
function decodeDraft(data: unknown): Draft {
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new Error('El borrador guardado no es compatible. Puedes iniciar una nueva solicitud.');
  return {
    ...parsed.data,
    values: cleanValues({ ...emptyForm, ...parsed.data.values } as FormValues),
  };
}
export const draftStorage: DraftStorage = {
  load() {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    return decodeDraft(JSON.parse(raw));
  },
  save(draft) {
    if (
      JSON.stringify(cleanValues(draft.values)) === JSON.stringify(emptyForm) &&
      localStorage.getItem(DRAFT_KEY)
    )
      return;
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ ...draft, values: cleanValues(draft.values) }),
    );
  },
  remove() {
    localStorage.removeItem(DRAFT_KEY);
  },
};

export const draftRevision = (draft: Draft | null) => draft?.revision ?? draft?.savedAt ?? null;
export function sameDraftContent(a: Draft, b: Draft | null) {
  return Boolean(
    b &&
    a.step === b.step &&
    a.idempotencyKey === b.idempotencyKey &&
    JSON.stringify(a.values) === JSON.stringify(b.values) &&
    JSON.stringify(a.pendingPayload) === JSON.stringify(b.pendingPayload),
  );
}

export function loadTabDraft() {
  const raw = sessionStorage.getItem(TAB_DRAFT_KEY);
  if (!raw) return null;
  const { base, draft } = z
    .object({ base: z.string().nullable(), draft: z.unknown() })
    .parse(JSON.parse(raw));
  return { base, draft: decodeDraft(draft) };
}

export function saveTabDraft(draft: Draft, base: string | null) {
  sessionStorage.setItem(TAB_DRAFT_KEY, JSON.stringify({ base, draft }));
}

export function clearTabDraft() {
  sessionStorage.removeItem(TAB_DRAFT_KEY);
}
