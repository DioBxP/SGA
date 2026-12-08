import { BusinessError } from './errors';

/** Validación mínima de entradas (sin dependencias extra). Lanza 400 con mensaje claro. */
export function reqInt(v: unknown, field: string, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw new BusinessError(400, 'DATO_INVALIDO', `El campo ${field} debe ser un entero entre ${min} y ${max}`);
  }
  return n;
}

export function reqStr(v: unknown, field: string, maxLen = 500, minLen = 1): string {
  if (typeof v !== 'string' || v.trim().length < minLen || v.length > maxLen) {
    throw new BusinessError(400, 'DATO_INVALIDO', `El campo ${field} es obligatorio (máximo ${maxLen} caracteres)`);
  }
  return v.trim();
}

export function optStr(v: unknown, field: string, maxLen = 500): string | null {
  if (v === undefined || v === null || v === '') return null;
  return reqStr(v, field, maxLen);
}

export function reqEnum<T extends string>(v: unknown, field: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !values.includes(v as T)) {
    throw new BusinessError(400, 'DATO_INVALIDO', `El campo ${field} debe ser uno de: ${values.join(', ')}`);
  }
  return v as T;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function reqUuid(v: unknown, field: string): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new BusinessError(400, 'DATO_INVALIDO', `El campo ${field} debe ser un UUID`);
  return v.toLowerCase();
}

export function page(q: { page?: string; size?: string }) {
  const size = Math.min(Math.max(Number(q.size) || 20, 1), 100);
  const p = Math.max(Number(q.page) || 1, 1);
  return { limit: size, offset: (p - 1) * size, page: p, size };
}
