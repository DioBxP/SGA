/**
 * Pruebas de contrato: el monolito y el servicio nuevo deben responder con la MISMA forma
 * para que el gateway pueda cambiar la ruta sin que el frontend lo note (Strangler Fig).
 * Compara las claves de cada respuesta llamando directamente a cada lado.
 * Requiere que Autenticación siga escribiendo en el monolito (ejecutar con todos los dominios en el monolito).
 */
import { http, check, finish, PASSWORD } from './_helpers.mjs';

const LEGACY = process.env.LEGACY_URL || 'http://localhost:4000';
const SVC = {
  auth: process.env.AUTH_URL || 'http://localhost:3001', students: 'http://localhost:3002', academic: 'http://localhost:3003',
  enrollment: process.env.ENROLLMENT_URL || 'http://localhost:3004', grades: 'http://localhost:3005', welfare: 'http://localhost:3007',
  scholarships: 'http://localhost:3008', gym: 'http://localhost:3009', notifications: 'http://localhost:3010', promotion: 'http://localhost:3006',
};
const loginAt = async (base, u) => (await http('POST', '/auth/login', { base, body: { username: u, password: PASSWORD, deviceId: `contract-${u}`, forceLogoutOthers: true } })).json;

const legacyLogin = await loginAt(LEGACY, 'e00051');
const newLogin = await loginAt(SVC.auth, 'e00051');
const keys = (o) => (o && typeof o === 'object' ? Object.keys(o).sort() : []);
check('auth/login: mismas claves de primer nivel', JSON.stringify(keys(legacyLogin)) === JSON.stringify(keys(newLogin)), keys(newLogin));
check('auth/login: mismas claves de usuario', JSON.stringify(keys(legacyLogin.user)) === JSON.stringify(keys(newLogin.user)), keys(newLogin.user));

const T = legacyLogin.token; // el token del monolito también es aceptado por los servicios nuevos durante la transición
const cases = [
  ['enrollment', '/enrollment/offer', 'subjects'],
  ['enrollment', '/enrollment/mine', 'items'],
  ['grades', '/grades/mine', 'items'],
  ['grades', '/grades/students/51/summary', null],
  ['academic', '/academic/subjects?semester=1', 'items'],
  ['academic', '/academic/careers', 'items'],
  ['welfare', '/welfare/slots?kind=MEDICA', 'items'],
  ['gym', '/gym/slots', 'items'],
  ['scholarships', '/scholarships/types', 'items'],
  ['notifications', '/notifications/mine', 'items'],
  ['promotion', '/promotion/mine', null],
  ['students', '/students/me', null],
];
for (const [domain, path, list] of cases) {
  const a = await http('GET', path, { base: LEGACY, token: T });
  const b = await http('GET', path, { base: SVC[domain], token: T });
  const okStatus = a.status === 200 && b.status === 200;
  // El servicio nuevo debe ofrecer al menos todas las claves que el frontend usa del monolito
  const top = keys(a.json).filter((k) => !keys(b.json).includes(k));
  let item = [];
  if (list && a.json?.[list]?.[0] && b.json?.[list]?.[0]) item = keys(a.json[list][0]).filter((k) => !keys(b.json[list][0]).includes(k) && !['total', 'careerName', 'facultyName', 'teacherName', 'studentCode', 'studentName'].includes(k));
  check(`GET ${path}: ambos 200 y contrato compatible`, okStatus && !top.length && !item.length, { estados: [a.status, b.status], faltanArriba: top, faltanEnItems: item });
}
finish('contratos');
