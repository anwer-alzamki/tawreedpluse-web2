import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';

export type JobHandler<T = unknown> = (data: T) => Promise<void>;

/**
 * Background jobs. With REDIS_URL set, jobs go through BullMQ (retries with
 * exponential back-off, survives restarts). Without Redis, jobs run in-process
 * on the next tick so development works with zero infrastructure.
 */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private readonly connection?: ConnectionOptions;
  private readonly handlers = new Map<string, JobHandler>();
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];

  constructor(config: ConfigService) {
    const url = config.get<string>('redisUrl');
    if (url) {
      const u = new URL(url);
      this.connection = {
        host: u.hostname,
        port: Number(u.port || 6379),
        username: u.username || undefined,
        password: u.password || undefined,
        db: u.pathname && u.pathname !== '/' ? Number(u.pathname.slice(1)) : 0,
        tls: u.protocol === 'rediss:' ? {} : undefined,
        maxRetriesPerRequest: null,
      };
    }
  }

  get driver(): 'bullmq' | 'inline' {
    return this.connection ? 'bullmq' : 'inline';
  }

  register<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler as JobHandler);
    if (!this.connection) return;
    const queue = new Queue(name, { connection: this.connection });
    this.queues.set(name, queue);
    const worker = new Worker(name, async (job) => handler(job.data as T), {
      connection: this.connection,
      concurrency: 5,
    });
    worker.on('failed', (job, err) => this.logger.warn(`Job ${name}#${job?.id} failed: ${err.message}`));
    this.workers.push(worker);
  }

  async add<T>(name: string, data: T): Promise<void> {
    const queue = this.queues.get(name);
    if (queue) {
      await queue.add(name, data, {
        attempts: 5,
        backoff: { type: 'exponential', delay: 3000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
      return;
    }
    const handler = this.handlers.get(name);
    if (!handler) {
      this.logger.warn(`No handler registered for job "${name}"`);
      return;
    }
    setImmediate(() => {
      handler(data).catch((e: Error) => this.logger.warn(`Inline job ${name} failed: ${e.message}`));
    });
  }

  async onModuleDestroy() {
    await Promise.all(this.workers.map((w) => w.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}
