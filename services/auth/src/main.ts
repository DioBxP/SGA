import { Body, Controller, Delete, Get, Header, Inject, Injectable, Module, Param, Post, Put, Req, HttpCode, OnModuleInit } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { randomBytes, randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import type { Pool } from 'pg';
import type Redis from 'ioredis';
import {
  bootstrapService, PG, REDIS, Public, Roles, CurrentUser, AuthUser, BusinessError, withTx, writeOutbox,
  signToken, TOKEN_TTL_SECONDS, reqEnum, reqStr, camel, metrics, safeRedis, RemoteDomain, rawToken,
} from '@sga/common';

const NAME = 'auth';
const MANAGED_ROLES = ['student', 'teacher'] as const;

@Injectable()
class AuthService implements OnModuleInit {
  private readonly students = new RemoteDomain(NAME, 'students');
  private readonly academic = new RemoteDomain(NAME, 'academic');

  constructor(@Inject(PG) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis) {}

  onModuleInit() {
    // Si Redis se reinicia, se reconstruyen las sesiones activas desde PostgreSQL (fuente de verdad)
    this.redis.on('ready', () => void this.resyncSessions());
    void this.resyncSessions();
  }

  async resyncSessions() {
    try {
      const r = await this.pool.query(
        `SELECT id, user_id, extract(epoch FROM expires_at - now())::int AS ttl FROM sessions WHERE revoked_at IS NULL AND expires_at > now()`,
      );
      const pipe = this.redis.pipeline();
      for (const s of r.rows) pipe.set(`session:${s.id}`, String(s.user_id), 'EX', Math.max(s.ttl, 1));
      await pipe.exec();
      // PostgreSQL es la fuente de verdad: se eliminan de Redis las sesiones que ya no existen o fueron revocadas
      const valid = new Set(r.rows.map((s) => `session:${s.id}`));
      let cursor = '0', removed = 0;
      do {
        const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'session:*', 'COUNT', 1000);
        cursor = next;
        const stale = keys.filter((k) => !valid.has(k));
        if (stale.length) removed += await this.redis.del(...stale);
      } while (cursor !== '0');
      if (r.rowCount || removed) console.log(`[auth] Redis sincronizado: ${r.rowCount} sesiones activas, ${removed} obsoletas eliminadas`);
    } catch {
      /* Redis o BD aún no disponibles */
    }
  }

  private async setting(key: string, fallback: number): Promise<number> {
    const r = await this.pool.query('SELECT value FROM settings WHERE key = $1', [key]);
    return r.rowCount ? Number(r.rows[0].value) : fallback;
  }

  async login(body: any, ip: string, userAgent: string) {
    const username = reqStr(body?.username, 'username', 60).toLowerCase();
    const password = reqStr(body?.password, 'password', 200);
    const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.slice(0, 80) : null;
    const deviceLabel = typeof body?.deviceLabel === 'string' ? body.deviceLabel.slice(0, 80) : null;

    // 1) Bloqueo temporal por intentos fallidos (protección contra fuerza bruta, OWASP A07)
    const maxFailed = await this.setting('lockout_failed_attempts', 5);
    const lockMin = await this.setting('lockout_minutes', 5);
    const failed = (await this.pool.query(
      `SELECT count(*)::int n FROM login_attempts WHERE username = $1 AND NOT success AND created_at > now() - make_interval(mins => $2)
       AND created_at > COALESCE((SELECT max(created_at) FROM login_attempts WHERE username = $1 AND success), 'epoch')`,
      [username, lockMin],
    )).rows[0].n;
    if (failed >= maxFailed) {
      metrics.businessRejections.inc({ service: NAME, code: 'BLOQUEADO' });
      throw new BusinessError(429, 'BLOQUEADO_TEMPORALMENTE', `Demasiados intentos fallidos. Intente en ${lockMin} minutos.`);
    }
    const user = (await this.pool.query('SELECT * FROM users WHERE username = $1 AND active', [username])).rows[0];
    const ok = user && (await bcrypt.compare(password, user.password_hash));
    if (!ok) {
      await withTx(this.pool, async (c) => {
        await c.query('INSERT INTO login_attempts (username, ip, success) VALUES ($1,$2,false)', [username, ip]);
        if (failed + 1 === maxFailed && user?.student_id) {
          await writeOutbox(c, 'auth.suspicious_login', { studentId: user.student_id, ip, attempts: maxFailed });
        }
      });
      throw new BusinessError(401, 'CREDENCIALES_INVALIDAS', 'Usuario o contraseña incorrectos');
    }

    let newPasswordHash: string | undefined;
    if (user.must_change_password) {
      if (body?.newPassword === undefined) {
        throw new BusinessError(403, 'CAMBIO_CLAVE_REQUERIDO', 'Establezca una contraseña personal antes de entrar.');
      }
      const newPassword = reqStr(body.newPassword, 'nueva contraseña', 72, 16);
      if (newPassword === password || Buffer.byteLength(newPassword) > 72 || newPassword !== body.newPassword) {
        throw new BusinessError(400, 'CLAVE_NO_VALIDA', 'La contraseña debe ser distinta de la inicial y tener entre 16 caracteres y 72 bytes, sin espacios en los extremos.');
      }
      newPasswordHash = await bcrypt.hash(newPassword, 12);
    }

    // 2) Límite configurable de sesiones activas, serializado por usuario (FOR UPDATE)
    const maxSessions = await this.setting('max_active_sessions', 2);
    const session = await withTx(this.pool, async (c) => {
      const current = (await c.query(
        'SELECT password_hash FROM users WHERE id = $1 AND active FOR UPDATE',
        [user.id],
      )).rows[0];
      if (!current || current.password_hash !== user.password_hash) {
        throw new BusinessError(401, 'CREDENCIALES_INVALIDAS', 'Usuario o contraseña incorrectos');
      }
      if (newPasswordHash) {
        await c.query('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1', [user.id, newPasswordHash]);
      }
      await c.query('INSERT INTO login_attempts (username, ip, success) VALUES ($1,$2,true)', [username, ip]);
      if (deviceId) {
        // Volver a entrar desde el mismo dispositivo reemplaza la sesión anterior de ese dispositivo
        const same = await c.query(
          `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND device_id = $2 AND revoked_at IS NULL RETURNING id`,
          [user.id, deviceId],
        );
        for (const s of same.rows) await this.redis.del(`session:${s.id}`).catch(() => undefined);
      }
      const active = (await c.query(
        `SELECT id, device_label, ip, created_at FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at`,
        [user.id],
      )).rows;
      if (active.length >= maxSessions) {
        if (!body?.forceLogoutOthers) {
          throw new BusinessError(409, 'MAX_SESIONES', `Ya tiene ${active.length} sesión(es) activa(s); el máximo es ${maxSessions}.`,
            { maxSessions, active: active.map(camel) });
        }
        const toRevoke = active.slice(0, active.length - maxSessions + 1).map((s) => s.id);
        await c.query('UPDATE sessions SET revoked_at = now() WHERE id = ANY($1::uuid[])', [toRevoke]);
        for (const id of toRevoke) await this.redis.del(`session:${id}`).catch(() => undefined);
      }
      const sid = randomUUID();
      await c.query(
        `INSERT INTO sessions (id, user_id, device_id, device_label, ip, user_agent, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(secs => $7))`,
        [sid, user.id, deviceId, deviceLabel, ip, userAgent, TOKEN_TTL_SECONDS],
      );
      return sid;
    });
    await safeRedis(() => this.redis.set(`session:${session}`, String(user.id), 'EX', TOKEN_TTL_SECONDS), 'OK');
    const token = signToken(
      { sub: user.id, username: user.username, role: user.role, studentId: user.student_id, teacherId: user.teacher_id, sid: session, did: deviceId ?? undefined },
      'sga-auth',
    );
    metrics.businessEvents.inc({ service: NAME, event: 'login' });
    return {
      token,
      user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role, studentId: user.student_id, teacherId: user.teacher_id },
      session: { id: session, deviceLabel },
      issuer: 'sga-auth',
    };
  }

  async createAccount(body: any, actor: AuthUser, token: string) {
    const role = reqEnum(body?.role, 'rol', MANAGED_ROLES);
    const username = reqStr(body?.username, 'usuario', 60, 3).toLowerCase();
    if (!/^[a-z0-9][a-z0-9._@+-]+$/.test(username)) {
      throw new BusinessError(400, 'USUARIO_INVALIDO', 'Use letras, números, puntos, guiones o un correo electrónico.');
    }
    const code = encodeURIComponent(reqStr(body?.personCode, 'código académico', 60));
    type Person = { id: string; fullName: string };
    const person = role === 'student'
      ? await this.students.get<Person>(`/students/by-code/${code}`, token)
      : await this.academic.get<Person>(`/academic/teachers/by-code/${code}`, token);
    const password = randomBytes(20).toString('base64url');
    const hash = await bcrypt.hash(password, 12);

    return withTx(this.pool, async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [`account:${role}:${person.id}`]);
      const studentId = role === 'student' ? person.id : null;
      const teacherId = role === 'teacher' ? person.id : null;
      const linked = await c.query('SELECT id FROM users WHERE student_id = $1 OR teacher_id = $2', [studentId, teacherId]);
      if (linked.rowCount) throw new BusinessError(409, 'CUENTA_EXISTENTE', 'Ya existe una cuenta para este código académico.');
      const created = await c.query(
        `INSERT INTO users (username, password_hash, full_name, role, student_id, teacher_id, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         ON CONFLICT (username) DO NOTHING RETURNING id`,
        [username, hash, person.fullName, role, studentId, teacherId],
      );
      if (!created.rowCount) throw new BusinessError(409, 'USUARIO_EXISTENTE', 'El nombre de usuario ya está en uso.');
      await c.query(
        'INSERT INTO account_creation_audit (actor_id, user_id) VALUES ($1, $2)',
        [actor.sub, created.rows[0].id],
      );
      return { username, fullName: person.fullName, role, password };
    });
  }

  async revoke(sessionId: string, user: AuthUser) {
    const r = await this.pool.query(
      `UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL AND (user_id = $2 OR $3) RETURNING id`,
      [sessionId, user.sub, user.role === 'infra_admin'],
    );
    await safeRedis(() => this.redis.del(`session:${sessionId}`), 0);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Sesión no existe o ya fue cerrada');
    return { ok: true };
  }

  async sessions(userId: number) {
    const r = await this.pool.query(
      `SELECT id, device_id, device_label, ip, created_at, last_seen_at, expires_at FROM sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
      [userId],
    );
    return { sessions: r.rows.map(camel), limit: await this.setting('max_active_sessions', 2), enforced: true };
  }
}

@ApiTags('Autenticación')
@ApiBearerAuth()
@Controller('auth')
class AuthController {
  constructor(private readonly svc: AuthService, @Inject(PG) private readonly pool: Pool) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Inicia sesión; aplica límite de sesiones, dispositivos y bloqueo por intentos fallidos' })
  login(@Body() body: any, @Req() req: any) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    return this.svc.login(body, ip, String(req.headers['user-agent'] || ''));
  }

  @Roles('academic_admin')
  @Post('accounts')
  @Header('Cache-Control', 'no-store')
  createAccount(@Body() body: any, @CurrentUser() actor: AuthUser, @Req() req: any) {
    return this.svc.createAccount(body, actor, rawToken(req));
  }

  @Post('logout')
  @HttpCode(200)
  logout(@CurrentUser() u: AuthUser) {
    return this.svc.revoke(u.sid, u);
  }

  @Get('me')
  async me(@CurrentUser() u: AuthUser) {
    const r = await this.pool.query('SELECT id, username, full_name, role, student_id, teacher_id FROM users WHERE id = $1', [u.sub]);
    return { ...camel(r.rows[0]), sessionId: u.sid, issuer: u.iss };
  }

  @Get('sessions')
  sessions(@CurrentUser() u: AuthUser) {
    return this.svc.sessions(u.sub);
  }

  @Delete('sessions/:id')
  revoke(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.revoke(id, u);
  }

  @Roles('infra_admin')
  @Get('admin/attempts')
  async attempts() {
    const r = await this.pool.query(`SELECT username, ip, success, created_at FROM login_attempts ORDER BY id DESC LIMIT 100`);
    const suspicious = await this.pool.query(
      `SELECT username, count(*)::int AS failures, max(created_at) AS last FROM login_attempts
       WHERE NOT success AND created_at > now() - interval '1 hour' GROUP BY username HAVING count(*) >= 3 ORDER BY failures DESC LIMIT 20`,
    );
    return { attempts: r.rows.map(camel), suspicious: suspicious.rows.map(camel) };
  }

  @Roles('infra_admin')
  @Get('admin/settings')
  async settings() {
    return { items: (await this.pool.query('SELECT * FROM settings ORDER BY key')).rows.map(camel) };
  }

  @Roles('infra_admin')
  @Put('admin/settings/:key')
  async setSetting(@Param('key') key: string, @Body() body: any) {
    const allowed: Record<string, [number, number]> = {
      max_active_sessions: [1, 10], lockout_failed_attempts: [3, 20], lockout_minutes: [1, 60],
    };
    if (!allowed[key]) throw new BusinessError(400, 'DATO_INVALIDO', 'Parámetro no configurable');
    const v = Number(body?.value);
    if (!Number.isInteger(v) || v < allowed[key][0] || v > allowed[key][1]) {
      throw new BusinessError(400, 'DATO_INVALIDO', `Valor fuera de rango ${allowed[key].join('-')}`);
    }
    await this.pool.query('UPDATE settings SET value = $2, updated_at = now() WHERE key = $1', [key, String(v)]);
    return { key, value: v };
  }

  @Roles('infra_admin')
  @Get('admin/active-sessions')
  async active() {
    const r = await this.pool.query(
      `SELECT u.username, u.role, count(*)::int AS sessions FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.revoked_at IS NULL AND s.expires_at > now() GROUP BY u.username, u.role ORDER BY sessions DESC LIMIT 50`,
    );
    const total = (await this.pool.query(`SELECT count(*)::int n FROM sessions WHERE revoked_at IS NULL AND expires_at > now()`)).rows[0].n;
    return { total, byUser: r.rows.map(camel) };
  }
}

@Module({ controllers: [AuthController], providers: [AuthService] })
class AuthModule {}

void bootstrapService(AuthModule, {
  name: NAME,
  title: 'Autenticación',
  database: 'sga_auth',
  schemaFile: require.resolve('@sga/database/schemas/auth.sql'),
  port: 3001,
});
