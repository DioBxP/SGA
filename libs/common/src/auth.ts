import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  ForbiddenException,
  Inject,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import type Redis from 'ioredis';
import { env } from './config';
import { REDIS } from './tokens';

export type Role = 'student' | 'teacher' | 'academic_admin' | 'welfare_staff' | 'infra_admin';

export interface AuthUser {
  sub: number; // id de usuario
  username: string;
  role: Role;
  studentId?: number | null;
  teacherId?: number | null;
  sid: string; // id de sesión
  did?: string; // id de dispositivo
  iss?: string; // emisor: sga-auth (nuevo) o sga-legacy
}

const SECRET = () => env('JWT_SECRET', 'cambiar-este-secreto-en-.env');
export const TOKEN_TTL_SECONDS = 60 * 60 * 4;

export function signToken(user: Omit<AuthUser, 'iss'>, issuer: 'sga-auth' | 'sga-legacy'): string {
  return jwt.sign(user, SECRET(), { expiresIn: TOKEN_TTL_SECONDS, issuer });
}

export function verifyToken(token: string): AuthUser {
  return jwt.verify(token, SECRET()) as unknown as AuthUser;
}

export const ROLES_KEY = 'roles';
export const PUBLIC_KEY = 'public';
/** Restringe un endpoint a ciertos roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
/** Marca un endpoint como público (login, health). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

/**
 * Guard global:
 *  1. Verifica firma y expiración del JWT.
 *  2. Si el token lo emitió el servicio nuevo de Autenticación, comprueba en Redis que la sesión
 *     siga activa (revocación inmediata). Los tokens del monolito no tienen revocación: esa es
 *     una de las limitaciones que justifican migrar Autenticación.
 *  3. Aplica @Roles.
 */
@Injectable()
export class JwtGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject(REDIS) private readonly redis?: Redis,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Falta el token');
    let user: AuthUser;
    try {
      user = verifyToken(header.slice(7));
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }
    if (user.iss === 'sga-auth' && this.redis) {
      try {
        const alive = await this.redis.exists(`session:${user.sid}`);
        if (!alive) throw new UnauthorizedException('Sesión revocada o expirada');
      } catch (e) {
        if (e instanceof UnauthorizedException) throw e;
        // Redis caído: se acepta el token firmado (modo degradado); la BD sigue protegiendo los datos
      }
    }
    req.user = user;
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (roles?.length && !roles.includes(user.role)) throw new ForbiddenException('Rol no autorizado');
    return true;
  }
}
