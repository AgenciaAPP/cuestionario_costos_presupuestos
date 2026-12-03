export const departments = [
  'Dirección General',
  'Dirección Administrativa/Financiera',
  'Subdirección Inmobiliaria',
  'Subdirección Paisaje y Patrimonio',
  'Subdirección de Alianzas Público-Privadas',
] as const;
export const projectTypes = [
  'Elaboración de presupuesto de obra',
  'Arte Urbano',
  'Actualización de presupuesto existente',
  'Verificación o revisión de presupuesto elaborado por terceros',
  'Elaboración de Análisis de Precios Unitarios (APU)',
  'Elaboración de presupuesto de interventoría',
  'Elaboración de presupuesto de consultoría (Estudios y Diseños)',
  'Estimación presupuestal preliminar',
  'Concepto técnico en costos y presupuestos',
  'Otro',
] as const;
export const contracts = [
  'Prestación de Servicios',
  'Administración Delegada',
  'Concurso de Méritos',
  'Licitación de Obra Pública',
] as const;
export const fundingSources = ['Distrito', 'Propios (Agencia APP)', 'Otro'] as const;
export const reasons = [
  'Superó el límite presupuestal',
  'Modificaciones en los diseños',
  'Otro',
] as const;
export type Priority = 'Alta' | 'Media' | 'Baja';
export type YesNo = '' | 'Sí' | 'No';
export interface User {
  id: string;
  document: string;
  name: string;
  email: string;
  department: string;
}
export interface Project {
  id: string;
  userId: string;
  name: string;
  lastSubmitted: string;
  status: string;
  department: string;
  types: string[];
  priority: Priority;
}
export interface Location {
  address?: string;
  latitude: number;
  longitude: number;
}
export interface FormValues {
  document: string;
  userId: string;
  userName: string;
  userDepartment: string;
  email: string;
  requestType: '' | 'new' | 'modification';
  projectName: string;
  department: string;
  types: string[];
  otherType: string;
  latitude: number | null;
  longitude: number | null;
  address: string;
  areaMode: '' | 'm²' | 'Global';
  area: string;
  priority: Priority | '';
  contract: string;
  funding: string;
  otherFunding: string;
  scope: string;
  hasPlans: YesNo;
  hasReferences: YesNo;
  system: string;
  systemDetails: string;
  materials: string;
  finishes: string;
  atHeight: YesNo;
  height: string;
  requirements: string;
  construction: string;
  technicalArea: string;
  dimensions: string;
  usage: string;
  installations: string;
  currentState: string;
  plansUrl: string;
  referencesUrl: string;
  hasQuantities: YesNo;
  quantitiesUrl: string;
  hasSpecs: YesNo;
  specsUrl: string;
  photosUrl: string;
  previousProject: Project | null;
  projectId: string;
  reason: string;
  otherReason: string;
  contractChanged: YesNo;
  fundingChanged: YesNo;
  budget: number | null;
  dispensable: string;
  changes: string;
  changesUrl: string;
  confirmed: boolean;
}
export const emptyForm: FormValues = {
  document: '',
  userId: '',
  userName: '',
  userDepartment: '',
  email: '',
  requestType: '',
  projectName: '',
  department: '',
  types: [],
  otherType: '',
  latitude: null,
  longitude: null,
  address: '',
  areaMode: '',
  area: '',
  priority: '',
  contract: '',
  funding: '',
  otherFunding: '',
  scope: '',
  hasPlans: '',
  hasReferences: '',
  system: '',
  systemDetails: '',
  materials: '',
  finishes: '',
  atHeight: '',
  height: '',
  requirements: '',
  construction: '',
  technicalArea: '',
  dimensions: '',
  usage: '',
  installations: '',
  currentState: '',
  plansUrl: '',
  referencesUrl: '',
  hasQuantities: '',
  quantitiesUrl: '',
  hasSpecs: '',
  specsUrl: '',
  photosUrl: '',
  previousProject: null,
  projectId: '',
  reason: '',
  otherReason: '',
  contractChanged: '',
  fundingChanged: '',
  budget: null,
  dispensable: '',
  changes: '',
  changesUrl: '',
  confirmed: false,
};
export type FieldName = keyof FormValues;
export type StepId =
  | 'identity'
  | 'project'
  | 'location'
  | 'resources'
  | 'changes'
  | 'technical'
  | 'documentation'
  | 'review'
  | 'send';
export interface Step {
  id: StepId;
  title: string;
  description: string;
}
export interface Draft {
  revision?: string;
  idempotencyKey?: string;
  pendingPayload?: RequestPayload;
  version: 1;
  values: FormValues;
  step: StepId;
  savedAt: string;
}
export interface RequestPayload {
  applicant: User;
  request:
    | {
        kind: 'new';
        project: {
          name: string;
          department: string;
          types: string[];
          otherType?: string;
          location: Location;
          area?: string;
          areaMode?: string;
          priority: Priority;
          scope: string;
        };
      }
    | {
        kind: 'modification';
        projectId: string;
        reason: string;
        otherReason?: string;
        changes?: string;
        budget?: number;
        dispensable?: string;
        contractChanged: boolean;
        fundingChanged: boolean;
      };
  procurement: { contract?: string; funding?: string; otherFunding?: string };
  technical: Partial<
    Pick<
      FormValues,
      | 'hasPlans'
      | 'hasReferences'
      | 'system'
      | 'systemDetails'
      | 'materials'
      | 'finishes'
      | 'atHeight'
      | 'height'
      | 'requirements'
      | 'construction'
      | 'technicalArea'
      | 'dimensions'
      | 'usage'
      | 'installations'
      | 'currentState'
      | 'hasQuantities'
      | 'hasSpecs'
    >
  >;
  documentation: Partial<
    Pick<
      FormValues,
      'plansUrl' | 'referencesUrl' | 'quantitiesUrl' | 'specsUrl' | 'photosUrl' | 'changesUrl'
    >
  >;
  metadata: { schemaVersion: 1; confirmed: true; submittedAt: string; idempotencyKey: string };
}
export interface Receipt {
  emailStatus?: 'pending' | 'sending' | 'sent' | 'failed';
  reference: string;
  date: string;
  projectName: string;
  priority?: Priority;
  queuePosition?: number;
}
