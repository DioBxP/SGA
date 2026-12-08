/**
 * Cliente HTTP del frontend. Todo pasa por /api (NGINX -> API Gateway), así que la interfaz no
 * sabe si responde el monolito o un servicio nuevo: esa es la gracia del Strangler Fig.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public kind: 'NEGOCIO' | 'TECNICO' | string = 'TECNICO',
    public details?: unknown,
    public target?: string | null,
  ) {
    super(message);
  }
}

const TOKEN_KEY = 'sga.token';
const USER_KEY = 'sga.user';
const DEVICE_KEY = 'sga.device';

/** Cada navegador tiene un id de dispositivo estable; cada pestaña su propia sesión (sessionStorage). */
export function deviceId(): string {
  let d = localStorage.getItem(DEVICE_KEY);
  if (!d) {
    d = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, d);
  }
  return d;
}
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac/.test(ua) ? 'macOS' : 'Linux';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  return `${br} en ${os}`;
}

export const session = {
  get token() {
    return sessionStorage.getItem(TOKEN_KEY);
  },
  get user(): SessionUser | null {
    const raw = sessionStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  },
  save(token: string, user: SessionUser) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  },
};

export interface SessionUser {
  id: number;
  username: string;
  fullName: string;
  role: 'student' | 'teacher' | 'academic_admin' | 'welfare_staff' | 'infra_admin';
  studentId: number | null;
  teacherId: number | null;
  issuer?: string;
}

export interface CallInfo<T> {
  data: T;
  status: number;
  target: string | null; // legacy | new (cabecera x-sga-target del gateway)
  ms: number;
}

export async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<CallInfo<T>> {
  const t0 = performance.now();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(session.token ? { authorization: `Bearer ${session.token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'SIN_CONEXION', 'No hay conexión con el servidor', 'TECNICO');
  }
  const target = res.headers.get('x-sga-target');
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (res.status === 401 && session.token && path !== '/auth/login') {
    session.clear();
    window.location.href = '/login?expirada=1';
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? 'ERROR', data?.message ?? `Error ${res.status}`, data?.kind ?? (res.status >= 500 ? 'TECNICO' : 'NEGOCIO'), data?.details, target);
  }
  return { data, status: res.status, target, ms: Math.round(performance.now() - t0) };
}

export const api = {
  get: <T = any>(p: string) => call<T>('GET', p).then((r) => r.data),
  post: <T = any>(p: string, b?: unknown, h?: Record<string, string>) => call<T>('POST', p, b ?? {}, h).then((r) => r.data),
  put: <T = any>(p: string, b?: unknown) => call<T>('PUT', p, b ?? {}).then((r) => r.data),
  patch: <T = any>(p: string, b?: unknown) => call<T>('PATCH', p, b ?? {}).then((r) => r.data),
  del: <T = any>(p: string) => call<T>('DELETE', p).then((r) => r.data),
};
