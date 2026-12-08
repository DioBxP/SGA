import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const TZ = 'America/Guayaquil';
export const fmtDateTime = (d?: string | null) =>
  d ? new Date(d).toLocaleString('es-EC', { timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('es-EC', { timeZone: TZ, weekday: 'short', day: '2-digit', month: 'short' }) : '—';
export const fmtTime = (d?: string | null) =>
  d ? new Date(d).toLocaleTimeString('es-EC', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtNum = (n?: number | null, digits = 0) =>
  n === null || n === undefined ? '—' : n.toLocaleString('es-EC', { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const ROLE_LABEL: Record<string, string> = {
  student: 'Estudiante',
  teacher: 'Docente',
  academic_admin: 'Secretaría Académica',
  welfare_staff: 'Bienestar Estudiantil',
  infra_admin: 'Infraestructura',
};

export const DOMAIN_LABEL: Record<string, string> = {
  gym: 'Gimnasio', welfare: 'Bienestar', scholarships: 'Becas', notifications: 'Notificaciones', students: 'Estudiantes',
  academic: 'Gestión académica', grades: 'Calificaciones', promotion: 'Promoción', auth: 'Autenticación', enrollment: 'Matrículas',
};

/** Fecha local (Ecuador) en formato YYYY-MM-DD, para filtros. */
export const localDay = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
};
