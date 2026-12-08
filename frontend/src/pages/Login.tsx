import { useState, type FormEvent } from 'react';
import { ArrowRight, BookOpenCheck, CalendarDays, Eye, EyeOff, GraduationCap, LockKeyhole } from 'lucide-react';
import PortalBrand from '@/components/PortalBrand';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { call, deviceId, deviceLabel, session, ApiError } from '@/lib/api';
import { Alert, Button, Field, inputCls, ErrorAlert } from '@/components/ui';
import { fmtDateTime } from '@/lib/utils';
import { hosted } from '@/lib/deployment';

const DEMO = [
  ['e00010', 'Estudiante'], ['doc12', 'Docente'], ['admin.academico', 'Secretaría Académica'], ['bienestar', 'Bienestar'], ['infra', 'Infraestructura'],
];

export default function Login() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [simulate, setSimulate] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [limit, setLimit] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e?: FormEvent, force = false) => {
    e?.preventDefault();
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      // "Simular otro dispositivo" crea un id de dispositivo propio de esta pestaña (para la demostración de 5 dispositivos)
      let did = deviceId();
      if (!hosted && simulate) {
        did = sessionStorage.getItem('sga.simdevice') ?? crypto.randomUUID();
        sessionStorage.setItem('sga.simdevice', did);
      }
      const r = await call('POST', '/auth/login', { username, password, deviceId: did, deviceLabel: !hosted && simulate ? `Dispositivo simulado ${did.slice(0, 4)}` : deviceLabel(), forceLogoutOthers: force, ...(mustChangePassword ? { newPassword } : {}) });
      session.save(r.data.token, { ...r.data.user, issuer: r.data.issuer });
      nav('/');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CAMBIO_CLAVE_REQUERIDO') {
        setMustChangePassword(true);
        setShowPassword(false);
      }
      else if (err instanceof ApiError && err.code === 'MAX_SESIONES') setLimit(err.details);
      else setError(err);
    } finally {
      setLoading(false);
    }
  };

  function resetPasswordStep() {
    setMustChangePassword(false);
    setShowPassword(false);
    setNewPassword('');
    setLimit(null);
    setError(null);
  }

  return (
    <div className="min-h-screen bg-white lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className="relative isolate overflow-hidden bg-uleam-900 text-white lg:flex lg:flex-col">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,_#1a4a78_0%,_transparent_60%)]" aria-hidden="true" />
        <div className="absolute -bottom-28 -right-20 -z-10 hidden h-[28rem] w-[28rem] rounded-full border border-white/10 ring-[48px] ring-white/5 lg:block" aria-hidden="true" />
        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-between gap-8 px-6 py-7 sm:px-10 lg:px-14 lg:py-12 xl:px-20">
          <PortalBrand />
          <div className="hidden max-w-lg space-y-8 lg:block">
            <div>
              <p className="text-4xl font-semibold leading-[1.13] tracking-tight xl:text-5xl">Sistema de<br />Gestión Académica</p>
              <p className="mt-4 max-w-sm text-base leading-7 text-uleam-100">Consulta tu información académica y realiza tus trámites universitarios desde un solo lugar.</p>
            </div>
            <ul className="grid gap-3 text-sm text-uleam-50">
              <li className="flex items-center gap-3"><BookOpenCheck className="h-5 w-5 text-uleam-200" aria-hidden="true" /> Matrícula y oferta académica</li>
              <li className="flex items-center gap-3"><GraduationCap className="h-5 w-5 text-uleam-200" aria-hidden="true" /> Calificaciones e historial</li>
              <li className="flex items-center gap-3"><CalendarDays className="h-5 w-5 text-uleam-200" aria-hidden="true" /> Bienestar, becas y reservas</li>
            </ul>
          </div>
          <p className="hidden text-sm text-uleam-200 lg:block">Estudiantes · Docentes · Personal universitario</p>
        </div>
      </section>
      <main className="flex min-w-0 items-center justify-center px-5 py-10 sm:px-10 lg:py-16">
        <div className="w-full max-w-md">
          {!hosted && <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">Entorno académico de prueba · Datos ficticios</div>}
          <header className="mb-7">
            <span className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-uleam-100 bg-uleam-50 text-uleam-700">
              <LockKeyhole className="h-5 w-5" aria-hidden="true" />
            </span>
            <h1 className="text-3xl font-semibold tracking-tight text-uleam-900">{mustChangePassword ? 'Crea tu contraseña' : 'Iniciar sesión'}</h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {mustChangePassword ? 'Establece una contraseña personal de al menos 16 caracteres para continuar.' : 'Ingresa con la cuenta asignada por Secretaría Académica.'}
            </p>
          </header>
          <form onSubmit={submit} className="space-y-4" aria-busy={loading}>
            {params.get('expirada') && <Alert tone="warn">Tu sesión expiró o se cerró desde otro dispositivo.</Alert>}
            <Field label="Usuario">
              <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} readOnly={mustChangePassword} required />
            </Field>
            <div className="relative">
              <Field label={mustChangePassword ? 'Contraseña inicial' : 'Contraseña'}>
                <input className={inputCls + ' pr-14'} type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" readOnly={mustChangePassword} required />
              </Field>
              <button
                type="button"
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                className="absolute bottom-1 right-1 grid h-9 w-10 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-uleam-900"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
            </div>
            {mustChangePassword && (
              <Field label="Nueva contraseña">
                <input className={inputCls} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={16} maxLength={72} required />
              </Field>
            )}
            {!hosted && (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={simulate} onChange={(e) => setSimulate(e.target.checked)} className="accent-uleam-600" /> Simular otro dispositivo
              </label>
            )}
            <ErrorAlert error={error} />
            {limit && (
              <Alert tone="warn" title={'Sesiones activas: ' + (limit.active?.length ?? 0) + ' de ' + limit.maxSessions}>
                <ul className="my-2 list-disc pl-5">
                  {limit.active?.map((s: any) => (
                    <li key={s.id}>{s.deviceLabel ?? 'Dispositivo'} · {s.ip} · desde {fmtDateTime(s.createdAt)}</li>
                  ))}
                </ul>
                <Button type="button" variant="secondary" loading={loading} onClick={() => { setLimit(null); void submit(undefined, true); }}>Cerrar la sesión más antigua y entrar</Button>
              </Alert>
            )}
            <Button type="submit" loading={loading} className="w-full">
              {mustChangePassword ? 'Guardar y entrar' : 'Entrar al portal'}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            {mustChangePassword && <Button type="button" variant="ghost" className="w-full" onClick={resetPasswordStep}>Usar otra cuenta</Button>}
          </form>
          <div className="mt-6 border-t border-slate-200 pt-4 text-sm leading-6 text-slate-600">
            {hosted ? (
              <p>Si tienes problemas para entrar, contacta a Secretaría Académica.</p>
            ) : (
              <details>
                <summary className="cursor-pointer font-medium text-uleam-700">Cuentas de prueba</summary>
                <p className="mt-2">Contraseña <code>Uleam2027!</code></p>
                <ul className="mt-2 space-y-1">
                  {DEMO.map(([user, role]) => (
                    <li key={user}>
                      <button type="button" className="font-mono text-uleam-700 underline underline-offset-2" disabled={loading} onClick={() => { resetPasswordStep(); setUsername(user); setPassword('Uleam2027!'); }}>{user}</button> · {role}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
