import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { Alert, Button, Card, ErrorAlert, Field, PageHeader, inputCls } from '@/components/ui';

interface CreatedAccount {
  username: string;
  fullName: string;
  password: string;
}

export default function AccountsPage() {
  const [role, setRole] = useState<'student' | 'teacher'>('student');
  const [personCode, setPersonCode] = useState('');
  const [username, setUsername] = useState('');
  const [created, setCreated] = useState<CreatedAccount | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const account = await api.post<CreatedAccount>('/auth/accounts', { role, personCode, username });
      setCreated(account);
      setPersonCode('');
      setUsername('');
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader title="Cuentas" subtitle="Crea una cuenta para un estudiante o docente con ficha académica." />
      <Card title="Nueva cuenta">
        <form onSubmit={submit} className="max-w-lg space-y-4">
          <Field label="Rol">
            <select className={inputCls} value={role} onChange={(e) => setRole(e.target.value === 'teacher' ? 'teacher' : 'student')}>
              <option value="student">Estudiante</option>
              <option value="teacher">Docente</option>
            </select>
          </Field>
          <Field label="Código académico">
            <input className={inputCls} value={personCode} onChange={(e) => setPersonCode(e.target.value)} maxLength={60} required />
          </Field>
          <Field label="Nombre de usuario">
            <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} minLength={3} maxLength={60} autoComplete="off" required />
          </Field>
          <ErrorAlert error={error} />
          <Button type="submit" loading={saving} disabled={created !== null}>Crear cuenta</Button>
          {created && (
            <div className="space-y-3" role="status">
              <Alert tone="success" title="Cuenta creada">
                <p>{created.fullName}</p>
                <p>Usuario <code>{created.username}</code></p>
                <p>Contraseña inicial <code>{created.password}</code></p>
                <p>Entrégala por un canal privado. El titular deberá cambiarla al iniciar sesión por primera vez.</p>
              </Alert>
              <Button type="button" variant="secondary" onClick={() => setCreated(null)}>Ocultar credenciales</Button>
            </div>
          )}
        </form>
      </Card>
    </>
  );
}
