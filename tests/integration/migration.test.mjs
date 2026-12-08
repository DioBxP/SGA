/**
 * Migración y reversión Strangler Fig sobre el sistema real:
 *  - dependencias obligatorias, solo lectura del monolito tras migrar, verificación de integridad,
 *  - lo escrito en el servicio nuevo sobrevive a la reversión,
 *  - coexistencia: mientras Gimnasio está en el servicio nuevo, matrícula sigue en el monolito.
 */
import { http, token, check, note, finish, uuid } from './_helpers.mjs';

const admin = await token('infra', { deviceId: 'test-infra-mig' });
const student = await token('e00021', { deviceId: 'test-mig-student' });
const routes = async () => Object.fromEntries((await http('GET', '/api/admin/routes', { token: admin })).json.items.map((r) => [r.domain, r]));

let r0 = await routes();
if (r0.gym.target === 'new') await http('POST', '/api/admin/routes/gym/rollback', { token: admin });

// 1) Dependencias
const blocked = await http('POST', '/api/admin/routes/enrollment/migrate', { token: admin });
check('Matrícula no se puede migrar antes que sus dependencias', blocked.status === 409 && blocked.json.error === 'DEPENDENCIAS_PENDIENTES', blocked.json?.details);

// 2) Migrar Gimnasio
const before = await http('GET', '/api/gym/slots', { token: student });
check('Antes de migrar, Gimnasio responde desde el monolito', before.target === 'legacy');
const mig = await http('POST', '/api/admin/routes/gym/migrate', { token: admin });
check('Migración de Gimnasio verificada (conteos y huellas iguales)', mig.status === 200 && mig.json.verification.ok, mig.json?.verification?.tables);
note('Duración de la migración (incluye 3 s de drenaje)', `${mig.json?.ms} ms`);

const slots = await http('GET', '/api/gym/slots', { token: student });
check('Después de migrar, Gimnasio responde desde el servicio nuevo', slots.target === 'new');
const slot = slots.json.items.find((s) => s.available > 0);
const resv = await http('POST', '/api/gym/reservations', { token: student, body: { slotId: slot.id }, headers: { 'idempotency-key': uuid() } });
check('Reserva creada en el servicio nuevo', resv.status === 201 && resv.target === 'new');

// 3) Un solo escritor: el monolito ya no acepta escrituras de Gimnasio
const direct = await http('POST', '/gym/reservations', { base: process.env.LEGACY_URL || 'http://localhost:4000', token: student, body: { slotId: slot.id } });
if (direct.status === 0) note('Escritura directa al monolito', 'omitida: el puerto del monolito no está publicado (Docker); defina LEGACY_URL para probarla');
else check('El monolito rechaza escrituras de un dominio migrado', direct.status === 503 && direct.json.error === 'DOMINIO_MIGRADO', direct.json?.error);

// 4) Coexistencia
const offer = await http('GET', '/api/enrollment/offer', { token: student });
check('Coexistencia: Matrícula sigue respondiendo desde el monolito', offer.status === 200 && offer.target === 'legacy');

// 5) Reversión: la reserva hecha en el servicio nuevo debe existir en el monolito
const rb = await http('POST', '/api/admin/routes/gym/rollback', { token: admin });
check('Reversión completada', rb.status === 200 && rb.json.target === 'legacy', rb.json?.report?.tables);
const mine = await http('GET', '/api/gym/reservations/mine', { token: student });
check('La reserva hecha en el servicio nuevo se conserva tras revertir', mine.target === 'legacy' && mine.json.items.some((x) => x.id === resv.json.reservation.id));
const ver = await http('POST', '/api/admin/routes/gym/verify', { token: admin });
check('Tras revertir, monolito y servicio coinciden', ver.json.ok, ver.json.tables);

// 6) Revertir un dominio del que dependen otros ya migrados está bloqueado
r0 = await routes();
for (const d of ['students', 'academic']) if (r0[d].target !== 'new') await http('POST', `/api/admin/routes/${d}/migrate`, { token: admin });
const migGrades = await http('POST', '/api/admin/routes/grades/migrate', { token: admin });
check('Calificaciones migra una vez migradas sus dependencias', migGrades.status === 200, migGrades.json?.verification?.ok);
const rbStudents = await http('POST', '/api/admin/routes/students/rollback', { token: admin });
check('No se puede revertir Estudiantes mientras Calificaciones (que depende de él) está migrado', rbStudents.status === 409 && rbStudents.json.error === 'DEPENDIENTES_MIGRADOS');
for (const d of ['grades', 'academic', 'students']) await http('POST', `/api/admin/routes/${d}/rollback`, { token: admin });
const final = await routes();
check('Estado final: todo de vuelta en el monolito', Object.values(final).every((r) => r.target === 'legacy' && !r.legacyReadOnly));
finish('migracion');
