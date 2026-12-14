import { useState } from 'react';
import { Badge, Card, Field, Table, inputCls } from '@/components/ui';
import { fmtNum } from '@/lib/utils';
import archive from '../../../docs/evidencia/experimentos-e5/resultados_E5_docker.json';

const EVIDENCE_URL = 'https://github.com/DioBxP/SGA/blob/main/docs/evidencia/experimentos-e5/';

const scenarios = {
  matricula: { label: 'Matrículas', criterion: 'p95 menor a 2 s, cero duplicados y cero paralelos sobreocupados.' },
  citas: { label: 'Citas médicas', criterion: 'Una cita persistida y cuatro rechazos por turno en los 20 turnos.' },
  becas: { label: 'Becas', criterion: '50 postulaciones únicas en el estado esperado y 50 reenvíos rechazados.' },
  degradacion: { label: 'Caída del legado', criterion: 'Todas las consultas válidas desde las rutas nuevas y p95 menor a 2 s en cada dominio.' },
  migracion: { label: 'Corte y reversión', criterion: 'Igualdad de conteos y huellas, con la nueva reserva o cita visible después de revertir.' },
} as const;

const variants: Record<string, string> = {
  monolith: 'Monolito', microservices: 'Microservicios', disponible: 'Dependencia disponible',
  degradado: 'Dependencia detenida', gym: 'Gimnasio', welfare: 'Bienestar',
};

export function DefenseEvidence() {
  const [scenario, setScenario] = useState<keyof typeof scenarios>('matricula');
  const rows = archive.experiments.filter((run) => run.scenario === scenario);
  const timingHeader = scenario === 'migracion' ? 'Copia y cambio de ruta' : 'p95 del cliente';

  return (
    <Card title="Evidencia E5 en Docker" subtitle={`${archive.count} corridas registradas con datos sintéticos.`}
      actions={<a className="text-sm font-semibold text-uleam-700 hover:underline" href={EVIDENCE_URL + 'RESULTADOS_DOCKER.md'} target="_blank" rel="noreferrer">Abrir el registro y sus conclusiones</a>}>
      <div className="space-y-4">
        <div className="max-w-xs">
          <Field label="Escenario">
            <select aria-label="Escenario" className={inputCls} value={scenario} onChange={(event) => setScenario(event.target.value as keyof typeof scenarios)}>
              {Object.entries(scenarios).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-sm text-slate-600">{scenarios[scenario].criterion}</p>
        <Table head={['Variante', 'Repetición', timingHeader, 'Resultado']}>
          {rows.map((run) => (
            <tr key={run.file}>
              <th scope="row" className="px-3 py-2 text-left font-medium">
                {variants[run.variant] ?? run.variant}{'users' in run && ` · ${fmtNum(run.users)} usuarios`}
              </th>
              <td className="px-3 py-2">{run.repetition}</td>
              <td className="px-3 py-2">{fmtNum('copyMs' in run ? run.copyMs : run.p95ms, 1)} ms</td>
              <td className="px-3 py-2"><Badge tone={run.reachedCriterion ? 'green' : 'amber'}>{run.reachedCriterion ? 'Cumplió' : 'No cumplió'}</Badge></td>
            </tr>
          ))}
        </Table>
      </div>
    </Card>
  );
}
