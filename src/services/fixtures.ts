import type { Priority, Project, User } from '../domain/model';
export const mockLatency = 550;
export const users: User[] = [
  {
    id: 'user-001',
    document: '0000001001',
    name: 'Mariana de Prueba',
    email: 'mariana@example.com',
    department: 'Subdirección Paisaje y Patrimonio',
  },
  {
    id: 'user-002',
    document: '0000001002',
    name: 'Santiago de Prueba',
    email: 'santiago@example.com',
    department: 'Subdirección Inmobiliaria',
  },
];
export const projects: Project[] = [
  {
    id: 'PR-2026-0184',
    userId: 'user-001',
    name: 'Recuperación del espacio público · Pasaje Junín',
    lastSubmitted: '2026-09-24T15:00:00Z',
    status: 'En revisión',
    department: 'Subdirección Paisaje y Patrimonio',
    types: ['Elaboración de presupuesto de obra'],
    priority: 'Media',
  },
  {
    id: 'PR-2026-0162',
    userId: 'user-001',
    name: 'Intervención de arte urbano · Corredor Ayacucho',
    lastSubmitted: '2026-09-18T15:00:00Z',
    status: 'Presupuesto entregado',
    department: 'Subdirección Paisaje y Patrimonio',
    types: ['Arte Urbano'],
    priority: 'Alta',
  },
];
export const queuePositions: Record<Priority, number> = { Alta: 4, Media: 9, Baja: 16 };
export const priorityDescriptions: Record<Priority, string> = {
  Alta: '2–3 días hábiles',
  Media: '4–8 días hábiles',
  Baja: 'Más de 8 días hábiles',
};
