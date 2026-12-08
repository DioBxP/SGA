/** Lectura centralizada de variables de entorno. Ningún secreto se codifica en el código. */
export function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    if (fallback === undefined) throw new Error(`Falta la variable de entorno ${name}`);
    return fallback;
  }
  return v;
}

export function envInt(name: string, fallback: number): number {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) throw new Error(`La variable ${name} debe ser un entero`);
  return n;
}

export function envBool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (!v) return fallback;
  return ['1', 'true', 'yes', 'si'].includes(v.toLowerCase());
}

/** Período académico vigente usado por matrícula, notas y promoción. */
export const CURRENT_PERIOD = () => env('ACADEMIC_PERIOD', '2027-1');
