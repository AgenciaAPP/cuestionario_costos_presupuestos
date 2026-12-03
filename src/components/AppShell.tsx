import {
  Check,
  CheckCheck,
  ChevronRight,
  CircleHelp,
  FileText,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Trash2,
  Cloud,
  LoaderCircle,
  AlertCircle,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Step, StepId } from '../domain/model';
import { Dialog } from './Dialog';
import { COSTS_EMAIL } from '../domain/contact';

const institutionalLogo = new URL('../../logotipoapp.png', import.meta.url).href;
export function AppShell({
  children,
  steps,
  step,
  completed,
  onNavigate,
  saveStatus,
  onDiscard,
  success,
}: {
  children: ReactNode;
  steps: Step[];
  step: StepId;
  completed: StepId[];
  onNavigate: (id: StepId) => void;
  saveStatus: 'saved' | 'saving' | 'error';
  onDiscard: () => void;
  success: boolean;
}) {
  const [help, setHelp] = useState(false);
  const index = steps.findIndex((s) => s.id === step);
  const progress = success ? 100 : Math.round((index / steps.length) * 100);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Ir al contenido
      </a>
      <header className="institutional-header">
        <div className="header-inner">
          <div className="brand">
            {/* The viewBox removes only the PNG's white margins; the logo keeps its proportions. */}
            <svg
              className="brand-logo"
              viewBox="350 320 900 960"
              role="img"
              aria-label="Logotipo oficial de la Agencia APP de Medellín"
              width="108"
              height="115.2"
            >
              <image href={institutionalLogo} width="1600" height="1600" />
            </svg>
            <div className="brand-description">
              Agencia para la Gestión del Paisaje,
              <br />
              el Patrimonio y las Alianzas Público Privadas
            </div>
          </div>
          <div className="header-actions">
            <span className="internal-badge">
              <LockKeyhole size={12} /> Portal interno
            </span>
            <button
              type="button"
              className="help-button"
              aria-label="Ayuda"
              onClick={() => setHelp(true)}
            >
              <CircleHelp size={18} />
              <span>Ayuda</span>
            </button>
          </div>
        </div>
      </header>
      <div className="page-container">
        <nav className="breadcrumb" aria-label="Ruta de navegación">
          <span>Equipo de Costos</span>
          <ChevronRight size={13} />
          <span>Solicitudes presupuestales</span>
        </nav>
        <div className="page-heading">
          <div>
            <div className="eyebrow">GESTIÓN DE PROYECTOS</div>
            <h1>Solicitud de estructuración presupuestal</h1>
            <p>La información de tu proyecto, en un solo lugar.</p>
          </div>
          <div className={`autosave ${saveStatus}`} role="status">
            {saveStatus === 'saving' ? (
              <LoaderCircle size={15} className="spin" />
            ) : saveStatus === 'error' ? (
              <AlertCircle size={15} />
            ) : (
              <Cloud size={17} />
            )}
            <span>
              {success
                ? 'Solicitud registrada'
                : saveStatus === 'saving'
                  ? 'Guardando…'
                  : saveStatus === 'error'
                    ? 'No se pudo guardar'
                    : 'Guardado'}
            </span>
          </div>
        </div>
        <div className="workspace">
          <aside className="sidebar">
            <div className="progress-heading">
              <span>Tu solicitud</span>
              <span>{progress}%</span>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-label="Progreso de la solicitud"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span style={{ width: `${progress}%` }} />
            </div>
            <p className="step-counter">
              Paso {index + 1} de {steps.length}
              <span> · {steps[index]?.title}</span>
            </p>
            <nav className="stepper" aria-label="Pasos de la solicitud">
              <ol>
                {steps.map((item, i) => {
                  const done = completed.includes(item.id) || success;
                  return (
                    <li
                      key={item.id}
                      className={`${item.id === step ? 'current' : ''} ${done ? 'done' : ''}`}
                    >
                      <button
                        type="button"
                        aria-current={item.id === step ? 'step' : undefined}
                        disabled={success || i > index || (!done && item.id !== step)}
                        onClick={() => onNavigate(item.id)}
                      >
                        <span className="step-number">
                          {done && item.id !== step ? (
                            <Check size={16} />
                          ) : (
                            String(i + 1).padStart(2, '0')
                          )}
                        </span>
                        <span>
                          <strong>{item.title}</strong>
                          <small>{item.description}</small>
                        </span>
                        {item.id === step && <span className="active-dot" />}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>
            <div className="sidebar-note">
              <div className="note-icon">
                <FileText size={20} />
              </div>
              <strong>Un buen presupuesto empieza con buena información.</strong>
              <p>Ten a mano los datos de tu proyecto y los enlaces a sus documentos.</p>
              <div className="note-divider" />
              <span>
                <CheckCheck size={16} /> Tu avance se guarda automáticamente.
              </span>
            </div>
            <button className="discard-button" type="button" onClick={onDiscard} disabled={success}>
              <Trash2 size={14} />
              Descartar borrador
            </button>
          </aside>
          <main id="main-content" className="main-content">
            {children}
          </main>
        </div>
        <footer className="institutional-footer">
          <span>
            Agencia APP <span className="footer-dot">·</span> Equipo de Costos
          </span>
          <span>
            <ShieldCheck size={14} /> Información de uso institucional
          </span>
        </footer>
      </div>
      {help && (
        <Dialog title="Estamos para orientarte" onClose={() => setHelp(false)}>
          <p>
            Completa los pasos según las características de tu proyecto. Los campos con * son
            obligatorios. Puedes volver a los pasos anteriores y guardar tu avance.
          </p>
          <div className="banner">
            <Mail size={20} />
            <div>
              <strong>Equipo de Costos</strong>
              <p>
                <a href={`mailto:${COSTS_EMAIL}`}>{COSTS_EMAIL}</a>
              </p>
            </div>
          </div>
          <p className="muted">
            Los borradores se almacenan en este navegador. La consulta y el envío están en modo
            demostración.
          </p>
          <button className="button primary" onClick={() => setHelp(false)}>
            Entendido
          </button>
        </Dialog>
      )}
    </div>
  );
}
