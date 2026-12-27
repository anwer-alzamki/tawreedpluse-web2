import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

/**
 * Small JSON cache. Uses Redis when REDIS_URL is configured, otherwise an
 * in-process map (single-instance development only).
 */
@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private readonly redis?: Redis;
  private readonly memory = new Map<string, MemoryEntry>();
  private readonly prefix = 'tawreed:cache:';

  constructor(config: ConfigService) {
    const url = config.get<string>('redisUrl');
    if (url) {
      this.redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
      this.redis.on('error', (e) => this.logger.warn(`Redis cache error: ${e.message}`));
    }
  }

  get driver(): 'redis' | 'memory' {
    return this.redis ? 'redis' : 'memory';
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = this.redis
        ? await this.redis.get(this.prefix + key)
        : this.memoryGet(key);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch (e) {
      this.logger.warn(`cache get failed: ${(e as Error).message}`);
      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const raw = JSON.stringify(value);
    try {
      if (this.redis) await this.redis.set(this.prefix + key, raw, 'EX', ttlSeconds);
      else this.memory.set(key, { value: raw, expiresAt: Date.now() + ttlSeconds * 1000 });
    } catch (e) {
      this.logger.warn(`cache set failed: ${(e as Error).message}`);
    }
  }

  /** Read-through helper. */
  async wrap<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    const hit = await this.get<T>(key);
    if (hit !== undefined) return hit;
    const value = await loader();
    await this.set(key, value, ttlSeconds);
    return value;
  }

  /**
   * Atomically increments a counter that expires `ttlSeconds` after its first increment
   * (fixed-window rate limiting). Returns the new value, or 0 when the cache is unreachable
   * so callers can fail open.
   */
  async increment(key: string, ttlSeconds: number): Promise<number> {
    try {
      if (this.redis) {
        const k = this.prefix + key;
        const results = await this.redis.multi().set(k, 0, 'EX', ttlSeconds, 'NX').incr(k).exec();
        const [err, count] = results?.[1] ?? [new Error('empty transaction result'), 0];
        if (err) throw err;
        return Number(count);
      }
      const current = this.memoryGet(key);
      const next = (current ? Number(JSON.parse(current)) : 0) + 1;
      const expiresAt = current ? this.memory.get(key)!.expiresAt : Date.now() + ttlSeconds * 1000;
      this.memory.set(key, { value: JSON.stringify(next), expiresAt });
      return next;
    } catch (e) {
      this.logger.warn(`cache increment failed: ${(e as Error).message}`);
      return 0;
    }
  }

  async del(key: string): Promise<void> {
    if (this.redis) await this.redis.del(this.prefix + key).catch(() => undefined);
    else this.memory.delete(key);
  }

  /** Deletes all keys starting with `keyPrefix`. */
  async delByPrefix(keyPrefix: string): Promise<void> {
    if (!this.redis) {
      for (const k of this.memory.keys()) if (k.startsWith(keyPrefix)) this.memory.delete(k);
      return;
    }
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${this.prefix}${keyPrefix}*`, 'COUNT', 200);
        cursor = next;
        if (keys.length) await this.redis.del(...keys);
      } while (cursor !== '0');
    } catch (e) {
      this.logger.warn(`cache invalidation failed: ${(e as Error).message}`);
    }
  }

  private memoryGet(key: string): string | undefined {
    const entry = this.memory.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt < Date.now()) {
      this.memory.delete(key);
      return undefined;
    }
    return entry.value;
  }

  async onModuleDestroy() {
    await this.redis?.quit().catch(() => undefined);
  }
}
