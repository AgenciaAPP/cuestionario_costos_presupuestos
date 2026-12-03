import { useEffect, useRef, useState } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileCheck2,
  Fingerprint,
  LoaderCircle,
  Save,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { AppShell } from './components/AppShell';
import { Dialog } from './components/Dialog';
import { Banner } from './components/Fields';
import { IdentityStep } from './components/IdentityStep';
import { ProjectStep } from './components/ProjectStep';
import { QuestionnaireStep } from './components/QuestionnaireStep';
import { Review } from './components/Review';
import { Success } from './components/Success';
import { activeNames, buildPayload, cleanValues, getSteps, validateStep } from './domain/flow';
import {
  emptyForm,
  type Draft,
  type FieldName,
  type FormValues,
  type Receipt,
  type RequestPayload,
  type StepId,
} from './domain/model';
import { loadInitialDraft, useDraft } from './hooks/useDraft';
import { ApiError, costService } from './services/api';
function initialStep(draft: Draft | null): StepId {
  if (!draft) return 'identity';
  const steps = getSteps(draft.values);
  const requested = steps.findIndex((s) => s.id === draft.step);
  const firstInvalid = steps.findIndex(
    (s) => Object.keys(validateStep(s.id, draft.values)).length > 0,
  );
  return steps[Math.max(0, Math.min(requested, firstInvalid < 0 ? requested : firstInvalid))].id;
}
function stepsBefore(draft: Draft | null) {
  if (!draft) return [];
  const steps = getSteps(draft.values);
  return steps
    .slice(
      0,
      steps.findIndex((s) => s.id === initialStep(draft)),
    )
    .map((s) => s.id);
}
const headings: Record<StepId, { title: string; description: string }> = {
  identity: {
    title: 'Primero, tus datos',
    description: 'Información de quien diligencia el cuestionario.',
  },
  project: {
    title: 'Cuéntanos sobre tu proyecto',
    description: 'Cada proyecto tiene su propio camino. Empecemos por el tuyo.',
  },
  location: {
    title: 'Ubicación y características',
    description: 'Define dónde se realizará la intervención y su prioridad.',
  },
  resources: {
    title: 'Las bases de tu solicitud',
    description: 'Indica cómo se contratará, financiará y desarrollará el proyecto.',
  },
  changes: {
    title: '¿Qué ha cambiado?',
    description: 'Actualiza la información necesaria para revisar el presupuesto.',
  },
  technical: {
    title: 'El detalle hace la diferencia',
    description: 'Describe las características técnicas de la intervención.',
  },
  documentation: {
    title: 'Los soportes de tu proyecto',
    description: 'Comparte los enlaces a la documentación disponible.',
  },
  review: {
    title: 'Revisa tu solicitud',
    description: 'Verifica que los datos reflejen lo que necesita tu proyecto.',
  },
  send: {
    title: 'Un último paso',
    description: 'Confirma la información para registrar tu solicitud.',
  },
};
export function App() {
  const [initial] = useState(loadInitialDraft);
  const form = useForm<FormValues>({
    defaultValues: initial.draft ? { ...initial.draft.values, confirmed: false } : emptyForm,
  });
  const { control, getValues, reset, setValue, setError, clearErrors } = form;
  const values = useWatch({ control }) as FormValues;
  const [step, setStep] = useState<StepId>(() => initialStep(initial.draft));
  const [completed, setCompleted] = useState<StepId[]>(() => stepsBefore(initial.draft));
  const [notice, setNotice] = useState(
    initial.error ||
      (initial.draft ? 'Retomamos donde ibas. Tu borrador se restauró correctamente.' : ''),
  );
  const [discard, setDiscard] = useState(false);
  const [welcome, setWelcome] = useState(true);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const lock = useRef(false);
  const idempotencyKey = useRef(initial.draft?.idempotencyKey ?? crypto.randomUUID());
  const [pendingPayload, setPendingPayload] = useState<RequestPayload | undefined>(
    initial.draft?.pendingPayload,
  );
  const previous = useRef(values);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const welcomeButtonRef = useRef<HTMLButtonElement>(null);
  const steps = getSteps(values);
  const index = steps.findIndex((s) => s.id === step);
  const draft = useDraft(
    values,
    step,
    !receipt && !submitting,
    idempotencyKey.current,
    initial.base,
    pendingPayload,
  );

  useEffect(() => {
    let next = { ...values };
    const old = previous.current;
    if (old.requestType !== values.requestType)
      next = {
        ...emptyForm,
        document: values.document,
        userId: values.userId,
        userName: values.userName,
        userDepartment: values.userDepartment,
        email: values.email,
        requestType: values.requestType,
      };
    else if (old.reason !== values.reason)
      next = {
        ...next,
        changes: '',
        budget: null,
        dispensable: '',
        otherReason: '',
        confirmed: false,
      };
    if (old.projectId !== values.projectId) next = { ...next, confirmed: false };
    next = cleanValues(next, false);
    previous.current = next;
    const active = activeNames(next);
    const inactiveErrors = (Object.keys(form.formState.errors) as FieldName[]).filter(
      (name) => !active.has(name),
    );
    if (inactiveErrors.length) clearErrors(inactiveErrors);
    if (JSON.stringify(next) !== JSON.stringify(values))
      reset(next, { keepErrors: true, keepDirty: true });
    if (!getSteps(next).some((s) => s.id === step)) setStep('project');
  }, [values, reset, clearErrors, form.formState.errors, step]);

  const navigate = (target: StepId) => {
    if (pendingPayload) return;
    setStep(target);
    setValue('confirmed', false);
    setSubmitError('');
    window.requestAnimationFrame(() => {
      titleRef.current?.focus();
      titleRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  };
  const validate = (id: StepId) => {
    clearErrors();
    const errors = validateStep(id, getValues());
    for (const [name, message] of Object.entries(errors))
      setError(name as FieldName, { type: 'manual', message });
    const first = Object.keys(errors)[0];
    if (first)
      window.setTimeout(() => {
        const container = document.querySelector(`[data-field="${first}"]`);
        container?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        container
          ?.querySelector<HTMLElement>('input, select, textarea, button')
          ?.focus({ preventScroll: true });
      }, 30);
    return !first;
  };
  const continueStep = () => {
    if (!validate(step)) return;
    setCompleted((current) => [...new Set([...current, step])]);
    navigate(steps[index + 1].id);
  };
  const submit = async () => {
    if (lock.current || receipt) return;
    for (const current of steps) {
      if (Object.keys(validateStep(current.id, getValues())).length) {
        setStep(current.id);
        validate(current.id);
        return;
      }
    }
    lock.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      const payload = pendingPayload ?? buildPayload(getValues(), idempotencyKey.current);
      if (!(await draft.save(payload))) {
        setSubmitError(
          'No se pudo guardar el envío. Revisa el estado del borrador antes de continuar.',
        );
        return;
      }
      setPendingPayload(payload);
      const result = await costService.submitCostRequest(payload);
      setReceipt(result);
      try {
        await draft.remove(true);
      } catch {
        setNotice(
          'La solicitud se registró, pero no pudimos eliminar el borrador local. Descártalo cuando el navegador permita el almacenamiento.',
        );
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch (error) {
      if (error instanceof ApiError && [409, 422].includes(error.status)) {
        setPendingPayload(undefined);
        await draft.save(null);
        if (error.status === 409) {
          setNotice(
            error.existingReceipt
              ? `Radicado existente: ${error.existingReceipt.reference}. Las respuestas de esta pestaña se conservan para revisión.`
              : 'Las respuestas y la clave de envío se conservan. Puedes volver a revisarlas.',
          );
        }
      }
      setSubmitError(
        error instanceof Error
          ? error.message
          : 'No pudimos enviar la solicitud. Tu información se conserva; intenta nuevamente.',
      );
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  };
  const restoreDraft = (next: Draft | null) => {
    const nextValues = next ? { ...next.values, confirmed: false } : emptyForm;
    previous.current = nextValues;
    idempotencyKey.current = next?.idempotencyKey ?? crypto.randomUUID();
    reset(nextValues);
    setStep(initialStep(next));
    setCompleted(stepsBefore(next));
    setReceipt(null);
    setPendingPayload(next?.pendingPayload);
    setDiscard(false);
    setSubmitError('');
  };
  const startNew = async () => {
    try {
      if (!receipt && !(await draft.remove())) {
        setDiscard(false);
        return;
      }
    } catch {
      setNotice('No se pudo eliminar el borrador guardado. Revisa los permisos del navegador.');
      return;
    }
    restoreDraft(null);
    setNotice('');
  };
  return (
    <FormProvider {...form}>
      <AppShell
        steps={steps}
        step={step}
        completed={completed}
        onNavigate={(target) => {
          if (!submitting) navigate(target);
        }}
        saveStatus={draft.status}
        onDiscard={() => {
          if (!submitting && !pendingPayload) setDiscard(true);
        }}
        success={Boolean(receipt)}
      >
        {notice && (
          <div className="notice" role="status">
            {notice}
            <button type="button" aria-label="Cerrar aviso" onClick={() => setNotice('')}>
              ×
            </button>
          </div>
        )}
        {!receipt && draft.tabOnly && (
          <Banner>
            El borrador se guarda solo en esta pestaña. Puedes recuperarlo al recargar aquí.
          </Banner>
        )}
        {!receipt && draft.conflict && (
          <Banner warning>
            <strong>El borrador compartido cambió en otra pestaña.</strong>
            <p role="status">
              Tus respuestas se conservan en esta pestaña. Elige qué versión quieres usar.
            </p>
            <div className="dialog-actions">
              <button
                type="button"
                className="button secondary"
                disabled={submitting}
                onClick={() => {
                  try {
                    restoreDraft(draft.adoptShared());
                    setNotice(
                      'Cargaste el borrador compartido y reemplazaste las respuestas de esta pestaña.',
                    );
                  } catch {
                    setNotice('No pudimos cargar el borrador compartido.');
                  }
                }}
              >
                Cargar borrador compartido
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={submitting || draft.conflict.pending}
                onClick={() => {
                  if (draft.conflict) void draft.save(undefined, draft.conflict);
                }}
              >
                Reemplazar con mis respuestas
              </button>
            </div>
            {draft.conflict.pending && (
              <p>
                El borrador compartido tiene un envío pendiente. Cárgalo para recuperar ese envío.
              </p>
            )}
          </Banner>
        )}
        {receipt ? (
          <Success receipt={receipt} values={cleanValues(values)} onNew={startNew} />
        ) : (
          <form
            className="form-card"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (step === 'send') void submit();
              else continueStep();
            }}
          >
            <div className="card-header">
              <div className="step-heading-icon">
                {step === 'identity' ? (
                  <Fingerprint size={24} />
                ) : step === 'send' ? (
                  <Send size={22} />
                ) : (
                  <FileCheck2 size={23} />
                )}
              </div>
              <div>
                <div className="step-eyebrow">
                  PASO {String(index + 1).padStart(2, '0')}{' '}
                  <span>/ {String(steps.length).padStart(2, '0')}</span>
                </div>
                <h2 ref={titleRef} tabIndex={-1}>
                  {headings[step].title}
                </h2>
                <p>{headings[step].description}</p>
              </div>
              <span className="required-note">* Campos obligatorios</span>
            </div>
            <div key={step} className="card-content step-enter">
              {step === 'identity' ? (
                <IdentityStep />
              ) : step === 'project' ? (
                <ProjectStep />
              ) : step === 'review' ? (
                <Review values={cleanValues(values)} onEdit={navigate} />
              ) : step === 'send' ? (
                <>
                  <div className="send-illustration">
                    <FileCheck2 size={36} />
                    <span>
                      <Check size={15} />
                    </span>
                  </div>
                  <h3 className="send-title">Tu proyecto está listo para enviarse</h3>
                  <p className="send-description">
                    El Equipo de Costos contará con la información necesaria para revisar tu
                    solicitud.
                  </p>
                  <div className="send-summary">
                    <span>Proyecto</span>
                    <strong>
                      {values.requestType === 'new'
                        ? values.projectName
                        : values.previousProject?.name}
                    </strong>
                    <span>Solicitante</span>
                    <strong>{values.userName}</strong>
                    <span>Correo de contacto</span>
                    <strong>{values.email}</strong>
                  </div>
                  <div className="confirmation-field" data-field="confirmed">
                    <label>
                      <input
                        type="checkbox"
                        {...form.register('confirmed')}
                        aria-invalid={Boolean(form.formState.errors.confirmed)}
                        aria-describedby="confirmation-error"
                      />
                      <span>
                        Confirmo que la información suministrada es correcta y que los enlaces
                        compartidos cuentan con los permisos necesarios para el Equipo de Costos.
                      </span>
                    </label>
                    <p id="confirmation-error" className="field-error" role="alert">
                      {form.formState.errors.confirmed?.message}
                    </p>
                  </div>
                  <Banner>
                    <strong>Recepción y radicación</strong>
                    <p>
                      El radicado se confirma cuando el servidor registra la solicitud. El correo al
                      Equipo de Costos puede quedar pendiente de envío.
                    </p>
                  </Banner>
                  {pendingPayload && (
                    <Banner>
                      Hay un envío pendiente de confirmación. Al reintentar se recuperará la misma
                      solicitud original; no se asignará otro radicado.
                    </Banner>
                  )}
                  {submitError && (
                    <p className="field-error" role="alert">
                      {submitError}
                    </p>
                  )}
                </>
              ) : (
                <QuestionnaireStep step={step} />
              )}
            </div>
            <div className="action-footer">
              <button
                className="button save-button"
                type="button"
                onClick={() => {
                  void draft.save().catch(() => undefined);
                }}
                disabled={submitting || draft.status === 'saving'}
              >
                <Save size={16} />
                <span>Guardar borrador</span>
              </button>
              <div className="navigation-buttons">
                {index > 0 && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={submitting || Boolean(pendingPayload)}
                    onClick={() => navigate(steps[index - 1].id)}
                  >
                    <ArrowLeft size={16} />
                    <span>Anterior</span>
                  </button>
                )}
                <button type="submit" className="button primary" disabled={submitting}>
                  {submitting ? (
                    <>
                      <LoaderCircle className="spin" size={17} />
                      Enviando…
                    </>
                  ) : (
                    <>
                      {step === 'send'
                        ? 'Enviar solicitud'
                        : steps[index + 1]?.id === 'review'
                          ? 'Revisar solicitud'
                          : step === 'review'
                            ? 'Confirmar y continuar'
                            : 'Continuar'}
                      {step === 'send' ? <Send size={16} /> : <ArrowRight size={16} />}
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
        {!receipt && (
          <div className="below-card">
            <ShieldCheck size={14} />
            <span>Tu progreso se guarda en este navegador. Puedes continuar más tarde.</span>
          </div>
        )}
        {welcome && (
          <Dialog
            title="Información importante antes de comenzar"
            onClose={() => setWelcome(false)}
            dismissible={false}
            descriptionId="welcome-description"
            initialFocusRef={welcomeButtonRef}
            returnFocusRef={titleRef}
          >
            <div id="welcome-description" className="welcome-description">
              <p>
                Bienvenido al formulario de Costos y Presupuestos de la Agencia APP de Medellín.
              </p>
              <p>
                Antes de comenzar, ten presente que todas las preguntas identificadas con un
                asterisco (<strong>*</strong>) son de carácter obligatorio y deben diligenciarse
                para poder enviar la encuesta correctamente.
              </p>
              <p>Por favor, revisa cuidadosamente tus respuestas antes de finalizar.</p>
            </div>
            <div className="dialog-actions">
              <button
                ref={welcomeButtonRef}
                className="button primary"
                type="button"
                onClick={() => setWelcome(false)}
              >
                Entendido, comenzar encuesta
              </button>
            </div>
          </Dialog>
        )}
        {discard && (
          <Dialog title="¿Descartar este borrador?" onClose={() => setDiscard(false)}>
            <p>
              Se eliminará la información guardada en este navegador y comenzarás una nueva
              solicitud. Esta acción no se puede deshacer.
            </p>
            <div className="dialog-actions">
              <button className="button secondary" onClick={() => setDiscard(false)}>
                Conservar borrador
              </button>
              <button className="button danger" onClick={startNew}>
                Descartar borrador
              </button>
            </div>
          </Dialog>
        )}
      </AppShell>
    </FormProvider>
  );
}
