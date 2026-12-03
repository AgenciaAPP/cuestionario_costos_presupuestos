import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { costService } from './api';
import { DRAFT_KEY, draftStorage } from './draft';
import { emptyForm, type Draft } from '../domain/model';
import { buildPayload } from '../domain/flow';
import { projects, users } from './fixtures';
const memory = new Map<string, string>();
beforeEach(() => {
  memory.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        url === '/api/projects'
          ? []
          : url === '/api/session'
            ? { ready: true }
            : {
                reference: '202601',
                date: new Date().toISOString(),
                projectName: 'Proyecto',
                emailStatus: 'pending',
              },
    })),
  );
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => memory.set(key, value),
    removeItem: (key: string) => memory.delete(key),
  });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('Borradores y servicios', () => {
  it('un formulario vacío no sobrescribe un borrador con información', () => {
    const draft: Draft = {
      version: 1,
      values: { ...emptyForm, document: '001234567', userName: 'Persona' },
      step: 'identity',
      savedAt: new Date().toISOString(),
      idempotencyKey: crypto.randomUUID(),
    };
    draftStorage.save(draft);
    draftStorage.save({ ...draft, values: emptyForm });
    expect(draftStorage.load()).toEqual(draft);
  });
  it('guarda y restaura el paso y sus valores con versión', async () => {
    const draft: Draft = {
      version: 1,
      values: {
        ...emptyForm,
        document: users[0].document,
        requestType: 'new',
        projectName: 'Parque barrial',
      },
      step: 'project',
      savedAt: new Date().toISOString(),
    };
    await costService.saveDraft(draft);
    expect(draftStorage.load()).toEqual(draft);
    draftStorage.remove();
    expect(draftStorage.load()).toBeNull();
  });
  it('rechaza borrador corrupto o con tipos inválidos', () => {
    memory.set(DRAFT_KEY, '{no es json}');
    expect(() => draftStorage.load()).toThrow();
    memory.set(
      DRAFT_KEY,
      JSON.stringify({
        version: 1,
        values: { ...emptyForm, types: null },
        step: 'identity',
        savedAt: new Date().toISOString(),
      }),
    );
    expect(() => draftStorage.load()).toThrow();
  });
  it('propaga errores de almacenamiento para mostrarlos en la interfaz', async () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('Storage disabled');
      },
    });
    await expect(
      costService.saveDraft({
        version: 1,
        values: emptyForm,
        step: 'identity',
        savedAt: new Date().toISOString(),
      }),
    ).rejects.toThrow();
  });
  it('no es posible generar dos envíos para la misma clave de idempotencia', async () => {
    const values = {
      ...emptyForm,
      document: users[0].document,
      userId: users[0].id,
      userName: users[0].name,
      userDepartment: users[0].department,
      email: users[0].email,
      requestType: 'modification' as const,
      projectId: projects[0].id,
      previousProject: projects[0],
      reason: 'Superó el límite presupuestal',
      contractChanged: 'No' as const,
      fundingChanged: 'No' as const,
      budget: 1000000,
      dispensable: 'Mobiliario',
      confirmed: true,
    };
    const payload = buildPayload(values, 'double-submit-test');
    const first = costService.submitCostRequest(payload);
    const second = costService.submitCostRequest(payload);
    expect(first).toBe(second);
    await vi.runAllTimersAsync();
    expect(await first).toEqual(await second);
    expect((await first).reference).toMatch(/^\d{6,}$/);
  });
  it('usuarios no encontrados y usuarios sin proyectos tienen estados vacíos deterministas', async () => {
    const user = costService.getUserByDocument('999999999');
    const list = costService.getProjectsByUser(users[1].id);
    await vi.runAllTimersAsync();
    expect(await user).toBeNull();
    expect(await list).toEqual([]);
  });
});
