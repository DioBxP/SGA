import type { Request, Response, NextFunction } from 'express';
import { metrics } from './metrics';

/**
 * Backpressure / sala de espera: como máximo `maxInflight` solicitudes se procesan a la vez;
 * hasta `maxQueue` esperan turno (máximo `queueTimeoutMs`); el resto recibe 503 con Retry-After.
 * Así la instancia trabaja a su capacidad en vez de colapsar con 1000 solicitudes simultáneas.
 */
export class ConcurrencyLimiter {
  private inflight = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly service: string,
    public maxInflight: number,
    public maxQueue: number,
    private readonly queueTimeoutMs: number,
  ) {}

  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/metrics' || req.path.startsWith('/health') || req.method === 'GET') return next();
      this.acquire()
        .then((ok) => {
          if (!ok) {
            metrics.shed.inc({ service: this.service });
            res.setHeader('Retry-After', '2');
            res.status(503).json({
              error: 'SISTEMA_SATURADO',
              message: 'Hay muchas solicitudes en este momento. Su lugar no se perdió: intente en unos segundos.',
              kind: 'TECNICO',
            });
            return;
          }
          let released = false;
          const release = () => {
            if (released) return;
            released = true;
            this.release();
          };
          res.on('finish', release);
          res.on('close', release);
          next();
        })
        .catch(next);
    };
  }

  private acquire(): Promise<boolean> {
    if (this.inflight < this.maxInflight) {
      this.inflight++;
      return Promise.resolve(true);
    }
    if (this.waiting.length >= this.maxQueue) return Promise.resolve(false);
    return new Promise((resolve) => {
      let done = false;
      const grant = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.inflight++;
        metrics.queued.set({ service: this.service }, this.waiting.length);
        resolve(true);
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        const i = this.waiting.indexOf(grant);
        if (i >= 0) this.waiting.splice(i, 1);
        metrics.queued.set({ service: this.service }, this.waiting.length);
        resolve(false);
      }, this.queueTimeoutMs);
      this.waiting.push(grant);
      metrics.queued.set({ service: this.service }, this.waiting.length);
    });
  }

  private release() {
    this.inflight--;
    const next = this.waiting.shift();
    metrics.queued.set({ service: this.service }, this.waiting.length);
    if (next) next();
  }

  stats() {
    return { inflight: this.inflight, waiting: this.waiting.length, maxInflight: this.maxInflight, maxQueue: this.maxQueue };
  }
}
