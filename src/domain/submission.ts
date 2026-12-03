import { z } from 'zod';
const text = z.string().max(32000);
const technicalKeys = [
  'hasPlans',
  'hasReferences',
  'system',
  'systemDetails',
  'materials',
  'finishes',
  'atHeight',
  'height',
  'requirements',
  'construction',
  'technicalArea',
  'dimensions',
  'usage',
  'installations',
  'currentState',
  'hasQuantities',
  'hasSpecs',
];
const documentKeys = [
  'plansUrl',
  'referencesUrl',
  'quantitiesUrl',
  'specsUrl',
  'photosUrl',
  'changesUrl',
];
const group = (keys: string[]) =>
  z.object(Object.fromEntries(keys.map((k) => [k, text.optional()]))).strict();
export const payloadSchema = z
  .object({
    applicant: z
      .object({
        id: text.default(''),
        document: z.string().regex(/^[0-9]{5,15}$/),
        name: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .refine((t) => [...t].every((c) => c.charCodeAt(0) >= 32)),
        email: z.email().max(254),
        department: text.default(''),
      })
      .strict(),
    request: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('new'),
          project: z
            .object({
              name: text,
              department: text,
              types: z.array(text).max(10),
              otherType: text.optional(),
              location: z
                .object({
                  latitude: z.number().finite(),
                  longitude: z.number().finite(),
                  address: text.optional(),
                })
                .strict(),
              area: text.optional(),
              areaMode: text.optional(),
              priority: z.enum(['Alta', 'Media', 'Baja']),
              scope: text,
            })
            .strict(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('modification'),
          projectId: text,
          reason: text,
          otherReason: text.optional(),
          changes: text.optional(),
          budget: z.number().finite().optional(),
          dispensable: text.optional(),
          contractChanged: z.boolean(),
          fundingChanged: z.boolean(),
        })
        .strict(),
    ]),
    procurement: group(['contract', 'funding', 'otherFunding']),
    technical: group(technicalKeys),
    documentation: group(documentKeys),
    metadata: z
      .object({
        schemaVersion: z.literal(1),
        confirmed: z.literal(true),
        submittedAt: z.iso.datetime(),
        idempotencyKey: z.uuid(),
      })
      .strict(),
  })
  .strict();
