import { FormEvent, useState } from 'react';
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
  const [simulate, setSimulate] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [limit, setLimit] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e?: FormEvent, force = false) => {
    e?.preventDefault();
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
      if (err instanceof ApiError && err.code === 'CAMBIO_CLAVE_REQUERIDO') setMustChangePassword(true);
      else if (err instanceof ApiError && err.code === 'MAX_SESIONES') setLimit(err.details);
      else setError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-uleam-900 via-uleam-800 to-uleam-600">
      {!hosted && <div className="bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-900">Prototipo académico NO oficial · ULEAM · Datos ficticios</div>}
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl md:grid-cols-2">
          <div className="hidden flex-col justify-between bg-uleam-50 p-8 md:flex">
            <div>
              <div className="text-3xl font-bold text-uleam-900">SGA 2.0</div>
              <p className="mt-2 text-sm text-uleam-800">{hosted ? 'Sistema de Gestión Académica' : 'Migración progresiva del sistema de gestión académica con el patrón Strangler Fig: el monolito y los servicios nuevos conviven detrás del mismo gateway.'}</p>
            </div>
            {!hosted && <div className="text-xs text-uleam-700">
              <div className="mb-2 font-semibold">Usuarios de prueba (contraseña Uleam2027!)</div>
              <ul className="space-y-1">
                {DEMO.map(([u, r]) => (
                  <li key={u}>
                    <button type="button" className="font-mono underline-offset-2 hover:underline" onClick={() => { setUsername(u); setPassword('Uleam2027!'); }}>{u}</button> · {r}
                  </li>
                ))}
              </ul>
            </div>}
          </div>
          <form onSubmit={submit} className="space-y-4 p-8">
            <h1 className="text-xl font-semibold text-slate-900">Iniciar sesión</h1>
            {params.get('expirada') && <Alert tone="warn">Su sesión expiró o fue cerrada desde otro dispositivo.</Alert>}
            <Field label="Usuario">
              <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" readOnly={mustChangePassword} required />
            </Field>
            <Field label="Contraseña">
              <input className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" readOnly={mustChangePassword} required />
            </Field>
            {mustChangePassword && (
              <>
                <Field label="Nueva contraseña (mínimo 16 caracteres)">
                  <input className={inputCls} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={16} maxLength={72} required />
                </Field>
                <Button type="button" variant="secondary" onClick={() => { setMustChangePassword(false); setNewPassword(''); setError(null); }}>Usar otra cuenta</Button>
              </>
            )}
            {!hosted && <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={simulate} onChange={(e) => setSimulate(e.target.checked)} /> Simular otro dispositivo (demostración)
            </label>}
            <ErrorAlert error={error} />
            {limit && (
              <Alert tone="warn" title={`Ya tiene ${limit.active?.length} sesiones activas (máximo ${limit.maxSessions})`}>
                <ul className="my-2 list-disc pl-5">
                  {limit.active?.map((s: any) => (
                    <li key={s.id}>{s.deviceLabel ?? 'Dispositivo'} · {s.ip} · desde {fmtDateTime(s.createdAt)}</li>
                  ))}
                </ul>
                <Button type="button" variant="secondary" onClick={() => { setLimit(null); void submit(undefined, true); }}>Cerrar la sesión más antigua y entrar</Button>
              </Alert>
            )}
            <Button type="submit" loading={loading} className="w-full">Entrar</Button>
          </form>
        </div>
      </div>
    </div>
  );
}
