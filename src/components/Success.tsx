import { ArrowRight, Check, Copy, FileCheck2, Plus } from 'lucide-react';
import { useState } from 'react';
import type { FormValues, Receipt } from '../domain/model';
import { Review } from './Review';
export function Success({
  receipt,
  values,
  onNew,
}: {
  receipt: Receipt;
  values: FormValues;
  onNew: () => void;
}) {
  const [summary, setSummary] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className="success-screen">
      <div className="success-icon">
        <Check size={34} />
      </div>
      <span className="eyebrow">SOLICITUD REGISTRADA</span>
      <h2>Solicitud radicada correctamente</h2>
      <p>
        Tu solicitud ha sido registrada correctamente.
        <br />
        Conserva el número de radicado como referencia.
      </p>
      <div className="receipt">
        <span>Número de radicado</span>
        <strong>{receipt.reference}</strong>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            void navigator.clipboard
              .writeText(receipt.reference)
              .then(() => setCopied(true))
              .catch(() => setCopied(false));
          }}
        >
          <Copy size={14} />
          {copied ? 'Copiado' : 'Copiar radicado'}
        </button>
      </div>
      <p role="status">
        {receipt.emailStatus === 'sent'
          ? 'Correo enviado al Equipo de Costos.'
          : 'El correo al Equipo de Costos está pendiente de envío. No necesitas volver a diligenciar la encuesta.'}
      </p>
      <dl className="receipt-details">
        <div>
          <dt>Proyecto</dt>
          <dd>{receipt.projectName}</dd>
        </div>
        <div>
          <dt>Fecha de envío</dt>
          <dd>
            {new Date(receipt.date).toLocaleDateString('es-CO', {
              dateStyle: 'long',
              timeZone: 'America/Bogota',
            })}
          </dd>
        </div>
        <div>
          <dt>Prioridad</dt>
          <dd>{receipt.priority ?? 'No aplica'}</dd>
        </div>
        {receipt.queuePosition && (
          <div>
            <dt>Posición estimada en cola</dt>
            <dd>{receipt.queuePosition}</dd>
          </div>
        )}
      </dl>
      <div className="success-actions">
        <button className="button secondary" type="button" onClick={() => setSummary(!summary)}>
          <FileCheck2 size={17} />
          {summary ? 'Ocultar resumen' : 'Ver resumen'}
        </button>
        <button className="button primary" type="button" onClick={onNew}>
          <Plus size={17} />
          Crear nueva solicitud
          <ArrowRight size={16} />
        </button>
      </div>
      {summary && (
        <div className="submitted-review">
          <Review values={values} readOnly onEdit={() => undefined} />
        </div>
      )}
    </div>
  );
}
