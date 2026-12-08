/**
 * Pruebas de seguridad (OWASP Top 10:2025: control de acceso, autenticación, inyección, configuración).
 */
import { http, token, preset, check, finish, uuid } from './_helpers.mjs';

const admin = await token('infra', { deviceId: 'test-infra-sec' });
await preset(admin, 'microservices');
const student = await token('e00041', { deviceId: 'test-sec-student' });

check('Sin token: 401', (await http('GET', '/api/enrollment/mine')).status === 401);
const tampered = student.slice(0, -4) + (student.endsWith('AAAA') ? 'BBBB' : 'AAAA');
check('Token alterado: 401', (await http('GET', '/api/enrollment/mine', { token: tampered })).status === 401);
check('Estudiante no accede a la administración del gateway: 403', (await http('GET', '/api/admin/routes', { token: student })).status === 403);
check('Estudiante no ve el perfil de otro estudiante: 403', (await http('GET', '/api/students/42', { token: student })).status === 403);
check('Estudiante no ve notas clínicas: 403', (await http('GET', '/api/welfare/appointments/1/notes', { token: student })).status === 403);
check('Estudiante no modifica calificaciones: 403', (await http('PUT', '/api/grades/1', { token: student, body: { partial1: 10 } })).status === 403);
check('Estudiante no usa el Stress Lab: 403', (await http('GET', '/config', { base: process.env.LAB_URL || 'http://localhost:3100/lab', token: student })).status === 403);

const staff = await token('admin.academico', { deviceId: 'test-sec-staff' });
const inj = await http('GET', `/api/students?q=${encodeURIComponent("' OR 1=1; DROP TABLE students; --")}`, { token: staff });
check('Inyección SQL en búsqueda: consulta parametrizada, sin error ni fuga', inj.status === 200 && inj.json.items.length === 0, inj.json?.total);
check('Entrada inválida: 400 con mensaje claro', (await http('POST', '/api/enrollment/enrollments', { token: student, body: { sectionId: 'abc' } })).status === 400);
check('Clave de idempotencia con formato inválido: 400', (await http('POST', '/api/enrollment/enrollments', { token: student, body: { sectionId: 1 }, headers: { 'idempotency-key': 'no-es-uuid' } })).status === 400);

// Fuerza bruta: tras 5 intentos fallidos, bloqueo temporal (servicio nuevo de Autenticación)
const victim = 'e00042';
const fails = [];
for (let i = 0; i < 6; i++) fails.push((await http('POST', '/api/auth/login', { body: { username: victim, password: `mala-${i}` } })).status);
const locked = await http('POST', '/api/auth/login', { body: { username: victim, password: 'Uleam2027!' } });
check('Bloqueo temporal tras 5 intentos fallidos (429), aun con la contraseña correcta', locked.status === 429, { intentos: fails, despues: locked.status });

// Revocación inmediata (solo posible en el servicio nuevo)
const sessions = await http('GET', '/api/auth/sessions', { token: student });
const me = sessions.json.sessions[0];
await http('DELETE', `/api/auth/sessions/${me.id}`, { token: student });
check('Una sesión revocada deja de funcionar al instante', (await http('GET', '/api/enrollment/mine', { token: student })).status === 401);

// Rate limit por usuario
const s2 = await token('e00043', { deviceId: 'test-sec-rl' });
const burst = await Promise.all(Array.from({ length: 30 }, () => http('POST', '/api/enrollment/lock', { token: s2 })));
check('Rate limit por usuario: más de 20 escrituras en 10 s reciben 429', burst.some((r) => r.status === 429), { respuestas429: burst.filter((r) => r.status === 429).length });

// Encabezados que no revelan tecnología
const h = await fetch(`${process.env.SGA_URL || 'http://localhost:8080'}/health`);
check('El gateway no expone X-Powered-By', !h.headers.get('x-powered-by'));
void uuid;
await preset(admin, 'restore');
finish('seguridad');
