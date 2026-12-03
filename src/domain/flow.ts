import { z } from 'zod';
import {
  contracts,
  departments,
  emptyForm,
  fundingSources,
  projectTypes,
  reasons,
  type FieldName,
  type FormValues,
  type RequestPayload,
  type Step,
  type StepId,
} from './model.js';

export interface FieldDefinition {
  name: FieldName;
  label: string;
  kind?:
    'text' | 'textarea' | 'url' | 'select' | 'choice' | 'multi' | 'yesno' | 'currency' | 'location';
  options?: readonly string[];
  required?: boolean;
  minWords?: number;
  help?: string;
  placeholder?: string;
}
export const countWords = (text: string) =>
  text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
export const heightRequired = (v: FormValues) =>
  (v.requestType === 'new' ? v.types : (v.previousProject?.types ?? [])).includes('Arte Urbano') ||
  v.atHeight === 'Sí';
const f = (
  name: FieldName,
  label: string,
  extra: Omit<FieldDefinition, 'name' | 'label'> = {},
): FieldDefinition => ({ name, label, ...extra });
const yes = (name: FieldName, label: string, help?: string) =>
  f(name, label, { kind: 'yesno', required: true, help });
const link = (name: FieldName, label: string, required = true) =>
  f(name, label, { kind: 'url', required, placeholder: 'https://…' });

export function getSteps(v: FormValues): Step[] {
  const steps: Step[] = [
    { id: 'identity', title: 'Identificación', description: 'Información del solicitante' },
    { id: 'project', title: 'Proyecto', description: 'Solicitud y datos generales' },
  ];
  if (v.requestType !== 'modification')
    steps.push(
      {
        id: 'location',
        title: 'Ubicación y características',
        description: 'Localización y prioridad',
      },
      {
        id: 'resources',
        title: 'Contratación y recursos',
        description: 'Modelo, financiación y alcance',
      },
      {
        id: 'technical',
        title: 'Información técnica',
        description: 'Características de la intervención',
      },
      {
        id: 'documentation',
        title: 'Documentación',
        description: 'Soportes y enlaces compartidos',
      },
    );
  else {
    steps.push({
      id: 'changes',
      title: 'Detalle de la modificación',
      description: 'Motivo, contratación y recursos',
    });
    if (v.reason === reasons[1])
      steps.push(
        {
          id: 'technical',
          title: 'Información técnica',
          description: 'Descripción de los nuevos diseños',
        },
        { id: 'documentation', title: 'Documentación', description: 'Soportes de los cambios' },
      );
  }
  return [
    ...steps,
    { id: 'review', title: 'Revisión', description: 'Verifica tu solicitud' },
    { id: 'send', title: 'Envío', description: 'Confirmación y radicado' },
  ];
}

export function getFields(step: StepId, v: FormValues): FieldDefinition[] {
  if (step === 'identity')
    return [
      f('document', 'Número de identificación (CC)', {
        required: true,
        help: 'Ingresa únicamente dígitos. Se conservan los ceros iniciales.',
        placeholder: 'Escribe tu número de cédula',
      }),
      f('userName', 'Nombre completo', { required: true }),
      f('email', 'Correo electrónico', { required: true }),
    ];
  if (step === 'project') {
    const base = [
      f(
        'requestType',
        '¿Es la primera vez que envía este proyecto para estructuración presupuestal?',
        { required: true, kind: 'choice', options: ['new', 'modification'] },
      ),
    ];
    if (v.requestType === 'new')
      return [
        ...base,
        f('projectName', 'Nombre del proyecto', {
          required: true,
          placeholder: 'Ej. Mejoramiento del espacio público del barrio…',
        }),
        f('department', 'Dirección/Subdirección que realiza la solicitud', {
          required: true,
          kind: 'select',
          options: departments,
        }),
        f('types', 'Tipo de proyecto', {
          required: true,
          kind: 'multi',
          options: projectTypes,
          help: 'Selecciona todas las opciones que correspondan.',
        }),
        ...(v.types.includes('Otro')
          ? [f('otherType', '¿Cuál es el otro tipo de proyecto?', { required: true })]
          : []),
      ];
    if (v.requestType === 'modification')
      return [
        ...base,
        f('projectId', 'Seleccione el proyecto que desea modificar', { required: true }),
        f('reason', '¿Cuál es el motivo del envío nuevamente?', {
          required: true,
          kind: 'choice',
          options: reasons,
        }),
        ...(v.reason === 'Otro'
          ? [f('otherReason', '¿Cuál es el motivo?', { required: true })]
          : []),
      ];
    return base;
  }
  if (step === 'location')
    return [
      f('latitude', 'Indique en el mapa dónde se realizará la intervención.', {
        kind: 'location',
        required: true,
      }),
      f('areaMode', 'Área aproximada de la intervención', {
        kind: 'choice',
        options: ['m²', 'Global'],
        help: 'Indica un área en metros cuadrados o describe una estimación global.',
      }),
      ...(v.areaMode
        ? [
            f('area', v.areaMode === 'm²' ? 'Área aproximada (m²)' : 'Estimación global', {
              placeholder:
                v.areaMode === 'm²' ? 'Ej. 250' : 'Ej. Intervención integral de la fachada',
            }),
          ]
        : []),
      f('priority', 'Defina el nivel de prioridad', {
        required: true,
        kind: 'choice',
        options: ['Alta', 'Media', 'Baja'],
      }),
    ];
  const procurement = [
    f('contract', 'Modelo de contratación', { required: true, kind: 'select', options: contracts }),
    f('funding', 'Origen de los recursos', {
      required: true,
      kind: 'choice',
      options: fundingSources,
    }),
    ...(v.funding === 'Otro'
      ? [f('otherFunding', '¿Cuál es el origen de los recursos?', { required: true })]
      : []),
  ];
  if (step === 'resources')
    return [
      ...procurement,
      f('scope', 'Indique el alcance de la intervención', {
        required: true,
        kind: 'textarea',
        minWords: 50,
        help: 'Describe si se trata de construcción nueva, remodelación, ampliación, mantenimiento u otro tipo de intervención.',
      }),
    ];
  if (step === 'changes')
    return [
      yes('contractChanged', '¿Cambió el modelo de contratación?'),
      ...(v.contractChanged === 'Sí' ? [procurement[0]] : []),
      yes('fundingChanged', '¿Cambió la fuente de financiación?'),
      ...(v.fundingChanged === 'Sí' ? procurement.slice(1) : []),
      ...(v.reason === reasons[0]
        ? [
            f('budget', '¿Cuál es el límite presupuestal?', { required: true, kind: 'currency' }),
            f('dispensable', '¿Cuáles son los elementos prescindibles del proyecto?', {
              kind: 'textarea',
              required: true,
            }),
          ]
        : [
            f(
              'changes',
              v.reason === reasons[1]
                ? 'Explique detalladamente las modificaciones realizadas'
                : 'Describa brevemente a qué se debe la modificación',
              {
                kind: 'textarea',
                required: true,
                minWords: v.reason === reasons[1] ? 100 : 50,
                help:
                  v.reason === reasons[1]
                    ? 'Incluye materiales, nuevos elementos, eliminación de elementos, cambios de alcance y otros cambios relevantes.'
                    : undefined,
              },
            ),
          ]),
    ];
  if (step === 'technical') {
    const isNew = v.requestType === 'new';
    const base = isNew ? [yes('hasPlans', '¿El proyecto dispone de planos acotados?')] : [];
    if (isNew && !v.hasPlans) return base;
    if (isNew && v.hasPlans === 'Sí')
      return [
        ...base,
        f('system', 'Sistema constructivo principal', {
          kind: 'select',
          options: ['Concreto', 'Mampostería', 'Metálico', 'Sistema liviano', 'Mixto', 'Otro'],
        }),
        f('systemDetails', 'Información adicional del sistema constructivo', {
          required: v.system === 'Otro',
        }),
        f('materials', 'Materiales principales'),
        f('finishes', '¿Cuenta con uno o varios acabados específicos?', {
          placeholder: 'Describe los acabados o indica que no aplica.',
        }),
        yes('atHeight', '¿La obra se realizará en altura?'),
        ...(heightRequired(v)
          ? [
              f('height', '¿A qué altura se realizará? (m)', {
                required: true,
                help: 'La altura es obligatoria para Arte Urbano y trabajos en altura.',
              }),
            ]
          : []),
        f('requirements', 'Requisitos especiales no mencionados', {
          kind: 'textarea',
          help: 'Por ejemplo: impermeabilización, aislamiento, accesibilidad u otros.',
        }),
      ];
    if (isNew)
      base.push(yes('hasReferences', '¿Dispone de renders, imágenes o referencias visuales?'));
    if (isNew && !v.hasReferences) return base;
    const mandatory = !isNew || v.hasReferences === 'No';
    return [
      ...base,
      ...(mandatory
        ? [f('construction', '¿Qué se desea construir?', { required: true, kind: 'textarea' })]
        : []),
      f('usage', mandatory ? 'Uso del proyecto' : 'Uso del espacio', { required: mandatory }),
      f('dimensions', mandatory ? 'Dimensiones estimadas' : 'Dimensiones aproximadas', {
        required: mandatory,
      }),
      f('technicalArea', mandatory ? 'Área aproximada' : 'Área estimada', { required: mandatory }),
      f('materials', mandatory ? 'Materiales previstos' : 'Materiales deseados', {
        required: mandatory,
      }),
      f('finishes', mandatory ? 'Tipo de acabado' : 'Acabados requeridos', { required: mandatory }),
      f('height', 'Altura (m)', {
        required: heightRequired(v),
        help: heightRequired(v)
          ? 'Obligatoria para proyectos de Arte Urbano.'
          : 'Diligencia este campo si aplica.',
      }),
      ...(mandatory
        ? [
            f('requirements', 'Requerimientos especiales', {
              required: true,
              kind: 'textarea',
              help: 'Si no hay requerimientos especiales, indícalo.',
            }),
          ]
        : []),
      f('installations', 'Instalaciones requeridas', {
        required: mandatory,
        kind: 'textarea',
        help: 'Eléctricas, hidrosanitarias, iluminación, aire acondicionado, redes especiales u otras. Indica si no aplica.',
      }),
      ...(mandatory
        ? [
            f('currentState', 'Estado actual del lugar', {
              kind: 'textarea',
              help: 'Describe las condiciones existentes, si aplica.',
            }),
          ]
        : []),
    ];
  }
  if (step === 'documentation') {
    if (v.requestType === 'modification')
      return [
        link('photosUrl', 'Fotografías y/o estudio patológico', false),
        link('changesUrl', 'Planos, renders o fotografías de los cambios realizados'),
      ];
    if (v.hasPlans === 'Sí')
      return [
        link('plansUrl', 'Enlace a la documentación del proyecto'),
        yes('hasQuantities', '¿Dispone de cantidades de obra?'),
        ...(v.hasQuantities === 'Sí'
          ? [link('quantitiesUrl', 'Enlace a las cantidades de obra')]
          : []),
        yes(
          'hasSpecs',
          '¿El proyecto cuenta con especificaciones técnicas, estudios o diseños complementarios?',
          'Estructural, eléctrico, hidrosanitario u otras disciplinas.',
        ),
        ...(v.hasSpecs === 'Sí'
          ? [link('specsUrl', 'Enlace a las especificaciones técnicas')]
          : []),
      ];
    return v.hasReferences === 'Sí'
      ? [link('referencesUrl', 'Enlace a renders, imágenes o referencias visuales')]
      : [link('photosUrl', 'Fotografías y/o estudio patológico, si existe', false)];
  }
  return [];
}
export function activeNames(v: FormValues): Set<FieldName> {
  const names = new Set<FieldName>([
    'document',
    'userId',
    'userName',
    'userDepartment',
    'email',
    'requestType',
    'confirmed',
  ]);
  getSteps(v).forEach((s) => getFields(s.id, v).forEach((field) => names.add(field.name)));
  if (v.requestType === 'new') {
    names.add('longitude');
    names.add('address');
  }
  if (v.requestType === 'modification') names.add('previousProject');
  return names;
}
export function cleanValues(v: FormValues, normalize = true): FormValues {
  const active = activeNames(v);
  return Object.fromEntries(
    Object.entries(v).map(([key, value]) => [
      key,
      active.has(key as FieldName)
        ? normalize && typeof value === 'string'
          ? value.trim()
          : value
        : emptyForm[key as FieldName],
    ]),
  ) as unknown as FormValues;
}
export function fieldSchema(field: FieldDefinition, v: FormValues): z.ZodType {
  if (field.name === 'latitude')
    return z
      .number({ error: 'Selecciona la ubicación de la intervención en el mapa.' })
      .min(-90)
      .max(90)
      .refine(
        () => v.longitude !== null && v.longitude >= -180 && v.longitude <= 180,
        'Ingresa una longitud válida.',
      );
  if (field.name === 'budget')
    return z
      .number({ error: 'Ingresa el límite presupuestal en pesos.' })
      .positive('Ingresa un valor mayor que cero.')
      .max(Number.MAX_SAFE_INTEGER, 'El valor ingresado es demasiado alto.');
  if (field.kind === 'multi')
    return z.array(z.enum(projectTypes)).min(1, 'Selecciona al menos un tipo de proyecto.');
  let schema = z.string().trim().max(32000, 'El máximo permitido es 32000 caracteres.');
  if (field.required)
    schema = schema.min(
      1,
      field.name === 'projectName'
        ? 'Ingresa el nombre del proyecto.'
        : 'Completa este campo para continuar.',
    );
  if (field.name === 'document')
    return schema.regex(/^\d{5,15}$/, 'Ingresa una cédula válida de 5 a 15 dígitos.');
  if (field.name === 'email') return schema.max(254).email('Ingresa un correo electrónico válido.');
  if (field.name === 'userName')
    return schema
      .max(200)
      .refine((t) => [...t].every((c) => c.charCodeAt(0) >= 32), 'Ingresa un nombre válido.');
  if (field.minWords)
    return schema.refine(
      (t) => countWords(t) >= field.minWords!,
      `Describe ${field.name === 'scope' ? 'el alcance' : 'la modificación'} con mínimo ${field.minWords} palabras.`,
    );
  if (field.kind === 'url')
    return schema.refine((t) => {
      if (!t && !field.required) return true;
      try {
        const u = new URL(t);
        return (
          ['https:', 'http:'].includes(u.protocol) &&
          !u.username &&
          !u.password &&
          u.hostname.includes('.')
        );
      } catch {
        return false;
      }
    }, 'Ingresa un enlace válido (https://…).');
  if (field.name === 'height' || (field.name === 'area' && v.areaMode === 'm²'))
    return schema.refine(
      (t) =>
        (!t && !field.required) || (/^\d+(?:[.,]\d+)?$/.test(t) && Number(t.replace(',', '.')) > 0),
      'Ingresa un número mayor que cero.',
    );
  if (field.kind === 'yesno')
    return z.enum(['Sí', 'No'], { error: 'Selecciona Sí o No para continuar.' });
  if (field.options)
    return schema.refine(
      (t) => (!t && !field.required) || field.options!.includes(t),
      'Selecciona una de las opciones disponibles.',
    );
  return schema;
}
export function validateStep(step: StepId, v: FormValues): Partial<Record<FieldName, string>> {
  const errors: Partial<Record<FieldName, string>> = {};
  for (const field of getFields(step, v)) {
    const result = fieldSchema(field, v).safeParse(v[field.name]);
    if (!result.success) errors[field.name] = result.error.issues[0].message;
  }
  if (
    step === 'project' &&
    v.requestType === 'modification' &&
    (!v.previousProject ||
      v.previousProject.id !== v.projectId ||
      (Boolean(v.userId) && v.previousProject.userId !== v.userId))
  )
    errors.projectId = 'Selecciona un proyecto asociado a tu identificación.';
  if (step === 'send' && !v.confirmed)
    errors.confirmed = 'Confirma la información y los permisos de los enlaces para enviar.';
  return errors;
}
export function buildPayload(input: FormValues, idempotencyKey: string): RequestPayload {
  const v = cleanValues(input);
  const invalid = getSteps(v).flatMap((step) => Object.values(validateStep(step.id, v)));
  if (invalid.length) throw new Error(invalid[0]);
  const pick = <K extends FieldName>(names: K[]) =>
    Object.fromEntries(
      names.filter((n) => v[n] !== '' && v[n] !== null).map((n) => [n, v[n]]),
    ) as Pick<FormValues, K>;
  return {
    applicant: {
      id: v.userId,
      document: v.document,
      name: v.userName,
      email: v.email,
      department: v.userDepartment,
    },
    request:
      v.requestType === 'new'
        ? {
            kind: 'new',
            project: {
              name: v.projectName,
              department: v.department,
              types: v.types,
              otherType: v.otherType || undefined,
              location: {
                latitude: v.latitude!,
                longitude: v.longitude!,
                address: v.address || undefined,
              },
              area: v.area || undefined,
              areaMode: v.areaMode || undefined,
              priority: v.priority as 'Alta' | 'Media' | 'Baja',
              scope: v.scope,
            },
          }
        : {
            kind: 'modification',
            projectId: v.projectId,
            reason: v.reason,
            otherReason: v.otherReason || undefined,
            changes: v.changes || undefined,
            budget: v.budget ?? undefined,
            dispensable: v.dispensable || undefined,
            contractChanged: v.contractChanged === 'Sí',
            fundingChanged: v.fundingChanged === 'Sí',
          },
    procurement: pick(['contract', 'funding', 'otherFunding']),
    technical: pick([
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
    ]),
    documentation: pick([
      'plansUrl',
      'referencesUrl',
      'quantitiesUrl',
      'specsUrl',
      'photosUrl',
      'changesUrl',
    ]),
    metadata: {
      schemaVersion: 1,
      confirmed: true,
      submittedAt: new Date().toISOString(),
      idempotencyKey,
    },
  };
}
