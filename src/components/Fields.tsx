import {
  Check,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  Info,
  PencilLine,
  AlertCircle,
  Copy,
} from 'lucide-react';
import { useFormContext, useWatch } from 'react-hook-form';
import { countWords, type FieldDefinition } from '../domain/flow';
import type { FormValues, Priority } from '../domain/model';
import { priorityDescriptions } from '../services/fixtures';
import { useState, type ReactNode } from 'react';
import { COSTS_EMAIL } from '../domain/contact';

export function Banner({ children, warning = false }: { children: ReactNode; warning?: boolean }) {
  return (
    <div className={`banner ${warning ? 'warning' : ''}`}>
      <Info size={18} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}
export function AccessReminder({ id }: { id: string }) {
  const [copyStatus, setCopyStatus] = useState('');
  return (
    <div className="access-reminder" id={id}>
      <p>
        <Info size={16} aria-hidden="true" /> <strong>Importante:</strong> Antes de enviar la
        encuesta, asegúrate de compartir las carpetas o archivos de Google Drive con el correo{' '}
        <strong>
          <a href={`mailto:${COSTS_EMAIL}`}>{COSTS_EMAIL}</a>
        </strong>{' '}
        y otorgarle permisos de acceso para que el equipo de Costos y Presupuestos pueda consultar
        la información.
      </p>
      <button
        className="text-button"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(COSTS_EMAIL);
            setCopyStatus('Correo copiado.');
          } catch {
            setCopyStatus('No se pudo copiar. Selecciona el correo y cópialo manualmente.');
          }
        }}
      >
        <Copy size={14} aria-hidden="true" /> Copiar correo
      </button>
      <span className="copy-status" role="status">
        {copyStatus}
      </span>
      <p className="additional-contact">Contacto adicional: solicítalo al equipo de Costos y Presupuestos.</p>
    </div>
  );
}
export function Skeleton() {
  return (
    <div className="skeleton-group" role="status" aria-label="Cargando información">
      <div className="skeleton" />
      <div className="skeleton short" />
      <span className="sr-only">Cargando información…</span>
    </div>
  );
}

export function Field({ field }: { field: FieldDefinition }) {
  const {
    register,
    control,
    setValue,
    formState: { errors },
  } = useFormContext<FormValues>();
  const value = useWatch({ control, name: field.name });
  const error = errors[field.name]?.message;
  const id = `field-${field.name}`;
  const describedBy = `${id}-help${field.kind === 'url' ? ` ${id}-access` : ''}${error ? ` ${id}-error` : ''}`;
  const props = {
    id,
    'aria-invalid': Boolean(error),
    'aria-describedby': describedBy,
    'aria-required': Boolean(field.required),
  };
  const label = (
    <>
      {field.label}
      {field.required && (
        <span className="required" aria-hidden="true">
          {' '}
          *
        </span>
      )}
    </>
  );
  const choices = field.kind === 'yesno' ? ['Sí', 'No'] : (field.options ?? []);
  const group = ['choice', 'yesno', 'multi'].includes(field.kind ?? '');
  let input: ReactNode;
  if (group) {
    input = (
      <div
        className={`choices ${field.kind === 'multi' ? 'multi' : ''} ${field.kind === 'yesno' ? 'binary' : ''} ${field.name === 'requestType' ? 'request-choices' : ''}`}
      >
        {choices.map((option) => {
          const selected = Array.isArray(value) ? value.includes(option) : value === option;
          const request = field.name === 'requestType';
          const title = request
            ? option === 'new'
              ? 'Sí, es una nueva solicitud'
              : 'No, deseo modificar una solicitud anterior'
            : option;
          const subtitle = request
            ? option === 'new'
              ? 'Estructura el presupuesto de un nuevo proyecto.'
              : 'Actualiza un proyecto que ya has enviado.'
            : field.name === 'priority'
              ? priorityDescriptions[option as Priority]
              : undefined;
          return (
            <label key={option} className={`choice ${selected ? 'selected' : ''}`}>
              <input
                type={field.kind === 'multi' ? 'checkbox' : 'radio'}
                {...register(field.name)}
                value={option}
                aria-describedby={describedBy}
                aria-invalid={Boolean(error)}
              />
              {request && (
                <span className="choice-icon">
                  {option === 'new' ? <FilePlus2 size={23} /> : <PencilLine size={23} />}
                </span>
              )}
              <span className="choice-copy">
                <strong>{title}</strong>
                {subtitle && <small>{subtitle}</small>}
              </span>
              <span
                className={`selection-mark ${field.kind === 'multi' ? 'square' : ''}`}
                aria-hidden="true"
              >
                {selected && <Check size={12} strokeWidth={3} />}
              </span>
            </label>
          );
        })}
      </div>
    );
  } else if (field.kind === 'select') {
    input = (
      <select {...props} {...register(field.name)}>
        <option value="">Selecciona una opción</option>
        {choices.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    );
  } else if (field.kind === 'textarea') {
    const words = countWords(typeof value === 'string' ? value : '');
    input = (
      <>
        <textarea
          {...props}
          {...register(field.name)}
          rows={field.minWords ? 6 : 3}
          placeholder={field.placeholder ?? 'Escribe aquí la información del proyecto…'}
        />
        {field.minWords && (
          <div
            className={`word-counter ${words >= field.minWords ? 'complete' : ''}`}
            aria-live="polite"
          >
            <span>
              {words >= field.minWords ? (
                <>
                  <CheckCircle2 size={14} /> Mínimo de palabras alcanzado
                </>
              ) : (
                `Mínimo ${field.minWords} palabras`
              )}
            </span>
            <strong>
              {words} / {field.minWords} palabras
            </strong>
          </div>
        )}
      </>
    );
  } else if (field.kind === 'currency') {
    input = (
      <div className="currency-input">
        <span>$</span>
        <input
          {...props}
          name={field.name}
          inputMode="numeric"
          value={typeof value === 'number' ? new Intl.NumberFormat('es-CO').format(value) : ''}
          placeholder="0"
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '');
            setValue('budget', digits ? Number(digits) : null, { shouldDirty: true });
          }}
        />
        <span>COP</span>
      </div>
    );
  } else {
    input = (
      <input
        {...props}
        {...register(field.name)}
        type={field.kind === 'url' ? 'url' : field.name === 'email' ? 'email' : 'text'}
        inputMode={
          field.name === 'document'
            ? 'numeric'
            : ['height', 'area'].includes(field.name)
              ? 'decimal'
              : undefined
        }
        maxLength={field.name === 'document' ? 15 : field.name === 'userName' ? 200 : 32000}
        onInput={
          field.name === 'document'
            ? (event) => {
                event.currentTarget.value = event.currentTarget.value.replace(/[^0-9]/g, '');
              }
            : undefined
        }
        autoComplete={field.name === 'email' ? 'email' : 'off'}
        placeholder={field.placeholder}
      />
    );
  }
  const content = (
    <>
      {group ? <legend>{label}</legend> : <label htmlFor={id}>{label}</label>}
      <p className="field-help" id={`${id}-help`}>
        {field.help}
      </p>
      {input}
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          <AlertCircle size={14} />
          {String(error)}
        </p>
      )}
      {field.kind === 'url' && <AccessReminder id={`${id}-access`} />}
    </>
  );
  return group ? (
    <fieldset className="field" id={id} data-field={field.name}>
      {content}
    </fieldset>
  ) : (
    <div className="field" data-field={field.name}>
      {content}
    </div>
  );
}
export function SafeLink({ url }: { url: string }) {
  try {
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol)) return <span>Enlace no válido</span>;
  } catch {
    return <span>Enlace no válido</span>;
  }
  return (
    <a className="safe-link" href={url} target="_blank" rel="noopener noreferrer">
      {url}
      <ExternalLink size={14} aria-label="Abre en una nueva pestaña" />
    </a>
  );
}
