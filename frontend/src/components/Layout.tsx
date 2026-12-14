import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft, ChevronDown, ChevronRight, LayoutDashboard, BookOpenCheck, GraduationCap, HandCoins, Stethoscope, Dumbbell, ShieldCheck, LogOut, Menu, X, Users,
  ClipboardList, TrendingUp, CalendarCheck2, GitBranch, Network, Activity, Gauge, Scale, Zap, History, KeyRound, Bell,
  type LucideIcon,
} from 'lucide-react';
import { api, session } from '@/lib/api';
import { cn, ROLE_LABEL } from '@/lib/utils';
import { hosted } from '@/lib/deployment';
import PortalBrand from '@/components/PortalBrand';
import { PageIconContext } from '@/components/ui';

type Item = { to: string; label: string; icon: LucideIcon };
type Section = { title: string; items: Item[]; expandable?: boolean };

const NAV: Record<string, Section[]> = {
  student: [
    { title: 'Académico', items: [
      { to: '/', label: 'Mi panel', icon: LayoutDashboard },
      { to: '/matricula', label: 'Matrícula', icon: BookOpenCheck },
      { to: '/notas', label: 'Notas e historial', icon: GraduationCap },
    ] },
    { title: 'Trámites y servicios', expandable: true, items: [
      { to: '/becas', label: 'Becas', icon: HandCoins },
      { to: '/citas', label: 'Citas de bienestar', icon: Stethoscope },
      { to: '/gimnasio', label: 'Gimnasio', icon: Dumbbell },
    ] },
    { title: 'Mi cuenta', expandable: true, items: [
      { to: '/notificaciones', label: 'Notificaciones', icon: Bell },
      { to: '/sesiones', label: 'Mis sesiones', icon: KeyRound },
    ] },
  ],
  teacher: [{ title: '', items: [{ to: '/', label: 'Mis paralelos y notas', icon: ClipboardList }] }],
  academic_admin: [
    { title: 'Gestión académica', items: [
      { to: '/', label: 'Seguimiento de matrícula', icon: LayoutDashboard },
      { to: '/paralelos', label: 'Paralelos y cupos', icon: ClipboardList },
      { to: '/estudiantes', label: 'Estudiantes', icon: Users },
    ] },
    { title: 'Otros trámites', expandable: true, items: [
      ...(hosted ? [{ to: '/cuentas', label: 'Cuentas', icon: KeyRound }] : []),
      { to: '/promocion', label: 'Promoción', icon: TrendingUp },
      { to: '/becas-revision', label: 'Becas', icon: HandCoins },
    ] },
  ],
  welfare_staff: [{ title: 'Bienestar', items: [
    { to: '/', label: 'Agenda de citas', icon: CalendarCheck2 },
    { to: '/becas-revision', label: 'Revisión de becas', icon: HandCoins },
  ] }],
  infra_admin: [
    { title: hosted ? 'Operación del servidor' : 'Recorrido del laboratorio', items: hosted
      ? [{ to: '/', label: 'Servicios y rutas', icon: Network }]
      : [
        { to: '/', label: 'Migrar un servicio', icon: GitBranch },
        { to: '/pruebas-matricula', label: 'Probar Matrículas', icon: Gauge },
        { to: '/resultados', label: 'Ver resultados', icon: Scale },
      ],
    },
    { title: 'Herramientas avanzadas', expandable: true, items: [
      ...(!hosted ? [
        { to: '/arquitectura', label: 'Arquitectura en vivo', icon: Network },
        { to: '/migracion', label: 'Migración por dominio', icon: ArrowRightLeft },
        { to: '/stress-lab', label: 'Stress Lab personalizado', icon: Gauge },
        { to: '/monitoreo', label: 'Monitoreo', icon: Activity },
        { to: '/fallos', label: 'Simulación de fallos', icon: Zap },
      ] : []),
      { to: '/implementacion', label: 'Implementación e impacto', icon: ClipboardList },
      { to: '/eventos', label: 'Eventos y auditoría', icon: History },
      { to: '/seguridad', label: 'Seguridad y sesiones', icon: ShieldCheck },
    ] },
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
  const sections = NAV[user.role] ?? [];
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
            'fixed left-0 top-0 z-40 w-[min(18rem,86vw)] shrink-0 self-start overflow-hidden text-white lg:sticky lg:z-20 lg:block lg:w-64',
            open ? 'block' : 'hidden',
          )}
        >
          <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden border-r border-white/10 bg-gradient-to-b from-uleam-900 via-uleam-900 to-uleam-950 shadow-xl lg:shadow-none">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-5">
              <PortalBrand />
              <button ref={menuCloseButton} type="button" className="rounded-lg p-2 text-uleam-200 hover:bg-white/10 lg:hidden" aria-label="Cerrar menú" onClick={closeMenu}>
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="min-h-0 min-w-0 space-y-4 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4" aria-label="Menú principal">
              {sections.map(({ title, items: links, expandable }) => {
                const menuLinks = links.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => { if (open) closeMenu(); }}
                      className={({ isActive }) => cn(
                        'group relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium leading-5 transition-colors',
                        'before:absolute before:-left-3 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-full before:bg-uleam-200 before:opacity-0 before:transition-opacity',
                        isActive
                          ? 'bg-white/[0.12] text-white ring-1 ring-inset ring-white/10 before:opacity-100'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white',
                      )}
                    >
                      <item.icon className="h-[17px] w-[17px] shrink-0 opacity-80 transition-opacity group-hover:opacity-100 group-aria-[current=page]:opacity-100" aria-hidden="true" />
                      <span className="min-w-0 flex-1 break-words">{item.label}</span>
                    </NavLink>
                ));
                if (expandable) {
                  return (
                    <details key={title} className="group/menu rounded-lg" open={links.some((item) => item.to === pathname) || undefined}>
                      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 text-sm font-semibold text-uleam-200 hover:bg-white/10 focus-visible:outline-white [&::-webkit-details-marker]:hidden">
                        {title}
                        <ChevronDown className="h-4 w-4 shrink-0 group-open/menu:rotate-180" aria-hidden="true" />
                      </summary>
                      <div className="mt-1 space-y-1">{menuLinks}</div>
                    </details>
                  );
                }
                return (
                  <div key={title} className="space-y-1">
                    {title && <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-uleam-300/90">{title}</p>}
                    {menuLinks}
                  </div>
                );
              })}
            </nav>
            <footer className="min-w-0 border-t border-white/10 bg-uleam-950 p-4">
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-uleam-400 to-uleam-600 text-xs font-semibold text-white ring-2 ring-white/10" aria-hidden="true">{initials}</div>
                <div className="min-w-0">
                  <span className="block truncate text-sm font-semibold leading-5" title={user.fullName}>{user.fullName}</span>
                  <span className="block truncate text-xs leading-5 text-uleam-200">{role}</span>
                </div>
              </div>
              <button type="button" onClick={logout} className="mt-2 flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium leading-5 text-slate-300 hover:bg-white/10 hover:text-white">
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" /> Cerrar sesión
              </button>
            </footer>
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
