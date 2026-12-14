/**
 * Simulación de fallos mediante la API de Docker Engine (socket local).
 * SEGURIDAD: solo actúa sobre contenedores con la etiqueta sga.chaos=true definida en
 * docker-compose.yml, y solo con acciones de una lista cerrada. Nunca ejecuta comandos libres.
 */
import http from 'http';
import { existsSync } from 'fs';

const SOCKET = process.env.DOCKER_SOCKET || '/var/run/docker.sock';
export const ACTIONS = ['stop', 'start', 'restart', 'limit', 'isolate', 'reconnect'] as const;
export type ChaosAction = (typeof ACTIONS)[number];

export const dockerAvailable = () => process.env.CHAOS_ENABLED !== 'false' && existsSync(SOCKET);

function call(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = http.request(
      { socketPath: SOCKET, path: `/v1.43${path}`, method, headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {} },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let data: any = raw;
          try {
            data = raw ? JSON.parse(raw) : null;
          } catch {
            /* texto plano */
          }
          resolve({ status: res.statusCode ?? 0, data });
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error('Docker no respondió')));
    if (payload) req.write(payload);
    req.end();
  });
}

export async function chaosTargets(): Promise<Array<{ name: string; service: string; state: string; status: string }>> {
  const filters = encodeURIComponent(JSON.stringify({ label: ['sga.chaos=true'] }));
  const r = await call('GET', `/containers/json?all=1&filters=${filters}`);
  return (r.data as any[]).map((c) => ({
    name: String(c.Names[0]).replace(/^\//, ''), service: c.Labels['com.docker.compose.service'] ?? '', state: c.State, status: c.Status,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function chaos(target: string, action: ChaosAction, opts: { cpus?: number; memoryMb?: number } = {}) {
  const allowed = await chaosTargets();
  const t = allowed.find((x) => x.name === target);
  if (!t) throw Object.assign(new Error(`Contenedor no permitido: ${target}`), { status: 403 });
  const name = encodeURIComponent(t.name);
  let r: { status: number; data: any };
  if (action === 'stop') r = await call('POST', `/containers/${name}/stop?t=3`);
  else if (action === 'start') r = await call('POST', `/containers/${name}/start`);
  else if (action === 'restart') r = await call('POST', `/containers/${name}/restart?t=3`);
  else if (action === 'limit') {
    const cpus = Math.min(Math.max(Number(opts.cpus) || 1, 0.1), 8);
    const mem = Math.min(Math.max(Number(opts.memoryMb) || 512, 128), 8192);
    r = await call('POST', `/containers/${name}/update`, { NanoCpus: Math.round(cpus * 1e9), Memory: mem * 1048576, MemorySwap: mem * 1048576 * 2 });
  } else {
    const info = await call('GET', `/containers/${name}/json`);
    const net = Object.keys(info.data?.NetworkSettings?.Networks ?? {})[0] || process.env.DOCKER_NETWORK || 'sga_backend';
    r = action === 'isolate'
      ? await call('POST', `/networks/${encodeURIComponent(net)}/disconnect`, { Container: t.name, Force: true })
      : await call('POST', `/networks/${encodeURIComponent(net)}/connect`, {
          Container: t.name,
          EndpointConfig: { Aliases: t.service ? [t.service] : [] },
        });
  }
  if (r.status >= 400) throw Object.assign(new Error(`Docker respondió ${r.status}: ${JSON.stringify(r.data)}`), { status: 502 });
  return { target: t.name, action, ok: true };
}
