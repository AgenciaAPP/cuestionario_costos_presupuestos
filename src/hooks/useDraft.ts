import { useCallback, useEffect, useRef, useState } from 'react';
import { cleanValues } from '../domain/flow';
import {
  emptyForm,
  type Draft,
  type FormValues,
  type RequestPayload,
  type StepId,
} from '../domain/model';
import {
  clearTabDraft,
  DRAFT_KEY,
  draftRevision,
  draftStorage,
  loadTabDraft,
  sameDraftContent,
  saveTabDraft,
} from '../services/draft';

type Conflict = { revision: string | null; pending: boolean };

function sharedDraft() {
  try {
    return draftStorage.load();
  } catch {
    return null;
  }
}

export function loadInitialDraft() {
  let shared: Draft | null = null;
  let tab: ReturnType<typeof loadTabDraft> = null;
  let error = '';
  try {
    shared = draftStorage.load();
  } catch {
    error = 'No pudimos restaurar el borrador compartido de este navegador.';
  }
  try {
    tab = loadTabDraft();
  } catch {
    error ||= 'No pudimos restaurar la copia de esta pestaña.';
  }
  return { draft: tab?.draft ?? shared, base: tab ? tab.base : draftRevision(shared), error };
}

export function useDraft(
  values: FormValues,
  step: StepId,
  enabled: boolean,
  idempotencyKey: string,
  baseRevision: string | null,
  pendingPayload?: RequestPayload,
) {
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const base = useRef(baseRevision);
  const latest = useRef({ values, step, idempotencyKey, pendingPayload, enabled });
  latest.current = { values, step, idempotencyKey, pendingPayload, enabled };
  const tabOnly = !navigator.locks;

  const current = useCallback((pending?: RequestPayload | null): Draft => {
    const { values, step, idempotencyKey, pendingPayload } = latest.current;
    return {
      version: 1,
      values: cleanValues(values),
      step,
      idempotencyKey,
      pendingPayload: pending === undefined ? pendingPayload : (pending ?? undefined),
      savedAt: new Date().toISOString(),
    };
  }, []);

  const detectConflict = useCallback(
    (shared: Draft | null) => {
      saveTabDraft(current(), base.current);
      setConflict({ revision: draftRevision(shared), pending: Boolean(shared?.pendingPayload) });
    },
    [current],
  );

  const persist = useCallback(
    async (pending?: RequestPayload | null, overwrite?: Conflict, automatic = false) => {
      const save = () => {
        if (automatic && !latest.current.enabled) return false;
        const next = current(pending);
        if (tabOnly) {
          saveTabDraft(next, base.current);
        } else {
          const shared = sharedDraft();
          const revision = draftRevision(shared);
          if (
            revision !== (overwrite ? overwrite.revision : base.current) ||
            (overwrite && shared?.pendingPayload)
          ) {
            detectConflict(shared);
            return false;
          }
          if (
            !sameDraftContent(next, shared) &&
            (next.pendingPayload || JSON.stringify(next.values) !== JSON.stringify(emptyForm))
          ) {
            next.revision = crypto.randomUUID();
            draftStorage.save(next);
            base.current = next.revision;
          } else {
            base.current = revision;
          }
          // The shared copy is current. An unavailable tab store must not prevent submission.
          try {
            clearTabDraft();
          } catch {
            /* shared draft remains available */
          }
        }
        setConflict(null);
        setStatus('saved');
        return true;
      };
      try {
        return tabOnly ? save() : await navigator.locks.request(DRAFT_KEY, save);
      } catch {
        setStatus('error');
        return false;
      }
    },
    [current, detectConflict, tabOnly],
  );

  useEffect(() => {
    if (enabled) void persist(undefined, undefined, true);
  }, [values, step, enabled, idempotencyKey, pendingPayload, persist]);

  useEffect(() => {
    if (!enabled) return;
    const onStorage = (event: StorageEvent) => {
      if (tabOnly || (event.key !== DRAFT_KEY && event.key !== null) || !latest.current.enabled)
        return;
      const shared = sharedDraft();
      if (draftRevision(shared) === base.current) return;
      try {
        detectConflict(shared);
      } catch {
        setStatus('error');
      }
    };
    const onHide = () => {
      if (!latest.current.enabled) return;
      try {
        const next = current();
        const shared = sharedDraft();
        if (tabOnly || draftRevision(shared) !== base.current || !sameDraftContent(next, shared))
          saveTabDraft(next, base.current);
      } catch {
        /* page is closing */
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', onHide);
    };
  }, [current, detectConflict, enabled, tabOnly]);

  const adoptShared = () => {
    const shared = sharedDraft();
    clearTabDraft();
    base.current = draftRevision(shared);
    setConflict(null);
    return shared;
  };

  const remove = async (afterConfirmation = false) => {
    const clear = () => {
      if (!tabOnly) {
        const shared = sharedDraft();
        if (draftRevision(shared) !== base.current) {
          if (!afterConfirmation) {
            detectConflict(shared);
            return false;
          }
        } else {
          draftStorage.remove();
          base.current = null;
        }
      }
      clearTabDraft();
      return true;
    };
    return tabOnly ? clear() : navigator.locks.request(DRAFT_KEY, clear);
  };

  return { status, tabOnly, conflict, save: persist, adoptShared, remove };
}
