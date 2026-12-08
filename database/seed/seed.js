#!/usr/bin/env node
'use strict';
/**
 * Datos ficticios REPRODUCIBLES para la demostración (semilla fija 2027).
 *   5000 estudiantes, 200 docentes, 10 facultades, 20 carreras, 100 asignaturas,
 *   300 paralelos con cupos limitados, horarios, turnos de citas, turnos de gimnasio y becas.
 *
 * Uso:
 *   node database/seed/seed.js            -> crea bases y esquemas, carga el monolito y replica a los servicios nuevos
 *   node database/seed/seed.js --reset    -> borra las bases (menos el historial del Stress Lab) y empieza de cero
 *   node database/seed/seed.js --reset-all-> borra también el historial del Stress Lab
 *   node database/seed/seed.js --no-mirror-> solo carga el monolito (estado real "antes de migrar")
 *
 * Todos los usuarios de prueba usan la contraseña: Uleam2027!
 */
const bcrypt = require('bcryptjs');
const db = require('..');

const args = new Set(process.argv.slice(2));
const PERIOD = process.env.ACADEMIC_PERIOD || '2027-1';
const PREVIOUS_PERIODS = ['2026-2', '2026-1', '2025-2', '2025-1', '2024-2'];
const PASSWORD = 'Uleam2027!';

// PRNG determinista (mulberry32)
let seed = 2027;
function rnd() {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const round2 = (n) => Math.round(n * 100) / 100;

const FACULTIES = [
  ['FCI', 'Ciencias Informáticas', [['SOF', 'Ingeniería de Software'], ['TIC', 'Tecnologías de la Información']]],
  ['FIN', 'Ingeniería', [['CIV', 'Ingeniería Civil'], ['ELE', 'Ingeniería Eléctrica']]],
  ['FCA', 'Ciencias Administrativas', [['ADM', 'Administración de Empresas'], ['CON', 'Contabilidad y Auditoría']]],
  ['FCS', 'Ciencias de la Salud', [['ENF', 'Enfermería'], ['MED', 'Medicina']]],
  ['FED', 'Educación', [['EDB', 'Educación Básica'], ['PIN', 'Pedagogía de los Idiomas']]],
  ['FDE', 'Derecho y Ciencias Sociales', [['DER', 'Derecho'], ['TSO', 'Trabajo Social']]],
  ['FAR', 'Arquitectura y Diseño', [['ARQ', 'Arquitectura'], ['DGR', 'Diseño Gráfico']]],
  ['FTU', 'Turismo y Hotelería', [['TUR', 'Turismo'], ['HOT', 'Hotelería']]],
  ['FCM', 'Ciencias del Mar', [['BIO', 'Biología Marina'], ['ACU', 'Acuicultura']]],
  ['FCO', 'Comunicación', [['PER', 'Periodismo'], ['COM', 'Comunicación Organizacional']]],
];
const SUBJECT_NAMES = [
  ['Fundamentos', 'Matemática Básica'], ['Metodología de la Investigación', 'Estadística I'],
  ['Estadística II', 'Taller Profesional I'], ['Taller Profesional II', 'Ética Profesional'],
  ['Proyecto Integrador', 'Gestión de Proyectos'],
];
const FIRST = ['María', 'José', 'Ana', 'Luis', 'Carmen', 'Carlos', 'Rosa', 'Jorge', 'Elena', 'Miguel', 'Lucía', 'Andrés',
  'Paola', 'Diego', 'Gabriela', 'Fernando', 'Valeria', 'Ricardo', 'Daniela', 'Pablo', 'Camila', 'Javier', 'Sofía', 'Mateo'];
const LAST = ['Zambrano', 'Mendoza', 'Cedeño', 'Macías', 'Vera', 'Moreira', 'Delgado', 'Loor', 'Intriago', 'Bravo', 'Pico',
  'Cevallos', 'Alcívar', 'Mero', 'García', 'Chávez', 'Anchundia', 'Ponce', 'Palma', 'Solórzano', 'Vélez', 'Quijije'];
const SLOTS = ['Lun-Mié 07:00-09:00', 'Lun-Mié 09:00-11:00', 'Lun-Mié 11:00-13:00', 'Mar-Jue 07:00-09:00',
  'Mar-Jue 09:00-11:00', 'Mar-Jue 14:00-16:00', 'Vie 08:00-12:00', 'Lun-Mié 14:00-16:00'];

async function insertAll(client, table, columns, rows) {
  return db.upsertRows(client, table, columns, columns.includes('id') ? ['id'] : [columns[0]], rows);
}

async function main() {
  const t0 = Date.now();
  if (args.has('--reset') || args.has('--reset-all')) {
    const admin = db.pool('postgres', 1);
    // El historial del Stress Lab (sga_lab) se conserva salvo con --reset-all
    for (const [key, name] of Object.entries(db.DATABASES)) {
      if (key === 'lab' && !args.has('--reset-all')) continue;
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
    await admin.end();
    console.log('Bases eliminadas');
  }
  await db.ensureDatabases();
  await db.applySchemas();
  const L = db.pool(db.DATABASES.legacy, 4);
  const already = (await L.query('SELECT count(*)::int n FROM students')).rows[0].n;
  if (already > 0 && !args.has('--force')) {
    console.log(`El monolito ya tiene ${already} estudiantes; use --reset para recargar.`);
    await L.end();
    return;
  }

  // --- Académico
  const faculties = [], careers = [], subjects = [], prereqs = [], teachers = [], sections = [];
  let careerId = 1, subjectId = 1, teacherId = 1, sectionId = 1;
  FACULTIES.forEach(([code, name, crs], fi) => {
    const fid = fi + 1;
    faculties.push({ id: fid, code, name: `Facultad de ${name}` });
    for (const [cc, cn] of crs) careers.push({ id: careerId++, faculty_id: fid, code: cc, name: cn, semesters: 10 });
    for (let t = 0; t < 20; t++) {
      const fnm = pick(FIRST), lnm = pick(LAST);
      teachers.push({ id: teacherId, code: `D${String(teacherId).padStart(4, '0')}`, first_name: fnm, last_name: lnm,
        email: `doc${teacherId}@uleam.demo`, faculty_id: fid });
      teacherId++;
    }
    for (let s = 1; s <= 5; s++) {
      for (let i = 0; i < 2; i++) {
        const sid = subjectId++;
        subjects.push({ id: sid, code: `${code}-${s}0${i + 1}`, name: `${SUBJECT_NAMES[s - 1][i]} (${code})`,
          credits: between(3, 5), semester: s, faculty_id: fid });
        if (s > 1) prereqs.push({ subject_id: sid, prerequisite_id: sid - 2 });
      }
    }
  });
  const facultyTeachers = (fid) => teachers.filter((t) => t.faculty_id === fid);
  for (const sub of subjects) {
    ['A', 'B', 'C'].forEach((par) => {
      sections.push({ id: sectionId++, subject_id: sub.id, period: PERIOD, parallel: par,
        teacher_id: pick(facultyTeachers(sub.faculty_id)).id, schedule: pick(SLOTS),
        room: `${FACULTIES[sub.faculty_id - 1][0]}-${between(101, 320)}`, capacity: between(28, 38) });
    });
  }

  // --- Estudiantes, historial de notas y usuarios
  const students = [], grades = [], users = [];
  const hash = bcrypt.hashSync(PASSWORD, 10);
  let gradeId = 1;
  for (let i = 1; i <= 5000; i++) {
    const career = pick(careers);
    const semester = pick([1, 1, 2, 2, 3, 3, 4, 5]);
    const fnm = pick(FIRST), lnm = `${pick(LAST)} ${pick(LAST)}`;
    const code = `E${String(i).padStart(5, '0')}`;
    students.push({ id: i, code, first_name: fnm, last_name: lnm, email: `${code.toLowerCase()}@live.uleam.demo`,
      career_id: career.id, semester, status: 'ACTIVO', enrolled_since: `20${24 + Math.floor((5 - semester) / 2)}-04-15`,
      created_at: new Date('2024-04-01T12:00:00Z'), updated_at: new Date('2026-12-01T12:00:00Z') });
    users.push({ id: i, username: code.toLowerCase(), password_hash: hash, full_name: `${fnm} ${lnm}`, role: 'student',
      student_id: i, teacher_id: null, active: true, created_at: new Date('2024-04-01T12:00:00Z') });
    for (let past = 1; past < semester; past++) {
      const period = PREVIOUS_PERIODS[semester - past - 1];
      for (const sub of subjects.filter((s) => s.faculty_id === career.faculty_id && s.semester === past)) {
        const pass = rnd() > 0.08;
        const p1 = round2(pass ? 6.5 + rnd() * 3.5 : 3 + rnd() * 3.5);
        const p2 = round2(pass ? 6.5 + rnd() * 3.5 : 3 + rnd() * 3.5);
        const fe = round2(pass ? 6.5 + rnd() * 3.5 : 3 + rnd() * 3.5);
        const avg = round2((p1 + p2 + fe) / 3);
        grades.push({ id: gradeId++, student_id: i, subject_id: sub.id, section_id: null, period, partial1: p1, partial2: p2,
          final_exam: fe, average: avg, status: avg >= 7 ? 'APROBADO' : 'REPROBADO', updated_by: null,
          updated_at: new Date('2026-09-01T12:00:00Z') });
      }
    }
  }
  let uid = 5001;
  for (const t of teachers) {
    users.push({ id: uid++, username: `doc${t.id}`, password_hash: hash, full_name: `${t.first_name} ${t.last_name}`,
      role: 'teacher', student_id: null, teacher_id: t.id, active: true, created_at: new Date('2024-04-01T12:00:00Z') });
  }
  for (const [u, n, r] of [['admin.academico', 'Secretaría Académica', 'academic_admin'], ['bienestar', 'Bienestar Estudiantil', 'welfare_staff'],
    ['infra', 'Administración de Infraestructura', 'infra_admin']]) {
    users.push({ id: uid++, username: u, password_hash: hash, full_name: n, role: r, student_id: null, teacher_id: null, active: true,
      created_at: new Date('2024-04-01T12:00:00Z') });
  }

  // --- Bienestar, gimnasio, becas (turnos desde mañana)
  const base = new Date();
  base.setUTCHours(0, 0, 0, 0);
  base.setUTCDate(base.getUTCDate() + 1);
  const at = (day, h, m = 0) => new Date(base.getTime() + day * 864e5 + ((h + 5) * 60 + m) * 6e4); // hora de Ecuador (UTC-5)
  const welfare = [];
  let wid = 1;
  for (let d = 0; d < 14; d++) {
    const dow = new Date(base.getTime() + d * 864e5).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    for (const [kind, prof] of [['MEDICA', 'Dra. Paula Vélez'], ['MEDICA', 'Dr. Andrés Moreira'], ['PSICOLOGICA', 'Psic. Lorena Cedeño'], ['PSICOLOGICA', 'Psic. Iván Loor']]) {
      for (const [h, m] of [[8, 0], [8, 30], [9, 0], [9, 30], [10, 0], [10, 30], [11, 0], [11, 30], [14, 0], [14, 30], [15, 0], [15, 30]]) {
        welfare.push({ id: wid++, kind, professional: prof, starts_at: at(d, h, m), ends_at: at(d, h, m + 30), capacity: 1 });
      }
    }
  }
  const gym = [];
  let gid = 1;
  for (let d = 0; d < 14; d++) {
    for (let h = 6; h <= 20; h++) {
      gym.push({ id: gid++, area: 'Pesas', starts_at: at(d, h), ends_at: at(d, h + 1), capacity: 25 });
      gym.push({ id: gid++, area: 'Cardio', starts_at: at(d, h), ends_at: at(d, h + 1), capacity: 20 });
    }
  }
  const scholarshipTypes = [
    { id: 1, code: 'EXC', name: 'Beca por excelencia académica', description: 'Promedio general igual o superior a 9,00', min_average: 9, quota: 150 },
    { id: 2, code: 'SOC', name: 'Beca socioeconómica', description: 'Situación económica vulnerable, promedio mínimo 7,50', min_average: 7.5, quota: 300 },
    { id: 3, code: 'DEP', name: 'Beca deportiva', description: 'Deportistas que representan a la universidad, promedio mínimo 7,00', min_average: 7, quota: 80 },
    { id: 4, code: 'CUL', name: 'Beca cultural', description: 'Integrantes de grupos culturales, promedio mínimo 7,00', min_average: 7, quota: 60 },
  ];
  const appointments = [], reservations = [], applications = [], notifications = [];
  const usedW = new Set(), usedG = new Map();
  for (let k = 1; k <= 200; k++) {
    const s = between(1, 5000);
    const slot = welfare[between(0, welfare.length - 1)];
    if (!usedW.has(slot.id)) {
      usedW.add(slot.id);
      appointments.push({ id: appointments.length + 1, student_id: s, slot_id: slot.id, kind: slot.kind, reason: 'Control general', status: 'AGENDADA',
        created_at: new Date('2026-12-01T15:00:00Z'), cancelled_at: null });
    }
    const g = gym[between(0, gym.length - 1)];
    const key = `${s}-${g.id}`;
    if (!usedG.has(key) && (usedG.get(g.id) || 0) < g.capacity) {
      usedG.set(key, 1);
      usedG.set(g.id, (usedG.get(g.id) || 0) + 1);
      reservations.push({ id: reservations.length + 1, student_id: s, slot_id: g.id, status: 'ACTIVA', created_at: new Date('2026-12-01T15:00:00Z'), cancelled_at: null });
    }
    applications.push({ id: k, student_id: k * 7, type_id: pick([1, 2, 3, 4]), period: PERIOD, status: pick(['ENVIADA', 'EN_REVISION', 'APROBADA', 'RECHAZADA']),
      average_snapshot: round2(7 + rnd() * 3), justification: 'Solicitud de prueba', submitted_at: new Date('2026-11-20T15:00:00Z'),
      decided_at: null, decided_by: null, decision_comment: null });
  }
  for (const s of students) {
    notifications.push({ id: s.id, student_id: s.id, type: 'BIENVENIDA', title: `Período ${PERIOD}`,
      body: 'Las matrículas del nuevo período estarán habilitadas según el calendario académico.', created_at: new Date('2026-12-01T13:00:00Z'), read_at: null });
  }

  // --- Carga en el monolito (base compartida)
  const load = async (table, cols, rows) => {
    await insertAll(L, table, cols, rows);
    if (cols.includes('id')) await L.query(`SELECT setval(pg_get_serial_sequence('${table}','id'), GREATEST((SELECT max(id) FROM ${table}),1))`);
    console.log(`  ${table.padEnd(26)} ${rows.length}`);
  };
  console.log('Cargando el monolito (sga_legacy):');
  await load('faculties', ['id', 'code', 'name'], faculties);
  await load('careers', ['id', 'faculty_id', 'code', 'name', 'semesters'], careers);
  await load('teachers', ['id', 'code', 'first_name', 'last_name', 'email', 'faculty_id'], teachers);
  await load('subjects', ['id', 'code', 'name', 'credits', 'semester', 'faculty_id'], subjects);
  await db.upsertRows(L, 'prerequisites', ['subject_id', 'prerequisite_id'], ['subject_id', 'prerequisite_id'], prereqs);
  console.log(`  ${'prerequisites'.padEnd(26)} ${prereqs.length}`);
  await load('sections', ['id', 'subject_id', 'period', 'parallel', 'teacher_id', 'schedule', 'room', 'capacity'], sections);
  await load('students', ['id', 'code', 'first_name', 'last_name', 'email', 'career_id', 'semester', 'status', 'enrolled_since', 'created_at', 'updated_at'], students);
  await load('users', ['id', 'username', 'password_hash', 'full_name', 'role', 'student_id', 'teacher_id', 'active', 'created_at'], users);
  await load('grades', ['id', 'student_id', 'subject_id', 'section_id', 'period', 'partial1', 'partial2', 'final_exam', 'average', 'status', 'updated_by', 'updated_at'], grades);
  await load('welfare_slots', ['id', 'kind', 'professional', 'starts_at', 'ends_at', 'capacity'], welfare);
  await load('appointments', ['id', 'student_id', 'slot_id', 'kind', 'reason', 'status', 'created_at', 'cancelled_at'], appointments);
  await load('gym_slots', ['id', 'area', 'starts_at', 'ends_at', 'capacity'], gym);
  await load('gym_reservations', ['id', 'student_id', 'slot_id', 'status', 'created_at', 'cancelled_at'], reservations);
  await load('scholarship_types', ['id', 'code', 'name', 'description', 'min_average', 'quota'], scholarshipTypes);
  await load('scholarship_applications', ['id', 'student_id', 'type_id', 'period', 'status', 'average_snapshot', 'justification', 'submitted_at', 'decided_at', 'decided_by', 'decision_comment'], applications);
  await load('notifications', ['id', 'student_id', 'type', 'title', 'body', 'created_at', 'read_at'], notifications);
  await L.end();

  // --- Tabla de rutas del gateway: al inicio TODO responde el monolito
  const G = db.pool(db.DATABASES.gateway, 1);
  for (const [domain, spec] of Object.entries(db.DOMAINS)) {
    await G.query(`INSERT INTO routes (domain, target, phase, updated_by) VALUES ($1, 'legacy', $2, 'seed')
      ON CONFLICT (domain) DO UPDATE SET target = 'legacy', updated_by = 'seed', updated_at = now()`, [domain, spec.phase]);
  }
  await G.query("INSERT INTO route_events (domain, action, to_target, actor) SELECT domain, 'INICIAL', 'legacy', 'seed' FROM routes");
  await G.end();

  // --- Réplica a los servicios nuevos (mismos datos para comparar arquitecturas en igualdad de condiciones)
  if (!args.has('--no-mirror')) {
    console.log('Replicando los mismos datos a las bases de los servicios nuevos (el monolito sigue siendo el dueño):');
    for (const d of db.ORDER) {
      const r = await db.migrateDomain(d, { lockLegacy: false, setOwner: false });
      console.log(`  ${d.padEnd(14)} ${JSON.stringify(r.tables)}`);
    }
  }
  console.log(`Listo en ${((Date.now() - t0) / 1000).toFixed(1)} s. Usuarios: e00001..e05000, doc1..doc200, admin.academico, bienestar, infra. Contraseña: ${PASSWORD}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
