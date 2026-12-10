import { session } from '@/lib/api';

export const ARCHITECTURE_LABEL = {
  monolith: 'Monolito',
  current: 'Arquitectura actual',
  microservices: 'Microservicios',
} as const;

export type LabArchitecture = keyof typeof ARCHITECTURE_LABEL;

export interface IntegritySummary {
  confirmed?: number;
  duplicates?: number;
  overbookedSections?: number;
}

export interface ComparisonRun {
  id: string;
  architecture: LabArchitecture;
  status: 'EN_COLA' | 'EJECUTANDO' | 'COMPLETADA' | 'FALLIDA' | 'DETENIDA';
  startedAt: string;
  error?: string | null;
  params: { comparisonId?: string; vus: number; durationS: number; rampS: number; engine: string; environment?: string };
  summary?: { latencyMs?: { p95?: number | null }; outcomes?: { technical?: number } } | null;
  verification?: { error?: string; legacy?: IntegritySummary; nuevo?: IntegritySummary } | null;
}

// Resumen de los JSON publicados en docs/evidencia/stress-lab.
export const ARCHIVED_RESULTS = [
  {
    "architecture": "monolith",
    "vus": 500,
    "p95": 909.1,
    "technical": 0,
    "duplicates": 0,
    "overbookedSections": 0,
    "file": "500-monolito.json"
  },
  {
    "architecture": "current",
    "vus": 500,
    "p95": 1231,
    "technical": 0,
    "duplicates": 0,
    "overbookedSections": 0,
    "file": "500-hibrida.json"
  },
  {
    "architecture": "microservices",
    "vus": 500,
    "p95": 1357,
    "technical": 0,
    "duplicates": 0,
    "overbookedSections": 0,
    "file": "500-microservicios.json"
  },
  {
    "architecture": "monolith",
    "vus": 1000,
    "p95": 3593.9,
    "technical": 0,
    "duplicates": 0,
    "overbookedSections": 1,
    "file": "1000-monolito.json"
  },
  {
    "architecture": "current",
    "vus": 1000,
    "p95": 4985.7,
    "technical": 0,
    "duplicates": 0,
    "overbookedSections": 1,
    "file": "1000-hibrida.json"
  },
  {
    "architecture": "microservices",
    "vus": 1000,
    "p95": 4819.1,
    "technical": 34,
    "duplicates": 0,
    "overbookedSections": 0,
    "file": "1000-microservicios.json"
  }
] as const;

export async function downloadLabResult(id: string, format: 'csv' | 'json') {
  const response = await fetch('/api/lab/tests/' + encodeURIComponent(id) + '/export?format=' + format, {
    headers: { authorization: 'Bearer ' + session.token },
  });
  if (!response.ok) throw new Error('No se pudo descargar la corrida (' + response.status + ').');
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = 'sga-prueba-' + id.slice(0, 8) + '.' + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
