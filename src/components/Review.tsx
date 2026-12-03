import { ClipboardCheck, MapPin, PencilLine } from 'lucide-react';
import { getFields, getSteps } from '../domain/flow';
import type { FormValues, StepId } from '../domain/model';
import { SafeLink } from './Fields';
export function Review({
  values,
  onEdit,
  readOnly = false,
}: {
  values: FormValues;
  onEdit: (step: StepId) => void;
  readOnly?: boolean;
}) {
  const steps = getSteps(values).filter((step) => !['review', 'send'].includes(step.id));
  return (
    <>
      <div className="review-intro">
        <ClipboardCheck size={21} />
        <p>
          {readOnly
            ? 'Esta es la información registrada en tu solicitud.'
            : 'Todo listo para una última mirada. Revisa la información antes de enviar tu solicitud.'}
        </p>
      </div>
      {steps.map((step) => (
        <section className="review-section" key={step.id}>
          <div className="review-heading">
            <h3>{step.id === 'identity' ? 'Solicitante' : step.title}</h3>
            {!readOnly && (
              <button type="button" className="text-button" onClick={() => onEdit(step.id)}>
                <PencilLine size={13} />
                Editar<span className="sr-only"> {step.title}</span>
              </button>
            )}
          </div>
          <dl>
            {getFields(step.id, values).map((field) => {
              const value = values[field.name];
              const display =
                field.name === 'requestType'
                  ? value === 'new'
                    ? 'Nueva solicitud'
                    : 'Modificación de solicitud anterior'
                  : field.name === 'projectId'
                    ? values.previousProject?.name
                    : field.name === 'budget' && typeof value === 'number'
                      ? new Intl.NumberFormat('es-CO', {
                          style: 'currency',
                          currency: 'COP',
                          maximumFractionDigits: 0,
                        }).format(value)
                      : Array.isArray(value)
                        ? value.join(' · ')
                        : String(value ?? '');
              return (
                <div key={field.name}>
                  <dt>{field.label}</dt>
                  <dd>
                    {field.kind === 'location' ? (
                      <span className="review-location">
                        <MapPin size={17} />
                        {values.latitude}, {values.longitude}
                        {values.address && <small>{values.address}</small>}
                      </span>
                    ) : field.kind === 'url' && typeof value === 'string' && value ? (
                      <SafeLink url={value} />
                    ) : (
                      display || <span className="muted">No especificado</span>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </>
  );
}
