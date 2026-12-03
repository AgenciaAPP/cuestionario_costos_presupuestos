import { ShieldCheck } from 'lucide-react';
import { useFormContext } from 'react-hook-form';
import type { FormValues } from '../domain/model';
import { getFields } from '../domain/flow';
import { Banner, Field } from './Fields';
export function IdentityStep() {
  const { getValues } = useFormContext<FormValues>();
  return (
    <>
      <Banner>
        <strong>Empecemos por conocerte</strong>
        <p>
          Diligencia tu cédula, nombre completo y correo electrónico para gestionar la solicitud.
        </p>
      </Banner>
      {getFields('identity', getValues()).map((field) => (
        <Field key={field.name} field={field} />
      ))}
      <div className="privacy-note">
        <ShieldCheck size={19} />
        <p>
          Tu información se utiliza para gestionar la solicitud de estructuración presupuestal con
          el Equipo de Costos.
        </p>
      </div>
    </>
  );
}
