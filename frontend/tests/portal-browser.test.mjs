import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const users = {
  student: { id: 1, username: 'student', fullName: 'Estudiante de prueba', role: 'student', studentId: 41, teacherId: null },
  teacher: { id: 2, username: 'teacher', fullName: 'Docente de prueba', role: 'teacher', studentId: null, teacherId: 51 },
  academic_admin: { id: 3, username: 'academic_admin', fullName: 'Secretaría de prueba', role: 'academic_admin', studentId: null, teacherId: null },
  welfare_staff: { id: 4, username: 'welfare_staff', fullName: 'Bienestar de prueba', role: 'welfare_staff', studentId: null, teacherId: null },
};

const cases = [
  { role: 'student', heading: 'Hola, Valeria', data: 'Ingeniería de prueba' },
  { role: 'teacher', heading: 'Mis paralelos y calificaciones', data: 'PROG-TEST · A (2027-1)' },
  { role: 'academic_admin', heading: 'Seguimiento de matrícula', data: 'Matrículas confirmadas' },
  { role: 'welfare_staff', heading: 'Agenda de Bienestar', data: 'Profesional de prueba' },
];

const dataByPath = {
  '/api/students/me': { firstName: 'Valeria', careerName: 'Ingeniería de prueba', semester: 1, code: 'e00041' },
  '/api/grades/students/41/summary': { average: 8.5, passedSubjectIds: [] },
  '/api/enrollment/mine': { period: '2027-1', items: [] },
  '/api/notifications/mine': { items: [] },
  '/api/academic/sections': { items: [{ id: 1, parallel: 'A', subjectCode: 'PROG-TEST', period: '2027-1' }] },
  '/api/enrollment/stats': { period: '2027-1', confirmed: 3, cancelled: 0, seatsTaken: 3, seatsTotal: 40, duplicateEnrollments: 0, overbookedSections: 0 },
  '/api/welfare/appointments': { items: [{ id: 1, startsAt: '2027-01-08T15:30:00Z', professional: 'Profesional de prueba', studentId: 41, kind: 'MEDICA', status: 'AGENDADA' }] },
  '/api/auth/logout': { ok: true },
};

async function assertSidebarFits(page) {
  const aside = page.locator('#portal-sidebar');
  const menu = aside.getByRole('navigation', { name: 'Menú principal' });
  for (const section of await menu.locator('details').all()) {
    if ((await section.getAttribute('open')) === null) await section.locator('summary').click();
  }
  const lastItem = menu.getByRole('link', { name: 'Mis sesiones', exact: true });
  await lastItem.scrollIntoViewIfNeeded();
  assert.ok(await menu.evaluate((element) => element.scrollHeight > element.clientHeight), 'Las opciones requieren desplazamiento en una ventana baja');
  const nav = await menu.boundingBox();
  const last = await lastItem.boundingBox();
  const account = await aside.locator('footer').boundingBox();
  assert.ok(nav && last && account, 'El menú y la cuenta están visibles');
  assert.ok(nav.y + nav.height <= account.y + 1, 'El menú termina antes del bloque de cuenta');
  assert.ok(last.y >= nav.y - 1 && last.y + last.height <= account.y + 1, 'La última opción es accesible sin tapar la cuenta');
  assert.ok(account.y + account.height <= page.viewportSize().height + 1, 'El cierre de sesión cabe en la pantalla');
}

test('La sesión abre los datos de cada rol y el menú se desplaza sin cruzar la cuenta', { timeout: 60000 }, async (t) => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => promisify(server.httpServer.close.bind(server.httpServer))());
  const address = server.httpServer.address();
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1240, height: 440 } });
  page.setDefaultTimeout(7000);
  const unexpected = [];
  const requested = [];
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    requested.push(request.method() + ' ' + url.pathname);
    if (url.pathname === '/api/auth/login') {
      const user = users[request.postDataJSON()?.username];
      return route.fulfill({ status: user ? 200 : 401, json: user ? { token: 'sesion-de-prueba', user } : { error: 'USUARIO_DESCONOCIDO' } });
    }
    const data = dataByPath[url.pathname];
    if (!data || (url.pathname === '/api/academic/sections' && url.searchParams.get('teacherId') !== '51')) {
      unexpected.push(url.pathname + url.search);
      return route.fulfill({ status: 403, json: { error: 'PROHIBIDO', message: 'Ruta inesperada en la prueba' } });
    }
    return route.fulfill({ json: data });
  });
  await page.goto('http://127.0.0.1:' + address.port + '/login');
  for (const scenario of cases) {
    await t.test(scenario.role, async () => {
      requested.length = 0;
      pageErrors.length = 0;
      try {
        await page.getByLabel('Usuario', { exact: true }).fill(scenario.role);
        await page.getByLabel('Contraseña', { exact: true }).fill('clave-de-prueba');
        await page.getByRole('button', { name: 'Entrar al portal' }).click();
        await page.getByRole('heading', { name: scenario.heading, exact: true }).waitFor();
        await page.getByText(scenario.data, { exact: scenario.role !== 'student' }).waitFor();
        if (scenario.role === 'student') {
          await page.locator('#portal-sidebar').getByText('Mi cuenta', { exact: true }).click();
          await page.locator('#portal-sidebar').getByRole('link', { name: 'Notificaciones' }).click();
          await page.getByRole('heading', { name: 'Notificaciones', exact: true }).waitFor();
          await assertSidebarFits(page);
          await page.setViewportSize({ width: 390, height: 520 });
          await page.getByRole('button', { name: 'Abrir menú' }).click();
          await assertSidebarFits(page);
          await page.locator('#portal-sidebar').getByRole('button', { name: 'Cerrar menú' }).click();
          await page.setViewportSize({ width: 1240, height: 440 });
        }
        await page.locator('#portal-sidebar').getByRole('button', { name: 'Cerrar sesión' }).click();
        await page.getByRole('heading', { name: 'Iniciar sesión', exact: true }).waitFor();
      } catch (error) {
        const context = await page.locator('body').innerText({ timeout: 1000 }).catch(() => '');
        console.error(JSON.stringify({ role: scenario.role, url: page.url(), requested, pageErrors, visibleText: context.slice(0, 900) }));
        await page.goto('http://127.0.0.1:' + address.port + '/login');
        throw error;
      }
    });
  }
  assert.deepEqual(unexpected, [], 'Los roles usan sus propias rutas de datos');
});
