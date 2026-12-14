import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, ErrorAlert, Field, PageHeader, Spinner, Table, inputCls, useLoad, usePoll } from '@/components/ui';
import { api } from '@/lib/api';
import { hosted } from '@/lib/deployment';
import { dependencyObservation, legacyImpact, type HealthSnapshot } from '@/lib/operational-impact';
import { DOMAIN_LABEL } from '@/lib/utils';

const REPO = 'https://github.com/DioBxP/SGA/blob/main/';
const cell = 'px-3 py-2.5 align-top';
const link = 'font-semibold text-uleam-700 hover:underline';

const requirements = [
  ['E1 · Diagnóstico', 'Módulos, datos e integraciones del legado', 'legacy-monolith/src/modules', 'docs/arquitectura.md', '/arquitectura'],
  ['E2 · Calidad', 'Criterios de latencia, integridad y disponibilidad', 'docs/defensa/Defensa_SGA_2_0.pdf', 'docs/evidencia/experimentos-e5/RESULTADOS_DOCKER.md', '/resultados'],
  ['E3 · Arquitectura y ADR', 'Gateway, bases por dominio, seguridad y cuatro decisiones', 'docs/defensa/ADR_patrones_E5.md', 'docs/arquitectura.md', '/arquitectura'],
  ['E4 · Transición', 'Copia, verificación, cambio de ruta y reversión', 'api-gateway/src/main.ts', 'database/index.js', '/migracion'],
  ['E5 · Validación', 'Carga, Grafana, contraste de patrones y 36 corridas guardadas', 'stress-lab/src/main.ts', 'docs/evidencia/experimentos-e5/RESULTADOS_DOCKER.md', '/resultados'],
  ['E6 · Defensa', 'Recorrido demostrable y guion del equipo', 'docs/defensa/DEMOSTRACION.md', 'docs/defensa/Defensa_SGA_2_0.pdf', null],
] as const;

const components = {
  legacy: { label: 'Monolito', effect: 'Las rutas que todavía apuntan al monolito pierden su destino. El gateway conserva la ruta registrada.' },
  postgres: { label: 'PostgreSQL', effect: 'Las consultas y escrituras que dependen de datos fallan. El gateway puede conservar la última tabla de rutas en memoria.' },
  rabbitmq: { label: 'RabbitMQ', effect: 'Las notificaciones y la sincronización por eventos se retrasan. Las operaciones con outbox pueden confirmar y dejar el evento pendiente en PostgreSQL.' },
  redis: { label: 'Redis', effect: 'El gateway deja de aplicar su límite por usuario. El candado de dispositivo de Matrículas y la validación de sesiones pueden entrar en modo degradado. PostgreSQL conserva la protección de cupos.' },
  gateway: { label: 'API Gateway', effect: 'Los flujos de negocio del portal pierden su entrada común. Las páginas estáticas y el proxy separado del laboratorio pueden seguir accesibles si NGINX permanece activo.' },
  nginx: { label: 'NGINX', effect: 'El navegador pierde el portal y sus rutas públicas. Los procesos internos pueden seguir activos.' },
  stress: { label: 'Stress Lab', effect: 'Se interrumpen la generación de carga y el acceso al historial desde el laboratorio. Los servicios académicos y la evidencia publicada son independientes del generador.' },
  prometheus: { label: 'Prometheus', effect: 'Grafana deja de recibir series nuevas de Prometheus. Las transacciones del SGA siguen su ruta y los servicios mantienen sus propios contadores.' },
  grafana: { label: 'Grafana', effect: 'Se pierde el tablero. Prometheus puede seguir recolectando métricas y el SGA sigue atendiendo operaciones.' },
} as const;

type Component = keyof typeof components;

function Codes({ paths }: { paths: readonly string[] }) {
  return <div className="flex flex-wrap gap-x-3 gap-y-1">{paths.map((path) => (
    <a key={path} className={link} href={REPO.replace('/blob/', /\.[^/]+$/.test(path) ? '/blob/' : '/tree/') + path} target="_blank" rel="noreferrer">{path}</a>
  ))}</div>;
}

function DomainNames({ items }: { items: { domain: string }[] }) {
  return <span>{items.map(({ domain }) => DOMAIN_LABEL[domain] ?? domain).join(', ') || 'Ninguno'}</span>;
}

export default function ImplementationPage() {
  const { data, error, loading, reload } = useLoad(() => api.get<HealthSnapshot>('/admin/health'));
  usePoll(useCallback(() => { void reload(); }, [reload]), 8000);
  const [component, setComponent] = useState<Component>('legacy');
  const [domain, setDomain] = useState('gym');
  const impact = data && !error ? legacyImpact(data) : undefined;
  const selected = data && !error ? data.services.find((service) => service.domain === domain) : undefined;
  const observation = data && !error && (component === 'postgres' || component === 'rabbitmq')
    ? dependencyObservation(data, component) : undefined;

  return (
    <>
      <PageHeader title="Implementación e impacto" subtitle="Localiza cada entregable y revisa qué funciones dependen de cada proceso." />
      <div className="space-y-5">
        <Card title="Qué ocurre si un componente se apaga" subtitle="Estimación de solo lectura basada en la arquitectura y las rutas activas."
          actions={<Button variant="secondary" loading={loading} onClick={() => void reload()}>Actualizar rutas</Button>}>
          <div className="space-y-4">
            <ErrorAlert error={error} />
            {loading && !data && <Spinner label="Consultando rutas y estado" />}
            <div className="max-w-xs">
              <Field label="Componente">
                <select className={inputCls} value={component} onChange={(event) => setComponent(event.target.value as Component)}>
                  {Object.entries(components).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </Field>
            </div>
            <p className="text-sm text-slate-700">{components[component].effect}</p>
            {component === 'legacy' && impact && (
              <dl className="grid gap-3 sm:grid-cols-3">
                <div><dt><Badge tone="red">Rutas interrumpidas</Badge></dt><dd className="mt-2 text-sm"><DomainNames items={impact.interrupted} /></dd></div>
                <div><dt><Badge tone="green">Rutas nuevas con destino listo</Badge></dt><dd className="mt-2 text-sm"><DomainNames items={impact.reachable} /></dd></div>
                <div><dt><Badge tone="amber">Rutas nuevas sin destino listo</Badge></dt><dd className="mt-2 text-sm"><DomainNames items={impact.unready} /></dd></div>
              </dl>
            )}
            {component === 'legacy' && impact && <p className="text-xs text-slate-600">El retiro definitivo requiere verificar dependencias, tráfico, escrituras y recuperación del respaldo, incluso si todas las rutas apuntan a servicios nuevos.</p>}
            {observation && <p className="text-sm text-slate-600">Servicios que respondieron a la comprobación: {observation.up} con conexión y {observation.down} sin conexión.</p>}
            {component === 'redis' && data && !error && <Badge tone={data.redis === 'UP' ? 'green' : 'amber'}>{data.redis === 'UP' ? 'Redis operativo' : 'Redis sin conexión'}</Badge>}
          </div>
        </Card>

        <Card title="Destino por dominio" subtitle="El gateway consulta el estado de cada instancia. La disponibilidad de una instancia es distinta de la ruta que atiende al usuario.">
          <div className="max-w-xs">
            <Field label="Dominio">
              <select className={inputCls} value={domain} onChange={(event) => setDomain(event.target.value)}>
                {Object.entries(DOMAIN_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </Field>
          </div>
          {selected && <p className="mt-3 text-sm text-slate-700">
            {selected.target === 'legacy'
              ? 'El monolito atiende este dominio. Apagar sus instancias nuevas no cambia el destino activo.'
              : `El servicio nuevo atiende este dominio. Hay ${selected.instances.filter(({ status }) => status === 'UP').length} de ${selected.instances.length} instancias listas. Si todas se detienen, el dominio pierde su destino hasta que se recupere o se revierta de forma controlada.`}
          </p>}
          {!hosted && <Link className={`${link} mt-3 inline-block text-sm`} to="/fallos">Abrir simulación de fallos del laboratorio</Link>}
        </Card>

        <Card title="Cuatro patrones a prueba" subtitle="Compara los diagramas, el perfil de carga y los resultados de cada línea base y variante.">
          <a className={link} href="/Patrones_SGA.html" target="_blank" rel="noreferrer">Abrir diagramas y ADR</a>
        </Card>

        <Card title="Dónde está implementado">
          <Table head={['Entregable', 'Qué se demuestra', 'Código y evidencia', 'Pantalla']}>
            {requirements.map(([step, description, source, evidence, route]) => (
              <tr key={step}>
                <th scope="row" className={`${cell} text-left font-medium`}>{step}</th>
                <td className={cell}>{description}</td>
                <td className={cell}><Codes paths={[source, evidence]} /></td>
                <td className={cell}>{route && !hosted ? <Link className={link} to={route}>Abrir</Link> : '—'}</td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
