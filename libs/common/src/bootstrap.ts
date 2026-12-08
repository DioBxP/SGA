import 'reflect-metadata';
import { Controller, DynamicModule, Get, Global, Inject, Module, Type, Res } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Pool } from 'pg';
import type Redis from 'ioredis';
import type { Response } from 'express';
import { createPool, applySchema } from './db';
import { createRedis } from './redis';
import { EventBus } from './events';
import { JwtGuard, Public } from './auth';
import { AllExceptionsFilter } from './errors';
import { httpMetricsMiddleware, registry, trackPool } from './metrics';
import { ConcurrencyLimiter } from './limiter';
import { PG, REDIS, EVENTS, SERVICE_NAME } from './tokens';
import { envInt } from './config';

export interface ServiceOptions {
  name: string; // ej. "enrollment"
  title: string; // título para Swagger
  database: string; // ej. "sga_enrollment"
  schemaFile: string; // ruta absoluta al schema.sql
  port: number;
  limiter?: { maxInflight: number; maxQueue: number; queueTimeoutMs: number };
  onReady?: (deps: { pool: Pool; redis: Redis; bus: EventBus }) => Promise<void>;
}

@Controller()
class OpsController {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(EVENTS) private readonly bus: EventBus,
    @Inject(SERVICE_NAME) private readonly name: string,
  ) {}

  @Public()
  @Get('health')
  health() {
    return { service: this.name, status: 'UP', pid: process.pid, uptimeSeconds: Math.round(process.uptime()) };
  }

  @Public()
  @Get('health/ready')
  async ready(@Res() res: Response) {
    const checks: Record<string, string> = {};
    try {
      await this.pool.query('SELECT 1');
      checks.postgres = 'UP';
    } catch {
      checks.postgres = 'DOWN';
    }
    checks.redis = this.redis.status === 'ready' ? 'UP' : 'DOWN';
    checks.rabbitmq = this.bus.connected ? 'UP' : 'DOWN';
    const ok = checks.postgres === 'UP';
    res.status(ok ? 200 : 503).json({ service: this.name, status: ok ? 'UP' : 'DOWN', checks });
  }

  @Public()
  @Get('metrics')
  async metrics(@Res() res: Response) {
    res.setHeader('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  }
}

@Global()
@Module({})
export class CommonModule {
  static forService(name: string, pool: Pool, redis: Redis, bus: EventBus): DynamicModule {
    return {
      module: CommonModule,
      global: true,
      controllers: [OpsController],
      providers: [
        { provide: PG, useValue: pool },
        { provide: REDIS, useValue: redis },
        { provide: EVENTS, useValue: bus },
        { provide: SERVICE_NAME, useValue: name },
        { provide: APP_GUARD, useClass: JwtGuard },
      ],
      exports: [PG, REDIS, EVENTS, SERVICE_NAME],
    };
  }
}

/** Arranca un microservicio NestJS con todo lo transversal: BD, Redis, eventos, métricas, Swagger. */
export async function bootstrapService(feature: Type<any>, opts: ServiceOptions) {
  const pool = createPool(opts.database, { app: `svc-${opts.name}` });
  await applySchema(pool, opts.schemaFile);
  trackPool(opts.name, pool);
  const redis = createRedis();
  const bus = new EventBus(opts.name);

  @Module({ imports: [CommonModule.forService(opts.name, pool, redis, bus), feature] })
  class RootModule {}

  const app = await NestFactory.create(RootModule, { logger: ['error', 'warn', 'log'] });
  app.enableShutdownHooks();
  app.use(httpMetricsMiddleware(opts.name));
  if (opts.limiter) {
    const l = new ConcurrencyLimiter(opts.name, opts.limiter.maxInflight, opts.limiter.maxQueue, opts.limiter.queueTimeoutMs);
    app.use(l.middleware());
  }
  app.useGlobalFilters(new AllExceptionsFilter(opts.name));
  const doc = new DocumentBuilder()
    .setTitle(`SGA 2.0 · ${opts.title}`)
    .setDescription('Prototipo académico no oficial ULEAM. Contrato OpenAPI del servicio.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(`docs/${opts.name}`, app, SwaggerModule.createDocument(app, doc), {
    jsonDocumentUrl: `docs/${opts.name}/openapi.json`,
  });

  void bus.connect();
  bus.startOutboxRelay(pool);
  if (opts.onReady) await opts.onReady({ pool, redis, bus });

  const port = envInt('PORT', opts.port);
  await app.listen(port, '0.0.0.0');
  console.log(`[${opts.name}] escuchando en :${port} (docs en /docs/${opts.name})`);

  const shutdown = async () => {
    await app.close().catch(() => undefined);
    await bus.close();
    redis.disconnect();
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return { app, pool, redis, bus };
}
