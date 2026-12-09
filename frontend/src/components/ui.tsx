import { ReactNode, createContext, useContext, useEffect, useState, useCallback } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ApiError } from '@/lib/api';

export function Card({ className, children, title, actions, subtitle }: { className?: string; children: ReactNode; title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={cn('rounded-xl border border-slate-200/90 bg-white shadow-card', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

/** Icono de la sección actual (lo entrega Layout según el menú) para que todos los encabezados se vean iguales. */
export const PageIconContext = createContext<LucideIcon | null>(null);

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: ReactNode; actions?: ReactNode; icon?: LucideIcon }) {
  const sectionIcon = useContext(PageIconContext);
  const Icon = icon ?? sectionIcon;
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4 pb-1">
      <div className="flex min-w-0 items-start gap-4">
        {Icon && (
          <span className="mt-0.5 hidden h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-uleam-600 to-uleam-800 text-white shadow-sm ring-1 ring-inset ring-white/10 sm:grid" aria-hidden="true">
            <Icon className="h-[22px] w-[22px]" />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-[1.65rem] font-semibold leading-tight tracking-tight text-uleam-900 sm:text-[1.9rem]">{title}</h1>
          {subtitle && <p className="mt-1.5 max-w-3xl text-sm leading-6 text-slate-600">{subtitle}</p>}
        </div>
      </div>
      {actions}
    </div>
  );
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';
export function Button({ variant = 'primary', loading, className, children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-uleam-700 text-white shadow-sm hover:bg-uleam-800',
    secondary: 'border border-slate-300 bg-white text-slate-700 shadow-sm hover:border-slate-400 hover:bg-slate-50',
    danger: 'bg-red-600 text-white shadow-sm hover:bg-red-700',
    success: 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700',
    ghost: 'text-uleam-700 hover:bg-uleam-50',
  };
  return (
    <button
      {...p}
      disabled={p.disabled || loading}
      className={cn(
        'inline-flex min-h-10 select-none items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition-[color,background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.98]',
        'disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:shadow-none disabled:active:scale-100',
        styles[variant],
        className,
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Badge({ tone = 'slate', children, className }: { tone?: 'slate' | 'green' | 'amber' | 'red' | 'blue' | 'violet'; children: ReactNode; className?: string }) {
  const t = {
    slate: 'bg-slate-100 text-slate-700 ring-slate-200/70', green: 'bg-emerald-50 text-emerald-700 ring-emerald-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200',
    red: 'bg-red-50 text-red-700 ring-red-200', blue: 'bg-uleam-50 text-uleam-700 ring-uleam-200', violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  }[tone];
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ring-transparent', t, className)}>{children}</span>;
}

/** Indica qué sistema respondió: el monolito o el servicio nuevo. */
export function TargetBadge({ target }: { target?: string | null }) {
  if (!target) return null;
  return target === 'new' ? <Badge tone="green">servicio nuevo</Badge> : <Badge tone="amber">monolito</Badge>;
}

export function Stat({ label, value, hint, tone, icon: Icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'bad' | 'warn'; icon?: LucideIcon }) {
  return (
    <div className="relative min-w-0 overflow-hidden rounded-xl border border-slate-200/90 bg-white p-4 shadow-card sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="text-sm font-medium leading-5 text-slate-600">{label}</div>
        {Icon && (
          <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-uleam-50 text-uleam-600', tone === 'good' && 'bg-emerald-50 text-emerald-600', tone === 'bad' && 'bg-red-50 text-red-600', tone === 'warn' && 'bg-amber-50 text-amber-600')} aria-hidden="true">
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className={cn('mt-2 break-words text-2xl font-semibold leading-tight tracking-tight tabular-nums text-uleam-900 sm:text-[1.65rem]', tone === 'good' && 'text-emerald-700', tone === 'bad' && 'text-red-700', tone === 'warn' && 'text-amber-700')}>{value}</div>
      {hint && <div className="mt-1.5 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children }: { tone?: 'info' | 'success' | 'warn' | 'error'; title?: ReactNode; children?: ReactNode }) {
  const map = {
    info: ['border-uleam-200 bg-uleam-50 text-uleam-800', Info],
    success: ['border-emerald-200 bg-emerald-50 text-emerald-800', CheckCircle2],
    warn: ['border-amber-200 bg-amber-50 text-amber-900', AlertTriangle],
    error: ['border-red-200 bg-red-50 text-red-800', XCircle],
  } as const;
  const [cls, Icon] = map[tone];
  return (
    <div className={cn('flex gap-3 rounded-lg border px-4 py-3 text-sm', cls)} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        {title && <div className="font-semibold">{title}</div>}
        {children}
      </div>
    </div>
  );
}

/** Muestra un error distinguiendo rechazo de negocio (normal) de error técnico (falla). */
export function ErrorAlert({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error instanceof ApiError ? error : new ApiError(0, 'ERROR', String((error as any)?.message ?? error));
  const business = e.kind === 'NEGOCIO';
  return (
    <Alert tone={business ? 'warn' : 'error'} title={business ? 'No se pudo completar' : 'Error técnico'}>
      {e.message} <span className="ml-1 font-mono text-xs opacity-70">({e.code}{e.target ? ` · ${e.target === 'new' ? 'servicio nuevo' : 'monolito'}` : ''})</span>
    </Alert>
  );
}

export function Spinner({ label = 'Cargando' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-6 text-sm text-slate-500" role="status">
      <Loader2 className="h-4 w-4 animate-spin text-uleam-500" /> {label}…
    </div>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white" role="region" tabIndex={0} aria-label="Tabla de información">
      <table className="w-full min-w-[520px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/80 text-xs uppercase tracking-wide text-slate-500">
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-3 py-3 font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 [&>tr]:transition-colors [&>tr:hover]:bg-slate-50/70">
          {children}
          {empty && <tr><td colSpan={head.length} className="px-4 py-7 text-center text-slate-500">Sin registros.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputCls = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm transition-[border-color,box-shadow] placeholder:text-slate-400 hover:border-slate-400 focus:border-uleam-500 focus:outline-none focus:ring-4 focus:ring-uleam-100 disabled:cursor-not-allowed disabled:bg-slate-50 read-only:bg-slate-50';

/** Hook de carga de datos con estado y recarga manual. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fn());
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export function usePoll(fn: () => void, ms: number, active = true) {
  useEffect(() => {
    if (!active) return;
    const t = setInterval(fn, ms);
    return () => clearInterval(t);
  }, [fn, ms, active]);
}
