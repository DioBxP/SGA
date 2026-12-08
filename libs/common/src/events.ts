import amqp, { ChannelModel, ConfirmChannel, Channel, ConsumeMessage } from 'amqplib';
import type { Pool, PoolClient } from 'pg';
import { env, envInt } from './config';
import { metrics } from './metrics';

export const EXCHANGE = 'sga.events';

export interface SgaEvent<T = any> {
  id: string;
  type: string;
  source: string;
  occurredAt: string;
  payload: T;
}

/** SQL que cada servicio incluye en su esquema para el patrón outbox y consumo idempotente. */
export const OUTBOX_SQL = `
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (
  event_id text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);`;

/**
 * Patrón outbox: el evento se guarda en la MISMA transacción que el cambio de negocio.
 * Si la transacción falla, el evento no existe; si RabbitMQ está caído, el evento espera
 * en la tabla y se publica cuando vuelve. Nunca se avisa de una matrícula que no se confirmó.
 */
export async function writeOutbox(client: PoolClient, type: string, payload: unknown): Promise<void> {
  await client.query('INSERT INTO outbox (type, payload) VALUES ($1, $2)', [type, JSON.stringify(payload)]);
}

/** Registra un evento como procesado; devuelve false si ya se había procesado (entrega duplicada). */
export async function markProcessed(client: PoolClient, eventId: string): Promise<boolean> {
  const r = await client.query('INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [eventId]);
  return r.rowCount === 1;
}

export class EventBus {
  private conn?: ChannelModel;
  private pubCh?: ConfirmChannel;
  private connecting = false;
  private readonly consumers: Array<{ queue: string; keys: string[]; handler: (e: SgaEvent) => Promise<void> }> = [];
  private relayTimer?: NodeJS.Timeout;
  connected = false;

  constructor(private readonly service: string) {}

  async connect(): Promise<void> {
    if (this.connecting || this.connected) return;
    this.connecting = true;
    const url = env('RABBITMQ_URL', 'amqp://guest:guest@localhost:5672');
    while (!this.connected) {
      try {
        this.conn = await amqp.connect(url, { timeout: 3000 });
        this.conn.on('error', () => undefined);
        this.conn.on('close', () => {
          this.connected = false;
          this.pubCh = undefined;
          console.warn(`[rabbitmq:${this.service}] conexión cerrada; reintentando`);
          setTimeout(() => this.connect().catch(() => undefined), 3000);
        });
        this.pubCh = await this.conn.createConfirmChannel();
        await this.pubCh.assertExchange(EXCHANGE, 'topic', { durable: true });
        for (const c of this.consumers) await this.bindConsumer(c);
        this.connected = true;
        console.log(`[rabbitmq:${this.service}] conectado`);
      } catch (e: any) {
        console.warn(`[rabbitmq:${this.service}] no disponible (${e.message}); reintento en 3 s`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    this.connecting = false;
  }

  /** Suscribe un manejador. La cola es durable: si el servicio está caído, los eventos esperan. */
  async subscribe(keys: string[], handler: (e: SgaEvent) => Promise<void>): Promise<void> {
    const c = { queue: `${this.service}.events`, keys, handler };
    this.consumers.push(c);
    if (this.connected) await this.bindConsumer(c);
  }

  private async bindConsumer(c: { queue: string; keys: string[]; handler: (e: SgaEvent) => Promise<void> }) {
    const ch: Channel = await this.conn!.createChannel();
    await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
    await ch.assertQueue(c.queue, { durable: true });
    for (const k of c.keys) await ch.bindQueue(c.queue, EXCHANGE, k);
    await ch.prefetch(envInt('EVENT_PREFETCH', 20));
    await ch.consume(c.queue, async (msg: ConsumeMessage | null) => {
      if (!msg) return;
      try {
        const evt = JSON.parse(msg.content.toString()) as SgaEvent;
        await c.handler(evt);
        ch.ack(msg);
      } catch (e: any) {
        console.error(`[eventos:${this.service}] fallo procesando: ${e.message}`);
        // Se reintenta una vez; si vuelve a fallar se descarta para no bloquear la cola
        ch.nack(msg, false, !msg.fields.redelivered);
      }
    });
  }

  /** Publica periódicamente los eventos pendientes del outbox. */
  startOutboxRelay(pool: Pool, intervalMs = 500): void {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const pending = await pool.query('SELECT count(*)::int AS n FROM outbox WHERE published_at IS NULL');
        metrics.outboxPending.set({ service: this.service }, pending.rows[0].n);
        if (!this.connected || !this.pubCh || pending.rows[0].n === 0) return;
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const rows = await client.query(
            'SELECT id, type, payload, created_at FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT 200 FOR UPDATE SKIP LOCKED',
          );
          for (const r of rows.rows) {
            const evt: SgaEvent = {
              id: `${this.service}-${r.id}`,
              type: r.type,
              source: this.service,
              occurredAt: new Date(r.created_at).toISOString(),
              payload: r.payload,
            };
            this.pubCh.publish(EXCHANGE, r.type, Buffer.from(JSON.stringify(evt)), { persistent: true, messageId: evt.id });
          }
          await this.pubCh.waitForConfirms();
          if (rows.rows.length) {
            await client.query('UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])', [rows.rows.map((r) => r.id)]);
          }
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw e;
        } finally {
          client.release();
        }
      } catch (e: any) {
        // BD o broker no disponibles: se reintenta en el siguiente ciclo
      } finally {
        running = false;
      }
    };
    this.relayTimer = setInterval(() => void tick(), intervalMs);
    this.relayTimer.unref();
  }

  async close() {
    if (this.relayTimer) clearInterval(this.relayTimer);
    await this.conn?.close().catch(() => undefined);
  }
}
