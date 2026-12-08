import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response, Request } from 'express';
import { metrics } from './metrics';

/**
 * Rechazo de negocio: la solicitud es válida técnicamente pero las reglas la impiden
 * (sin cupo, ya matriculado, prerrequisito pendiente...). Se separa de los errores técnicos
 * para que el Stress Lab no confunda "rechaza bien" con "falla".
 */
export class BusinessError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new BusinessError(404, 'NO_ENCONTRADO', `${what} no existe`);
export const forbidden = (msg = 'No tiene permisos para esta operación') => new BusinessError(403, 'PROHIBIDO', msg);

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errores');
  constructor(private readonly service: string) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    if (exception instanceof BusinessError) {
      metrics.businessRejections.inc({ service: this.service, code: exception.code });
      res.status(exception.status).json({
        error: exception.code,
        message: exception.message,
        details: exception.details,
        kind: 'NEGOCIO',
      });
      return;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      res.status(status).json({
        error: status === 401 ? 'NO_AUTENTICADO' : status === 403 ? 'PROHIBIDO' : 'SOLICITUD_INVALIDA',
        message: typeof body === 'string' ? body : (body as any).message,
        kind: status >= 500 ? 'TECNICO' : 'NEGOCIO',
      });
      return;
    }
    const err = exception as any;
    // Errores de PostgreSQL de unicidad que escapen de la lógica se tratan como duplicado de negocio
    if (err?.code === '23505') {
      metrics.businessRejections.inc({ service: this.service, code: 'DUPLICADO' });
      res.status(409).json({ error: 'DUPLICADO', message: 'El registro ya existe', kind: 'NEGOCIO' });
      return;
    }
    metrics.technicalErrors.inc({ service: this.service, type: err?.code ?? err?.name ?? 'Error' });
    this.log.error(`${req.method} ${req.url}: ${err?.message ?? err}`);
    // Base de datos caída, conexión cortada o tiempo agotado: 503 (reintentable), no 500
    const unavailable = ['ECONNREFUSED', 'ECONNRESET', '57P01', '57P02', '57P03', '53300', 'ETIMEDOUT', '57014', '08006', '08003'].includes(err?.code)
      || /Connection terminated|connection timeout|Client has encountered a connection error|timeout exceeded/i.test(String(err?.message));
    res.status(unavailable ? 503 : 500).json({
      error: unavailable ? 'SERVICIO_NO_DISPONIBLE' : 'ERROR_INTERNO',
      message: unavailable ? 'Dependencia no disponible, intente nuevamente' : 'Error interno',
      kind: 'TECNICO',
    });
  }
}
