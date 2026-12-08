/**
 * Aislamiento de fallos: si Gimnasio se cae, Matrícula y Calificaciones siguen funcionando.
 * Si Redis se cae, la matrícula sigue (modo degradado) y la base de datos mantiene las garantías.
 *  - En Docker usa la API del Stress Lab (lista cerrada de contenedores).
 *  - En modo local (scripts/local-start.sh) detiene y reinicia el proceso correspondiente.
 */
import { spawn, execFileSync } from 'child_process';
import { http, token, preset, check, note, finish, uuid, db, PERIOD } from './_helpers.mjs';

const DOCKER = process.env.SGA_MODE === 'docker';
const LAB = process.env.LAB_URL || (DOCKER ? 'http://localhost/api/lab' : 'http://localhost:3100/lab');
const admin = await token('infra', { deviceId: 'test-infra-faults' });

async function stopGym() {
  if (DOCKER) return http('POST', '/chaos', { base: LAB, token: admin, body: { target: 'sga-gym', action: 'stop' } });
  execFileSync('pkill', ['-f', 'services/gym/dist/main.js']);
}
async function startGym() {
  if (DOCKER) return http('POST', '/chaos', { base: LAB, token: admin, body: { target: 'sga-gym', action: 'start' } });
  // Mismo entorno que scripts/local-start.sh (en especial JWT_SECRET, o el servicio rechazaría los tokens)
  const env = { ...process.env, PORT: '3009', JWT_SECRET: process.env.JWT_SECRET || 'desarrollo-local-cambiar', GATEWAY_URL: process.env.GATEWAY_URL || 'http://localhost:8080/api' };
  const child = spawn('node', ['services/gym/dist/main.js'], { env, detached: true, stdio: 'ignore' });
  child.unref();
}
async function stopRedis() {
  if (DOCKER) return http('POST', '/chaos', { base: LAB, token: admin, body: { target: 'sga-redis', action: 'stop' } });
  execFileSync('redis-cli', ['shutdown', 'nosave']);
}
async function startRedis() {
  if (DOCKER) return http('POST', '/chaos', { base: LAB, token: admin, body: { target: 'sga-redis', action: 'start' } });
  execFileSync('redis-server', ['--daemonize', 'yes', '--save', '', '--appendonly', 'no']);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await preset(admin, 'microservices');
await db.resetEnrollmentPeriod(PERIOD);
const student = await token('e00031', { deviceId: 'test-fault-student' });

// ---------------------------------------------------------------- Gimnasio caído
await stopGym();
await wait(1500);
const gym = await http('GET', '/api/gym/slots', { token: student });
check('Con Gimnasio caído, su ruta responde 503 controlado (sin colgarse)', gym.status === 503 && gym.ms < 3000, { status: gym.status, ms: Math.round(gym.ms) });
const offer = await http('GET', '/api/enrollment/offer', { token: student });
const s = offer.json?.subjects?.find((x) => x.canEnroll);
const enr = s ? await http('POST', '/api/enrollment/enrollments', { token: student, body: { sectionId: s.sections[0].id }, headers: { 'idempotency-key': uuid() } }) : { status: 0 };
check('Con Gimnasio caído, Matrícula sigue funcionando', offer.status === 200 && enr.status === 201, { oferta: offer.status, matricula: enr.status });
const grades = await http('GET', '/api/grades/mine', { token: student });
check('Con Gimnasio caído, Calificaciones sigue funcionando', grades.status === 200);
const notif = await http('GET', '/api/notifications/mine', { token: student });
check('Con Gimnasio caído, Notificaciones sigue funcionando', notif.status === 200);

await startGym();
let back = { status: 0 };
for (let i = 0; i < 30 && back.status !== 200; i++) {
  await wait(1000);
  back = await http('GET', '/api/gym/slots', { token: student });
}
check('Gimnasio se recupera al reiniciarse, sin intervención en los demás', back.status === 200);

// ---------------------------------------------------------------- Redis caído
await stopRedis();
await wait(1500);
const t2 = await http('POST', '/api/auth/login', { body: { username: 'e00032', password: 'Uleam2027!', deviceId: `redis-${uuid()}`, forceLogoutOthers: true } });
check('Con Redis caído se puede iniciar sesión (sesión guardada en PostgreSQL)', t2.status === 200, t2.status);
const lock = t2.status === 200 ? await http('POST', '/api/enrollment/lock', { token: t2.json.token }) : null;
note('Candado de dispositivo con Redis caído', lock?.json);
const off2 = t2.status === 200 ? await http('GET', '/api/enrollment/offer', { token: t2.json.token }) : null;
const s2 = off2?.json?.subjects?.find((x) => x.canEnroll);
const key = uuid();
const e2 = s2 ? await Promise.all([1, 2, 3].map(() => http('POST', '/api/enrollment/enrollments', { token: t2.json.token, body: { sectionId: s2.sections[0].id }, headers: { 'idempotency-key': key } }))) : [];
check('Con Redis caído la matrícula funciona y sigue sin duplicar (garantía en PostgreSQL)', e2.filter((r) => r.status === 201).length === 1 && e2.every((r) => r.status < 300), e2.map((r) => r.status));
await startRedis();
await wait(3000);
const after = await http('GET', '/api/auth/me', { token: t2.json?.token });
check('Al volver Redis, las sesiones se resincronizan y el token sigue válido', after.status === 200, after.status);

await preset(admin, 'restore');
await db.resetEnrollmentPeriod(PERIOD);
finish('aislamiento-de-fallos');
