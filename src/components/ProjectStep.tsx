import { useEffect, useState } from 'react';
import { CalendarDays, FolderOpen } from 'lucide-react';
import { useFormContext, useWatch } from 'react-hook-form';
import { getFields } from '../domain/flow';
import type { FormValues, Project } from '../domain/model';
import { costService } from '../services/api';
import { Banner, Field, Skeleton } from './Fields';
export function ProjectStep() {
  const {
    control,
    getValues,
    setValue,
    formState: { errors },
  } = useFormContext<FormValues>();
  const values = useWatch({ control }) as FormValues;
  const [projects, setProjects] = useState<Project[]>([]);
  const [status, setStatus] = useState<'loading' | 'error' | 'idle'>('idle');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (values.requestType !== 'modification') return;
    let cancelled = false;
    setStatus('loading');
    void costService
      .getProjectsByUser(values.userId)
      .then((result) => {
        if (!cancelled) {
          setProjects(result);
          setStatus('idle');
          const selected = getValues('projectId');
          if (selected && !result.some((p) => p.id === selected)) {
            setValue('projectId', '');
            setValue('previousProject', null);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [values.userId, values.requestType, attempt, getValues, setValue]);
  return (
    <>
      {getFields('project', values).map((field) =>
        field.name === 'projectId' ? (
          <div key={field.name} className="field" data-field="projectId">
            <label htmlFor="projectId">
              {field.label} <span className="required">*</span>
            </label>
            {status === 'loading' ? (
              <Skeleton />
            ) : status === 'error' ? (
              <Banner warning>
                No pudimos cargar los proyectos.{' '}
                <button
                  className="text-button"
                  type="button"
                  onClick={() => setAttempt((a) => a + 1)}
                >
                  Reintentar
                </button>
              </Banner>
            ) : projects.length === 0 ? (
              <div className="empty-state">
                <FolderOpen size={30} />
                <strong>Aún no tienes proyectos enviados</strong>
                <p>Selecciona «Sí, es una nueva solicitud» para comenzar.</p>
              </div>
            ) : (
              <>
                <select
                  id="projectId"
                  aria-required="true"
                  value={values.projectId}
                  aria-invalid={Boolean(errors.projectId)}
                  aria-describedby={errors.projectId ? 'projectId-error' : undefined}
                  onChange={(event) => {
                    const project = projects.find((p) => p.id === event.target.value);
                    setValue('projectId', project?.id ?? '', { shouldDirty: true });
                    setValue('previousProject', project ?? null);
                  }}
                >
                  <option value="">Selecciona un proyecto enviado</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.id} · {project.name}
                    </option>
                  ))}
                </select>
                {values.previousProject && (
                  <div className="project-summary">
                    <span className="badge">{values.previousProject.status}</span>
                    <h3>{values.previousProject.name}</h3>
                    <p>{values.previousProject.department}</p>
                    <span>
                      <CalendarDays size={14} />
                      Último envío:{' '}
                      {new Date(values.previousProject.lastSubmitted).toLocaleDateString('es-CO', {
                        timeZone: 'America/Bogota',
                        dateStyle: 'long',
                      })}
                    </span>
                  </div>
                )}
              </>
            )}
            {errors.projectId && (
              <p className="field-error" id="projectId-error" role="alert">
                {errors.projectId.message}
              </p>
            )}
          </div>
        ) : (
          <Field key={field.name} field={field} />
        ),
      )}
    </>
  );
}
