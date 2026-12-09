import { useEffect, useRef, type ReactNode } from 'react';
import { RotateCw, type LucideIcon } from 'lucide-react';
import { Alert, Button, ErrorAlert, TargetBadge } from '@/components/ui';
import { hosted } from '@/lib/deployment';

export interface ActionFeedback {
  message?: string;
  error?: unknown;
  target?: string | null;
}

export function ActionResult({ feedback }: { feedback: ActionFeedback }) {
  return feedback.message ? (
    <Alert tone="success" title={feedback.message}>{!hosted && <TargetBadge target={feedback.target} />}</Alert>
  ) : <ErrorAlert error={feedback.error} />;
}

export function StudentPageHeader({ title, description, icon: Icon, actions }: {
  title: string;
  description: string;
  icon: LucideIcon;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white px-4 py-5 shadow-card sm:px-6">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-uleam-600 to-uleam-800 text-white shadow-sm ring-1 ring-inset ring-white/10" aria-hidden="true">
          <Icon className="h-[22px] w-[22px]" />
        </span>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-uleam-900 sm:text-3xl">{title}</h1>
          <p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>
        </div>
      </div>
      {actions}
    </header>
  );
}

export function StudentIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-uleam-50 text-uleam-700">
      <Icon className="h-5 w-5" aria-hidden="true" />
    </span>
  );
}

export function StudentEmpty({ icon, title, description, action }: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-300/80 bg-slate-50/70 px-4 py-8 text-center">
      <StudentIcon icon={icon} />
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {description && <p className="max-w-sm text-sm text-slate-600">{description}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function StudentLoadError({ error, retry }: { error: unknown; retry: () => void }) {
  if (!error) return null;
  return (
    <div className="space-y-2">
      <ErrorAlert error={error} />
      <Button type="button" variant="secondary" onClick={retry}>
        <RotateCw className="h-4 w-4" aria-hidden="true" />
        Reintentar
      </Button>
    </div>
  );
}

export function StudentConfirm({ title, description, label, onCancel, onConfirm }: {
  title: string;
  description: string;
  label: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="student-confirm-title"
      aria-describedby="student-confirm-description"
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl backdrop:bg-uleam-900/60 sm:p-6"
      onCancel={(event) => { event.preventDefault(); onCancel(); }}
    >
      <h2 id="student-confirm-title" className="text-lg font-bold text-uleam-900">{title}</h2>
      <p id="student-confirm-description" className="mt-2 text-sm leading-6 text-slate-600">{description}</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} autoFocus>Volver</Button>
        <Button type="button" variant="danger" onClick={onConfirm}>{label}</Button>
      </div>
    </dialog>
  );
}

export function studentSearch(value: string) {
  return value.trim().toLocaleLowerCase('es-EC').normalize('NFD').replace(/\p{Diacritic}/gu, '');
}
