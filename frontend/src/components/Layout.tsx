import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import {
  ChevronRight, LayoutDashboard, BookOpenCheck, GraduationCap, HandCoins, Stethoscope, Dumbbell, ShieldCheck, LogOut, Menu, X, Users,
  ClipboardList, TrendingUp, CalendarCheck2, GitBranch, Network, Activity, Gauge, Scale, Zap, History, KeyRound, Bell,
  type LucideIcon,
} from 'lucide-react';
import { api, session } from '@/lib/api';
import { cn, ROLE_LABEL } from '@/lib/utils';
import { hosted } from '@/lib/deployment';
import PortalBrand from '@/components/PortalBrand';
import { PageIconContext } from '@/components/ui';

type Item = { to: string; label: string; icon: LucideIcon };
const STUDENT_NAV: { title: string; items: Item[] }[] = [
  { title: 'Académico', items: [
    { to: '/', label: 'Mi panel', icon: LayoutDashboard },
    { to: '/matricula', label: 'Matrícula', icon: BookOpenCheck },
    { to: '/notas', label: 'Notas e historial', icon: GraduationCap },
  ] },
  { title: 'Bienestar y servicios', items: [
    { to: '/becas', label: 'Becas', icon: HandCoins },
    { to: '/citas', label: 'Citas de bienestar', icon: Stethoscope },
    { to: '/gimnasio', label: 'Gimnasio', icon: Dumbbell },
  ] },
  { title: 'Mi cuenta', items: [
    { to: '/notificaciones', label: 'Notificaciones', icon: Bell },
    { to: '/sesiones', label: 'Mis sesiones', icon: KeyRound },
  ] },
];

const NAV: Record<string, Item[]> = {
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
    ...(!hosted ? [
      { to: '/stress-lab', label: 'Stress Lab', icon: Gauge },
      { to: '/comparacion', label: 'Comparar arquitecturas', icon: Scale },
      { to: '/monitoreo', label: 'Monitoreo', icon: Activity },
      { to: '/fallos', label: 'Simulación de fallos', icon: Zap },
    ] : []),
    { to: '/eventos', label: 'Eventos y auditoría', icon: History },
    { to: '/seguridad', label: 'Seguridad y sesiones', icon: ShieldCheck },
  ],
};

export default function Layout() {
  const user = session.user!;
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuCloseButton = useRef<HTMLButtonElement>(null);
  const isStudent = user.role === 'student';
  const sections = isStudent ? STUDENT_NAV : [{ title: '', items: NAV[user.role] ?? [] }];
  const items = sections.flatMap((section) => section.items);
  const current = items.find((item) => item.to === pathname);
  const role = ROLE_LABEL[user.role];
  const initials = user.fullName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('');

  function closeMenu() {
    setOpen(false);
    menuButton.current?.focus();
  }

  useEffect(() => {
    if (open) menuCloseButton.current?.focus();
  }, [open]);

  const logout = async () => {
    await api.post('/auth/logout').catch(() => undefined);
    session.clear();
    nav('/login');
  };

  return (
    <div className="min-h-screen">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2">
        Ir al contenido
      </a>
      <div className="mx-auto flex min-h-screen">
        {open && <button className="fixed inset-0 z-30 bg-slate-950/60 lg:hidden" type="button" aria-label="Cerrar menú" tabIndex={-1} onClick={closeMenu} />}
        <aside
          id="portal-sidebar"
          onKeyDown={(event) => { if (open && event.key === 'Escape') closeMenu(); }}
          className={cn(
            'fixed inset-y-0 left-0 z-40 w-[min(18rem,86vw)] shrink-0 text-white lg:sticky lg:top-0 lg:z-20 lg:block lg:h-[100dvh] lg:w-64',
            open ? 'block' : 'hidden',
          )}
        >
          <div className="flex h-full min-h-0 flex-col overflow-hidden border-r border-white/10 bg-gradient-to-b from-uleam-900 via-uleam-900 to-uleam-950 shadow-xl lg:shadow-none">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-5">
              <PortalBrand />
              <button ref={menuCloseButton} type="button" className="rounded-lg p-2 text-uleam-200 hover:bg-white/10 lg:hidden" aria-label="Cerrar menú" onClick={closeMenu}>
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 py-5" aria-label="Menú principal">
              {sections.map(({ title, items: links }) => (
                <div key={title} className="space-y-1">
                  {title && <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-uleam-300/90">{title}</p>}
                  {links.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => { if (open) closeMenu(); }}
                      className={({ isActive }) => cn(
                        'group relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                        'before:absolute before:-left-3 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-full before:bg-uleam-200 before:opacity-0 before:transition-opacity',
                        isActive
                          ? 'bg-white/[0.12] text-white ring-1 ring-inset ring-white/10 before:opacity-100'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white',
                      )}
                    >
                      <item.icon className="h-[17px] w-[17px] shrink-0 opacity-80 transition-opacity group-hover:opacity-100 group-aria-[current=page]:opacity-100" aria-hidden="true" />
                      <span className="flex-1">{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>
            <div className="shrink-0 border-t border-white/10 p-4">
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-uleam-400 to-uleam-600 text-xs font-semibold text-white ring-2 ring-white/10" aria-hidden="true">{initials}</div>
                <div className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{user.fullName}</span>
                  <span className="block truncate text-xs text-uleam-200">{role}</span>
                </div>
              </div>
              <button type="button" onClick={logout} className="mt-3 flex w-full items-center gap-2 rounded-lg py-2 pl-2 text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white">
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" /> Cerrar sesión
              </button>
            </div>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          {!hosted && (
            <div className="border-b border-amber-200/80 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900">
              Entorno académico de prueba · Datos ficticios
            </div>
          )}
          <header className="sticky top-0 z-10 flex min-h-16 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/85 px-4 backdrop-blur-md supports-[backdrop-filter]:bg-white/75 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                ref={menuButton}
                className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 lg:hidden"
                aria-controls="portal-sidebar"
                aria-expanded={open}
                aria-label="Abrir menú"
                type="button"
                onClick={() => setOpen(true)}
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <span className="hidden whitespace-nowrap text-slate-500 sm:block">{isStudent ? 'Portal del estudiante' : 'Portal académico'}</span>
                <ChevronRight className="hidden h-4 w-4 shrink-0 text-slate-400 sm:block" aria-hidden="true" />
                <span className="truncate font-semibold text-slate-800">{current?.label ?? role}</span>
              </div>
            </div>
            {isStudent && (
              <NavLink to="/notificaciones" aria-label="Notificaciones" className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:border-uleam-200 hover:bg-uleam-50">
                <Bell className="h-5 w-5" aria-hidden="true" />
              </NavLink>
            )}
          </header>
          <main id="contenido" tabIndex={-1} className="mx-auto max-w-[92rem] px-4 pb-12 pt-6 focus:outline-none sm:px-6 lg:px-8 lg:pt-9">
            <PageIconContext.Provider value={current?.icon ?? null}>
              <div key={pathname} className="animate-fade-in">
                <Outlet />
              </div>
            </PageIconContext.Provider>
          </main>
        </div>
      </div>
    </div>
  );
}
