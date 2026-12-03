import { describe, expect, it } from 'vitest';
import {
  buildPayload,
  cleanValues,
  countWords,
  getFields,
  getSteps,
  heightRequired,
  validateStep,
} from './flow';
import { emptyForm, type FormValues } from './model';
import { projects, users } from '../services/fixtures';

const words = (n: number) => Array.from({ length: n }, (_, i) => `palabra${i}`).join(' ');
export const validNew = (): FormValues => ({
  ...emptyForm,
  document: users[0].document,
  userId: users[0].id,
  userName: users[0].name,
  userDepartment: users[0].department,
  email: users[0].email,
  requestType: 'new',
  projectName: 'Recuperación de espacio público',
  department: users[0].department,
  types: ['Elaboración de presupuesto de obra'],
  latitude: 6.24,
  longitude: -75.58,
  priority: 'Media',
  contract: 'Administración Delegada',
  funding: 'Distrito',
  scope: words(50),
  hasPlans: 'Sí',
  atHeight: 'No',
  plansUrl: 'https://example.com/planos',
  hasQuantities: 'Sí',
  quantitiesUrl: 'https://example.com/cantidades',
  hasSpecs: 'No',
  confirmed: true,
});
const validModification = (): FormValues => ({
  ...emptyForm,
  document: users[0].document,
  userId: users[0].id,
  userName: users[0].name,
  userDepartment: users[0].department,
  email: users[0].email,
  requestType: 'modification',
  projectId: projects[0].id,
  previousProject: projects[0],
  reason: 'Otro',
  otherReason: 'Ajuste de alcance',
  contractChanged: 'No',
  fundingChanged: 'No',
  changes: words(50),
  confirmed: true,
});
const requiredTechnical = {
  construction: 'Sendero peatonal',
  usage: 'Espacio público',
  dimensions: '20 × 10 m',
  technicalArea: '200 m²',
  materials: 'Concreto',
  finishes: 'Antideslizante',
  requirements: 'Accesibilidad universal',
  installations: 'Iluminación',
};
const requiredScenarios: { name: string; values: FormValues }[] = [
  {
    name: 'planos, cantidades, especificaciones y respuestas Otro',
    values: {
      ...validNew(),
      types: ['Arte Urbano', 'Otro'],
      otherType: 'Otro tipo de intervención',
      funding: 'Otro',
      otherFunding: 'Convenio',
      system: 'Otro',
      systemDetails: 'Sistema especial',
      atHeight: 'Sí',
      height: '8',
      hasSpecs: 'Sí',
      specsUrl: 'https://example.com/especificaciones',
    },
  },
  {
    name: 'referencias visuales con descripción opcional',
    values: {
      ...validNew(),
      hasPlans: 'No',
      hasReferences: 'Sí',
      referencesUrl: 'https://example.com/referencias',
    },
  },
  {
    name: 'descripción técnica obligatoria sin fotografías',
    values: { ...validNew(), hasPlans: 'No', hasReferences: 'No', ...requiredTechnical },
  },
  {
    name: 'modificación por presupuesto',
    values: {
      ...validModification(),
      reason: 'Superó el límite presupuestal',
      budget: 80000000,
      dispensable: 'Elementos decorativos',
    },
  },
  {
    name: 'modificación de diseños, contrato y financiación',
    values: {
      ...validModification(),
      reason: 'Modificaciones en los diseños',
      changes: words(100),
      ...requiredTechnical,
      previousProject: projects[1],
      projectId: projects[1].id,
      height: '8',
      contractChanged: 'Sí',
      contract: 'Concurso de Méritos',
      fundingChanged: 'Sí',
      funding: 'Otro',
      otherFunding: 'Convenio',
      changesUrl: 'https://example.com/cambios',
    },
  },
  { name: 'modificación por otro motivo', values: validModification() },
];

describe('Campos marcados como obligatorios', () => {
  it.each(requiredScenarios)(
    '$name: cada respuesta obligatoria vacía impide avanzar y enviar',
    ({ values }) => {
      expect(() => buildPayload(values, 'valid')).not.toThrow();
      for (const step of getSteps(values)) {
        for (const field of getFields(step.id, values).filter((field) => field.required)) {
          const missing = { ...values, [field.name]: emptyForm[field.name] };
          expect(validateStep(step.id, missing), `${step.id}.${field.name}`).toHaveProperty(
            field.name,
          );
          expect(() => buildPayload(missing, 'invalid'), field.name).toThrow();
          if (typeof values[field.name] === 'string') {
            const whitespace = { ...values, [field.name]: '   ' };
            expect(validateStep(step.id, whitespace), field.name).toHaveProperty(field.name);
          }
        }
      }
    },
  );
});
describe('Ramas del cuestionario', () => {
  it('nueva solicitud con planos y cantidades construye un payload válido', () => {
    const v = validNew();
    for (const step of getSteps(v)) expect(validateStep(step.id, v)).toEqual({});
    expect(buildPayload(v, 'key').documentation.plansUrl).toBe(v.plansUrl);
  });
  it('planos sí y cantidades no no requiere enlace y elimina el anterior', () => {
    const v = { ...validNew(), hasQuantities: 'No' as const, quantitiesUrl: 'no válido' };
    expect(validateStep('documentation', v)).toEqual({});
    expect(buildPayload(v, 'key').documentation).not.toHaveProperty('quantitiesUrl');
  });
  it('sin planos y con referencias solicita el enlace y la descripción correspondiente', () => {
    const v = {
      ...validNew(),
      hasPlans: 'No' as const,
      hasReferences: 'Sí' as const,
      referencesUrl: 'https://example.com/render',
    };
    expect(validateStep('technical', v)).toEqual({});
    expect(validateStep('documentation', v)).toEqual({});
    expect(getFields('technical', v).map((f) => f.name)).toContain('installations');
    expect(buildPayload(v, 'key').documentation).toEqual({ referencesUrl: v.referencesUrl });
  });
  it('sin planos ni referencias exige descripción técnica completa y permite fotografías opcionales', () => {
    const v = { ...validNew(), hasPlans: 'No' as const, hasReferences: 'No' as const };
    expect(validateStep('technical', v)).toHaveProperty('construction');
    expect(validateStep('technical', { ...v, ...requiredTechnical })).toEqual({});
    expect(validateStep('documentation', v)).toEqual({});
  });
  it.each(['Sí', 'No'] as const)('Arte Urbano obliga altura con planos %s', (hasPlans) => {
    const v = { ...validNew(), hasPlans, hasReferences: 'Sí' as const, types: ['Arte Urbano'] };
    expect(heightRequired(v)).toBe(true);
    expect(validateStep('technical', v)).toHaveProperty('height');
    expect(validateStep('technical', { ...v, height: '8' })).not.toHaveProperty('height');
  });
  it('Arte Urbano del proyecto anterior también obliga altura en modificación de diseños', () => {
    const v = {
      ...validModification(),
      previousProject: projects[1],
      projectId: projects[1].id,
      reason: 'Modificaciones en los diseños',
    };
    expect(validateStep('technical', v)).toHaveProperty('height');
  });
  it('alcance menor de 50 palabras falla y no cuenta puntuación como palabras', () => {
    expect(validateStep('resources', { ...validNew(), scope: words(49) })).toHaveProperty('scope');
    expect(countWords('  ... — !! uno\n dos\t tres  ')).toBe(3);
    expect(countWords('... !!!')).toBe(0);
  });
  it('modificación de diseños menor de 100 palabras falla', () => {
    const v = {
      ...validModification(),
      reason: 'Modificaciones en los diseños',
      changes: words(99),
    };
    expect(validateStep('changes', v)).toHaveProperty('changes');
    expect(validateStep('changes', { ...v, changes: words(100) })).toEqual({});
  });
  it('otro motivo menor de 50 palabras falla', () => {
    expect(validateStep('changes', { ...validModification(), changes: words(49) })).toHaveProperty(
      'changes',
    );
    expect(validateStep('changes', validModification())).toEqual({});
  });
  it('exceso de presupuesto muestra límite y elementos prescindibles, y omite diseño', () => {
    const v = { ...validModification(), reason: 'Superó el límite presupuestal' };
    expect(getFields('changes', v).map((f) => f.name)).toEqual([
      'contractChanged',
      'fundingChanged',
      'budget',
      'dispensable',
    ]);
    expect(getSteps(v).map((s) => s.id)).not.toContain('technical');
    expect(validateStep('changes', v)).toHaveProperty('budget');
    expect(
      validateStep('changes', { ...v, budget: 80000000, dispensable: 'Mobiliario decorativo' }),
    ).toEqual({});
  });
  it('cambiar rama elimina datos y validaciones de planos, cantidades y especificaciones', () => {
    const v = {
      ...validNew(),
      hasPlans: 'No' as const,
      hasReferences: 'No' as const,
      ...requiredTechnical,
      plansUrl: 'incorrecto',
      quantitiesUrl: 'incorrecto',
      system: 'Metálico',
      specsUrl: 'incorrecto',
    };
    const cleaned = cleanValues(v);
    expect(cleaned.plansUrl).toBe('');
    expect(cleaned.quantitiesUrl).toBe('');
    expect(cleaned.system).toBe('');
    expect(cleaned.hasQuantities).toBe('');
    expect(validateStep('documentation', cleaned)).toEqual({});
    expect(buildPayload(v, 'key').documentation).toEqual({});
  });
  it('cambio a modificación no envía datos exclusivos de una solicitud nueva', () => {
    const v = {
      ...validNew(),
      ...validModification(),
      scope: words(60),
      latitude: 6,
      longitude: -75,
      plansUrl: 'https://example.com/obsoleto',
    };
    const payload = buildPayload(v, 'key');
    expect(payload.request.kind).toBe('modification');
    expect(payload.documentation).toEqual({});
    expect(payload.technical).toEqual({});
    expect(payload.procurement).toEqual({});
  });
  it('no bloquea por información futura al validar identificación', () => {
    expect(
      validateStep('identity', { ...validNew(), projectName: '', scope: '', priority: '' }),
    ).toEqual({});
  });
  it('URL insegura y coordenadas incompletas no pasan', () => {
    expect(
      validateStep('documentation', { ...validNew(), plansUrl: 'javascript:alert(1)' }),
    ).toHaveProperty('plansUrl');
    expect(validateStep('location', { ...validNew(), longitude: null })).toHaveProperty('latitude');
    expect(validateStep('location', { ...validNew(), longitude: 190 })).toHaveProperty('latitude');
  });
  it('el payload exige confirmación y usuario propietario del proyecto', () => {
    expect(() => buildPayload({ ...validNew(), confirmed: false }, 'key')).toThrow();
    expect(validateStep('project', { ...validModification(), userId: 'otro' })).toHaveProperty(
      'projectId',
    );
  });
  it('financiación otro y contrato cambiado solo se validan cuando aplican', () => {
    const v = {
      ...validModification(),
      fundingChanged: 'Sí' as const,
      funding: 'Otro',
      contractChanged: 'Sí' as const,
    };
    expect(validateStep('changes', v)).toHaveProperty('otherFunding');
    expect(validateStep('changes', v)).toHaveProperty('contract');
    expect(validateStep('changes', { ...v, fundingChanged: 'No', contractChanged: 'No' })).toEqual(
      {},
    );
  });
});
