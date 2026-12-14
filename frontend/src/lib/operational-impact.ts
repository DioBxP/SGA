export type Status = 'UP' | 'DEGRADED' | 'DOWN';

export interface Probe {
  status: Status;
  checks?: Record<string, string> | null;
}

export interface ServiceHealth {
  domain: string;
  target: 'legacy' | 'new';
  instances: Probe[];
}

export interface HealthSnapshot {
  legacy: Probe;
  services: ServiceHealth[];
  redis: string;
}

export function legacyImpact(snapshot: HealthSnapshot) {
  return {
    interrupted: snapshot.services.filter(({ target }) => target === 'legacy'),
    reachable: snapshot.services.filter(({ target, instances }) => target === 'new' && instances.some(({ status }) => status === 'UP')),
    unready: snapshot.services.filter(({ target, instances }) => target === 'new' && !instances.some(({ status }) => status === 'UP')),
  };
}

export function dependencyObservation(snapshot: HealthSnapshot, key: 'postgres' | 'rabbitmq') {
  const probes = [snapshot.legacy, ...snapshot.services.flatMap(({ instances }) => instances)];
  const values = probes.map(({ checks }) => checks?.[key]);
  return { up: values.filter((value) => value === 'UP').length, down: values.filter((value) => value === 'DOWN').length };
}
