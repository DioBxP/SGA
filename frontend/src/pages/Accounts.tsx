import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Copy, Eye, EyeOff, GraduationCap, IdCard, KeyRound, Search, UserRound, UserRoundCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, Badge, Button, Card, ErrorAlert, Field, PageHeader, inputCls } from '@/components/ui';
import { cn } from '@/lib/utils';

const ROLES = {
  student: { label: 'Estudiante', person: 'estudiante', icon: GraduationCap },
  teacher: { label: 'Docente', person: 'docente', icon: UserRound },
} as const;

type Role = keyof typeof ROLES;
type Action = 'lookup' | 'create';
interface AcademicRecord {
  fullName: string;
}
interface CreatedAccount extends AcademicRecord {
  username: string;
  password: string;
}

export default function AccountsPage() {
  const [role, setRole] = useState<Role>('student');
  const [personCode, setPersonCode] = useState('');
  const [username, setUsername] = useState('');
  const [record, setRecord] = useState<AcademicRecord | null>(null);
  const [created, setCreated] = useState<CreatedAccount | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const usernameInput = useRef<HTMLInputElement>(null);
  const credentialsHeading = useRef<HTMLHeadingElement>(null);
  const selected = ROLES[role];

  useEffect(() => {
    if (created) credentialsHeading.current?.focus();
    else if (record) usernameInput.current?.focus();
  }, [created, record]);

  function clearRecord() {
    setRecord(null);
    setUsername('');
    setError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = personCode.trim();
    if (!code || pending || created) return;

    setError(null);
    if (!record) {
      const codePath = encodeURIComponent(code);
      const endpoint = role === 'student' ? '/students/by-code/' : '/academic/teachers/by-code/';
      setPending('lookup');
      try {
        const person = await api.get<AcademicRecord>(endpoint + codePath);
        setRecord(person);
      } catch (err) {
        setError(err);
      } finally {
        setPending(null);
      }
      return;
    }

    const login = username.trim();
    if (login.length < 3) return;
    setPending('create');
    try {
      const account = await api.post<CreatedAccount>('/auth/accounts', { role, personCode: code, username: login });
      setCreated(account);
      setPersonCode('');
      clearRecord();
    } catch (err) {
      setError(err);
    } finally {
      setPending(null);
    }
  }

  async function copyPassword() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.password);
      setCopyMessage('Contraseña copiada.');
    } catch {
      setShowPassword(true);
      setCopyMessage('Puedes seleccionar y copiar la contraseña manualmente.');
    }
  }

  function finish() {
    setCreated(null);
    setShowPassword(false);
    setCopyMessage('');
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Cuentas de acceso" subtitle="Crea cuentas de estudiantes y docentes a partir de sus fichas académicas." />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        {created ? (
          <Card title="Cuenta creada">
            <div className="space-y-5">
              <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
                <Check className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 ref={credentialsHeading} tabIndex={-1} className="break-words font-semibold text-emerald-950">{created.fullName}</h3>
                  <span className="text-sm text-emerald-800">{selected.label}</span>
                </div>
              </div>
              <dl className="rounded-lg border border-slate-200">
                <div className="px-4 py-3">
                  <dt className="text-sm font-medium text-slate-700">Usuario</dt>
                  <dd className="mt-1 break-all font-mono text-sm text-slate-900">{created.username}</dd>
                </div>
                <div className="border-t border-slate-200 px-4 py-3">
                  <dt className="text-sm font-medium text-slate-700">Contraseña inicial</dt>
                  <dd className="mt-1">
                    <code className="break-all font-mono text-sm text-slate-900">{showPassword ? created.password : '••••••••••••'}</code>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button type="button" variant="secondary" onClick={() => setShowPassword(!showPassword)}>
                        {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                        {showPassword ? 'Ocultar' : 'Mostrar'}
                      </Button>
                      <Button type="button" variant="secondary" onClick={copyPassword}>
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        Copiar contraseña
                      </Button>
                    </div>
                    <p className="mt-2 text-sm text-slate-600" role="status">{copyMessage}</p>
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-slate-600">Entrega las credenciales por un canal privado. La contraseña inicial solo está disponible en esta pantalla.</p>
              <Button type="button" onClick={finish}>
                Crear otra cuenta
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </Card>
        ) : (
          <Card title="Nueva cuenta">
            <form onSubmit={submit} className="space-y-5" aria-busy={pending !== null}>
              <fieldset disabled={pending !== null} className="space-y-4">
                <legend className="mb-2 text-sm font-medium text-slate-700">Tipo de cuenta</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(Object.entries(ROLES) as [Role, (typeof ROLES)[Role]][]).map(([id, choice]) => (
                    <label key={id} className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium',
                      role === id ? 'border-uleam-500 bg-uleam-50 text-uleam-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50',
                    )}>
                      <input type="radio" name="role" value={id} checked={role === id} onChange={() => { setRole(id); clearRecord(); }} className="accent-uleam-600" />
                      <choice.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {choice.label}
                    </label>
                  ))}
                </div>
                <Field label={'Código académico del ' + selected.person} hint="Escribe el código tal como aparece en la ficha académica.">
                  <input className={inputCls} value={personCode} onChange={(e) => { setPersonCode(e.target.value); clearRecord(); }} maxLength={60} autoComplete="off" required />
                </Field>
                {record && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-uleam-200 bg-uleam-50 px-3 py-2.5" role="status">
                      <span className="flex min-w-0 items-center gap-2 break-words text-sm font-medium text-uleam-900">
                        <UserRoundCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {record.fullName}
                      </span>
                      <Badge tone="blue">{selected.label}</Badge>
                    </div>
                    <Field label="Nombre de usuario" hint="Usa letras, números, puntos y guiones, o un correo electrónico.">
                      <input ref={usernameInput} className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} minLength={3} maxLength={60} autoComplete="off" required />
                    </Field>
                  </>
                )}
              </fieldset>
              <ErrorAlert error={error} />
              <Button type="submit" loading={pending !== null} disabled={record !== null && username.trim().length < 3}>
                {record ? <KeyRound className="h-4 w-4" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
                {pending === 'lookup' ? 'Buscando ficha…' : pending === 'create' ? 'Creando cuenta…' : record ? 'Crear cuenta' : 'Buscar ficha'}
              </Button>
            </form>
          </Card>
        )}
        <aside className="rounded-xl border border-uleam-100 bg-uleam-50 p-5">
          <h2 className="flex items-center gap-2 font-semibold text-uleam-900">
            <IdCard className="h-5 w-5" aria-hidden="true" />
            Acceso institucional
          </h2>
          <p className="mt-2 text-sm leading-6 text-uleam-800">La cuenta queda vinculada a la ficha académica. El titular cambia la contraseña inicial la primera vez que entra.</p>
        </aside>
      </div>
    </div>
  );
}
