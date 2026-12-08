import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import {
  LayoutDashboard, BookOpenCheck, GraduationCap, HandCoins, Stethoscope, Dumbbell, ShieldCheck, LogOut, Menu, X, Users,
  ClipboardList, TrendingUp, CalendarCheck2, GitBranch, Network, Activity, Gauge, Scale, Zap, History, KeyRound, Bell,
} from 'lucide-react';
import { api, session } from '@/lib/api';
import { cn, ROLE_LABEL } from '@/lib/utils';
import { hosted } from '@/lib/deployment';

type Item = { to: string; label: string; icon: any };
const NAV: Record<string, Item[]> = {
  student: [
    { to: '/', label: 'Mi panel', icon: LayoutDashboard },
    { to: '/matricula', label: 'Matrícula', icon: BookOpenCheck },
    { to: '/notas', label: 'Notas e historial', icon: GraduationCap },
    { to: '/becas', label: 'Becas', icon: HandCoins },
    { to: '/citas', label: 'Citas de bienestar', icon: Stethoscope },
    { to: '/gimnasio', label: 'Gimnasio', icon: Dumbbell },
    { to: '/notificaciones', label: 'Notificaciones', icon: Bell },
    { to: '/sesiones', label: 'Mis sesiones', icon: KeyRound },
  ],
  teacher: [{ to: '/', label: 'Mis paralelos y notas', icon: ClipboardList }],
  academic_admin: [
    { to: '/', label: 'Matrícula: estado', icon: LayoutDashboard },
    { to: '/estudiantes', label: 'Estudiantes', icon: Users },
    ...(hosted ? [{ to: '/cuentas', label: 'Cuentas', icon: KeyRound }] : []),
    { to: '/paralelos', label: 'Paralelos y cupos', icon: ClipboardList },
    { to: '/promocion', label: 'Promoción', icon: TrendingUp },
    { to: '/becas-revision', label: 'Becas', icon: HandCoins },
  ],
  welfare_staff: [
    { to: '/', label: 'Agenda de citas', icon: CalendarCheck2 },
    { to: '/becas-revision', label: 'Becas', icon: HandCoins },
  ],
  infra_admin: [
    { to: '/', label: 'Arquitectura en vivo', icon: Network },
    { to: '/migracion', label: 'Migración (Strangler Fig)', icon: GitBranch },
    { to: '/stress-lab', label: 'Stress Lab', icon: Gauge },
    { to: '/comparacion', label: 'Comparar arquitecturas', icon: Scale },
    { to: '/monitoreo', label: 'Monitoreo', icon: Activity },
    { to: '/fallos', label: 'Simulación de fallos', icon: Zap },
    { to: '/eventos', label: 'Eventos y auditoría', icon: History },
    { to: '/seguridad', label: 'Seguridad y sesiones', icon: ShieldCheck },
  ],
};

export default function Layout() {
  const user = session.user!;
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const logout = async () => {
    await api.post('/auth/logout').catch(() => undefined);
    session.clear();
    nav('/login');
  };
  const items = NAV[user.role] ?? [];
  return (
    <div className="min-h-screen">
      {!hosted && (
        <div className="bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-900">
          Prototipo académico NO oficial · Asignatura Arquitectura del Computador · ULEAM · Datos ficticios
        </div>
      )}
      <div className="flex">
        <aside className={cn('fixed inset-y-0 left-0 z-30 w-64 transform border-r border-uleam-900/10 bg-uleam-900 pt-8 text-uleam-50 transition md:static md:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
          <div className="px-5 pb-6">
            <div className="text-lg font-bold tracking-tight text-white">SGA 2.0</div>
            <div className="text-xs text-uleam-200">Sistema de Gestión Académica</div>
          </div>
          <nav className="space-y-0.5 px-3" aria-label="Navegación principal">
            {items.map((i) => (
              <NavLink
                key={i.to}
                to={i.to}
                end={i.to === '/'}
                onClick={() => setOpen(false)}
                className={({ isActive }) => cn('flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-uleam-100 hover:bg-white/10', isActive && 'bg-white/15 font-medium text-white')}
              >
                <i.icon className="h-4 w-4" /> {i.label}
              </NavLink>
            ))}
          </nav>
          <div className="absolute bottom-0 w-full border-t border-white/10 p-4 text-sm">
            <div className="truncate font-medium text-white">{user.fullName}</div>
            <div className="text-xs text-uleam-200">{ROLE_LABEL[user.role]} · {user.username}</div>
            <button onClick={logout} className="mt-3 inline-flex items-center gap-2 text-xs text-uleam-100 hover:text-white">
              <LogOut className="h-3.5 w-3.5" /> Cerrar sesión
            </button>
          </div>
        </aside>
        {open && <div className="fixed inset-0 z-20 bg-black/30 md:hidden" onClick={() => setOpen(false)} />}
        <main className="min-w-0 flex-1">
          <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 md:hidden">
            <button onClick={() => setOpen(!open)} aria-label="Abrir menú">{open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
            <span className="font-semibold text-uleam-900">SGA 2.0</span>
          </div>
          <div className="mx-auto max-w-7xl p-4 md:p-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
