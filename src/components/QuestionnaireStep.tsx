import { lazy, Suspense, useEffect, useState } from 'react';
import { Check, Clock3, Files } from 'lucide-react';
import { useFormContext, useWatch } from 'react-hook-form';
import { getFields } from '../domain/flow';
import type { FormValues, Priority, StepId } from '../domain/model';
import { costService } from '../services/api';
import { Banner, Field, Skeleton } from './Fields';
const LocationPicker = lazy(() => import('./LocationPicker'));
function QueuePosition({ priority }: { priority: Priority }) {
  const [state, setState] = useState<{ position?: number; error?: boolean }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState({});
    void costService
      .getQueuePosition(priority)
      .then((position) => {
        if (!cancelled) setState({ position });
      })
      .catch(() => {
        if (!cancelled) setState({ error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [priority, attempt]);
  if (state.error)
    return (
      <Banner warning>
        No pudimos consultar la cola. Puedes continuar.{' '}
        <button className="text-button" type="button" onClick={() => setAttempt((a) => a + 1)}>
          Reintentar
        </button>
      </Banner>
    );
  if (!state.position) return <Skeleton />;
  return (
    <div className="queue-card" role="status">
      <span className="queue-icon">
        <Clock3 size={22} />
      </span>
      <div>
        <strong>Posición estimada en cola: {state.position}</strong>
        <p>
          Esta posición es informativa y puede variar según las solicitudes activas del Equipo de
          Costos.
        </p>
      </div>
      <span className="queue-number">{String(state.position).padStart(2, '0')}</span>
    </div>
  );
}
function DocumentationChecklist({ name }: { name: string }) {
  const groups =
    name === 'plansUrl'
      ? ['DWG', 'PDF']
      : name === 'quantitiesUrl'
        ? ['Documentos de cantidades']
        : name === 'referencesUrl'
          ? ['Referencias visuales']
          : [];
  const items =
    name === 'plansUrl'
      ? ['Planta arquitectónica', 'Alzados / Fachadas', 'Cortes', 'Detalles constructivos']
      : name === 'quantitiesUrl'
        ? ['Excel', 'PDF', 'Base de cantidades']
        : ['Renders', 'Imágenes', 'Fotografías', 'Referencias similares'];
  return (
    groups.length > 0 && (
      <div className="document-checklists">
        {groups.map((group) => (
          <div key={group}>
            <strong>
              <Files size={17} />
              {group}
            </strong>
            <ul>
              {items.map((item) => (
                <li key={item}>
                  <Check size={14} />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    )
  );
}
export function QuestionnaireStep({ step }: { step: StepId }) {
  const { control } = useFormContext<FormValues>();
  const values = useWatch({ control }) as FormValues;
  const mandatoryTechnical =
    step === 'technical' &&
    (values.requestType === 'modification' ||
      (values.hasPlans === 'No' && values.hasReferences === 'No'));
  return (
    <>
      {mandatoryTechnical && (
        <Banner>
          <strong>Descripción técnica obligatoria</strong>
          <p>
            {values.requestType === 'modification'
              ? 'Describe las características actualizadas para identificar el alcance de los nuevos diseños.'
              : 'Al no contar con planos ni referencias visuales, necesitamos una descripción detallada para estructurar el presupuesto.'}
          </p>
        </Banner>
      )}
      {getFields(step, values).map((field) => (
        <div className="field-block" key={field.name}>
          {field.kind === 'location' ? (
            <Suspense fallback={<Skeleton />}>
              <LocationPicker />
            </Suspense>
          ) : (
            <Field field={field} />
          )}
          {field.name === 'priority' && values.priority && (
            <QueuePosition priority={values.priority} />
          )}
          {field.name === 'hasQuantities' && values.hasQuantities === 'No' && (
            <Banner warning>
              Las cantidades deberán estimarse mediante mediciones realizadas a partir de los
              planos. Estas cantidades deberán ser revisadas y aprobadas por el equipo de diseño.
            </Banner>
          )}
          {field.kind === 'url' && <DocumentationChecklist name={field.name} />}
        </div>
      ))}
    </>
  );
}
