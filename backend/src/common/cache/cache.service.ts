import { Injectable, Logger, OnModuleDestroy, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import Redis from 'ioredis';
import { PrismaService } from '../../database/prisma.service';

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

export type CacheDriver = 'redis' | 'postgres' | 'memory' | 'unavailable';

const CLEANUP_BATCH_LIMIT = 100;
const CLEANUP_EVERY_N_WRITES = 25;
const CLEANUP_MIN_INTERVAL_MS = 60_000;

function isProductionEnv(config?: ConfigService): boolean {
  const cfgEnv = config?.get<string>('nodeEnv');
  return (
    cfgEnv === 'production' ||
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production'
  );
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error('Cache value is not JSON-serializable');
  }
  return JSON.parse(serialized) as Prisma.InputJsonValue;
}

/**
 * Persistent JSON cache.
 * Storage priority:
 *  1. Redis when REDIS_URL is configured.
 *  2. Neon PostgreSQL (`cache_entries` table via Prisma) when Redis is unavailable.
 *  3. In-memory Map ONLY in non-production environments when persistent storage is unavailable.
 *
 * Production never silently falls back to an in-memory Map.
 */
@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private readonly redis?: Redis;
  private readonly memory = new Map<string, MemoryEntry>();
  private readonly prefix = 'tawreed:cache:';
  private readonly production: boolean;
  private readonly inProcessLocks = new Map<string, Promise<void>>();
  private writeCounter = 0;
  private lastCleanupAtMs = 0;

  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.production = isProductionEnv(config);
    const url = config?.get<string>('redisUrl');
    if (url) {
      this.redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
      this.redis.on('error', (e) => this.logger.warn(`Redis cache error: ${e.message}`));
    } else if (this.production && !this.hasPostgresCache()) {
      this.logger.error(
        JSON.stringify({
          event: 'cache.persistent_storage_unavailable',
          driver: 'unavailable',
          reason: 'neither_redis_nor_postgres_configured',
        }),
      );
    }
  }

  private hasPostgresCache(): boolean {
    const delegate = (this.prisma as unknown as { cacheEntry?: { findUnique?: unknown; upsert?: unknown } })?.cacheEntry;
    return Boolean(delegate && typeof delegate.findUnique === 'function' && typeof delegate.upsert === 'function');
  }

  get driver(): CacheDriver {
    if (this.redis) return 'redis';
    if (this.hasPostgresCache()) return 'postgres';
    return this.production ? 'unavailable' : 'memory';
  }

  private assertAvailable(): Exclude<CacheDriver, 'unavailable'> {
    const drv = this.driver;
    if (drv === 'unavailable') {
      this.logger.error(
        JSON.stringify({
          event: 'cache.persistent_storage_unavailable',
          driver: 'unavailable',
          reason: 'production_requires_redis_or_postgres',
        }),
      );
      throw new ServiceUnavailableException('Persistent cache storage is unavailable');
    }
    return drv;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const drv = this.assertAvailable();
    try {
      if (drv === 'redis') {
        const raw = await this.redis!.get(this.prefix + key);
        return raw ? (JSON.parse(raw) as T) : undefined;
      }
      if (drv === 'postgres') {
        const row = await this.prisma!.cacheEntry.findUnique({
          where: { key },
          select: { value: true, expiresAt: true },
        });
        if (!row) return undefined;
        if (row.expiresAt.getTime() <= Date.now()) {
          await this.prisma!.cacheEntry.deleteMany({
            where: { key, expiresAt: { lte: new Date() } },
          });
          return undefined;
        }
        return row.value as unknown as T;
      }
      const raw = this.memoryGet(key);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      this.logger.warn(
        JSON.stringify({
          event: 'cache.get_failed',
          driver: drv,
          message: (e as Error).message,
        }),
      );
      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const drv = this.assertAvailable();
    const safeTtl = Math.max(1, Math.trunc(ttlSeconds));
    const expiresAt = new Date(Date.now() + safeTtl * 1000);

    try {
      if (drv === 'redis') {
        await this.redis!.set(this.prefix + key, JSON.stringify(value), 'EX', safeTtl);
        return;
      }
      if (drv === 'postgres') {
        const jsonValue = toJsonValue(value);
        await this.prisma!.cacheEntry.upsert({
          where: { key },
          create: { key, value: jsonValue, expiresAt },
          update: { value: jsonValue, expiresAt },
        });
        this.maybeCleanupExpired();
        return;
      }
      this.memory.set(key, { value: JSON.stringify(value), expiresAt: expiresAt.getTime() });
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      this.logger.warn(
        JSON.stringify({
          event: 'cache.set_failed',
          driver: drv,
          message: (e as Error).message,
        }),
      );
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
   * (fixed-window rate limiting). Returns the new value, or 0 when non-critical cache
   * is unreachable in non-fatal callers. Throws ServiceUnavailableException if production
   * has no persistent storage configured.
   */
  async increment(key: string, ttlSeconds: number): Promise<number> {
    const drv = this.assertAvailable();
    const safeTtl = Math.max(1, Math.trunc(ttlSeconds));
    const expiresAt = new Date(Date.now() + safeTtl * 1000);

    try {
      if (drv === 'redis') {
        const k = this.prefix + key;
        const results = await this.redis!.multi().set(k, 0, 'EX', safeTtl, 'NX').incr(k).exec();
        const [err, count] = results?.[1] ?? [new Error('empty transaction result'), 0];
        if (err) throw err;
        return Number(count);
      }
      if (drv === 'postgres') {
        if (typeof this.prisma!.$queryRaw === 'function') {
          const rows = await this.prisma!.$queryRaw<Array<{ count: number }>>(
            Prisma.sql`
              INSERT INTO "cache_entries" ("key", "value", "expiresAt", "updatedAt")
              VALUES (${key}, to_jsonb(1), ${expiresAt}, NOW())
              ON CONFLICT ("key") DO UPDATE SET
                "value" = CASE
                  WHEN "cache_entries"."expiresAt" <= NOW() THEN to_jsonb(1)
                  ELSE to_jsonb(COALESCE(("cache_entries"."value"#>>'{}')::int, 0) + 1)
                END,
                "expiresAt" = CASE
                  WHEN "cache_entries"."expiresAt" <= NOW() THEN ${expiresAt}
                  ELSE "cache_entries"."expiresAt"
                END,
                "updatedAt" = NOW()
              RETURNING ("value"#>>'{}')::int AS "count"
            `,
          );
          this.maybeCleanupExpired();
          return Number(rows?.[0]?.count ?? 1);
        }
        // Fallback for unit-test Prisma mocks without $queryRaw
        const existing = await this.get<number>(key);
        const next = (typeof existing === 'number' ? existing : 0) + 1;
        await this.set(key, next, safeTtl);
        return next;
      }
      const current = this.memoryGet(key);
      const next = (current ? Number(JSON.parse(current)) : 0) + 1;
      const entryExpiresAt = current ? this.memory.get(key)!.expiresAt : expiresAt.getTime();
      this.memory.set(key, { value: JSON.stringify(next), expiresAt: entryExpiresAt });
      return next;
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      this.logger.warn(
        JSON.stringify({
          event: 'cache.increment_failed',
          driver: drv,
          message: (e as Error).message,
        }),
      );
      return 0;
    }
  }

  /**
   * Atomically reads and updates (or deletes when returning null) a JSON entry.
   * - PostgreSQL: transaction with row-level `SELECT ... FOR UPDATE` lock.
   * - Redis: optimistic `WATCH` / `MULTI` / `EXEC` transaction (with bounded retries), failing closed if unsupported or contended.
   * - Memory (non-production only): serialized per-key in-process lock.
   */
  async atomicUpdate<T>(
    key: string,
    defaultTtlSeconds: number,
    updater: (current: T | undefined, expiresAtMs: number | undefined) => { next: T | null; ttlSeconds?: number },
  ): Promise<T | null> {
    const drv = this.assertAvailable();
    const safeDefaultTtl = Math.max(1, Math.trunc(defaultTtlSeconds));

    if (drv === 'postgres') {
      if (typeof this.prisma?.$transaction !== 'function') {
        throw new ServiceUnavailableException('PostgreSQL transaction support is required for atomic cache updates');
      }
      return this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ value: unknown; expiresAt: Date }>>(
          Prisma.sql`SELECT "value", "expiresAt" FROM "cache_entries" WHERE "key" = ${key} FOR UPDATE`,
        );
        const row = rows?.[0];
        const isExpired = row ? new Date(row.expiresAt).getTime() <= Date.now() : false;
        const current = row && !isExpired ? (row.value as T) : undefined;
        const currentExpMs = row && !isExpired ? new Date(row.expiresAt).getTime() : undefined;

        const { next, ttlSeconds } = updater(current, currentExpMs);
        if (next === null) {
          await tx.cacheEntry.deleteMany({ where: { key } });
          return null;
        }
        const ttl = Math.max(1, Math.trunc(ttlSeconds ?? safeDefaultTtl));
        const expiresAt = new Date(Date.now() + ttl * 1000);
        const jsonValue = toJsonValue(next);
        await tx.cacheEntry.upsert({
          where: { key },
          create: { key, value: jsonValue, expiresAt },
          update: { value: jsonValue, expiresAt },
        });
        return next;
      });
    }

    if (drv === 'redis') {
      if (typeof this.redis?.watch !== 'function' || typeof this.redis?.multi !== 'function') {
        throw new ServiceUnavailableException('Redis transaction support is required for atomic cache updates');
      }
      return this.withInProcessLock(key, async () => {
        const k = this.prefix + key;
        const MAX_RETRIES = 12;
        for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
          await this.redis!.watch(k);
          try {
            const [raw, pttl] = await Promise.all([this.redis!.get(k), this.redis!.pttl(k)]);
            const isMissingOrExpired = raw === null || pttl === -2 || pttl === 0;
            const current = isMissingOrExpired ? undefined : (JSON.parse(raw) as T);
            const currentExpMs = !isMissingOrExpired && pttl > 0 ? Date.now() + pttl : undefined;

            const { next, ttlSeconds } = updater(current, currentExpMs);
            const tx = this.redis!.multi();
            if (next === null) {
              tx.del(k);
            } else {
              const ttl = Math.max(1, Math.trunc(ttlSeconds ?? safeDefaultTtl));
              tx.set(k, JSON.stringify(next), 'EX', ttl);
            }
            const execRes = await tx.exec();
            if (execRes !== null) {
              return next;
            }
          } catch (err) {
            await this.redis!.unwatch().catch(() => undefined);
            throw err;
          }
        }
        await this.redis!.unwatch().catch(() => undefined);
        throw new ServiceUnavailableException('Concurrent cache update contention exceeded retry limit');
      });
    }

    return this.withInProcessLock(key, async () => {
      const entry = this.memory.get(key);
      const isExpired = entry ? entry.expiresAt <= Date.now() : false;
      if (isExpired) this.memory.delete(key);
      const current = entry && !isExpired ? (JSON.parse(entry.value) as T) : undefined;
      const currentExpMs = entry && !isExpired ? entry.expiresAt : undefined;
      const { next, ttlSeconds } = updater(current, currentExpMs);
      if (next === null) {
        this.memory.delete(key);
        return null;
      }
      const ttl = Math.max(1, Math.trunc(ttlSeconds ?? safeDefaultTtl));
      this.memory.set(key, { value: JSON.stringify(next), expiresAt: Date.now() + ttl * 1000 });
      return next;
    });
  }

  private async withInProcessLock<R>(key: string, fn: () => Promise<R>): Promise<R> {
    const prev = this.inProcessLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    const tail = prev.then(() => next, () => next);
    this.inProcessLocks.set(key, tail);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.inProcessLocks.get(key) === tail) {
        this.inProcessLocks.delete(key);
      }
    }
  }

  async del(key: string): Promise<void> {
    const drv = this.assertAvailable();
    if (drv === 'redis') {
      await this.redis!.del(this.prefix + key).catch(() => undefined);
      return;
    }
    if (drv === 'postgres') {
      await this.prisma!.cacheEntry.deleteMany({ where: { key } }).catch(() => undefined);
      return;
    }
    this.memory.delete(key);
  }

  /** Deletes all keys starting with `keyPrefix`. */
  async delByPrefix(keyPrefix: string): Promise<void> {
    const drv = this.assertAvailable();
    if (drv === 'memory') {
      for (const k of this.memory.keys()) if (k.startsWith(keyPrefix)) this.memory.delete(k);
      return;
    }
    if (drv === 'postgres') {
      await this.prisma!.cacheEntry.deleteMany({ where: { key: { startsWith: keyPrefix } } }).catch((e) => {
        this.logger.warn(
          JSON.stringify({
            event: 'cache.invalidation_failed',
            driver: 'postgres',
            message: (e as Error).message,
          }),
        );
      });
      return;
    }
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.redis!.scan(cursor, 'MATCH', `${this.prefix}${keyPrefix}*`, 'COUNT', 200);
        cursor = next;
        if (keys.length) await this.redis!.del(...keys);
      } while (cursor !== '0');
    } catch (e) {
      this.logger.warn(`cache invalidation failed: ${(e as Error).message}`);
    }
  }

  private maybeCleanupExpired(): void {
    if (this.driver !== 'postgres' || typeof this.prisma?.$executeRaw !== 'function') return;
    this.writeCounter += 1;
    const now = Date.now();
    if (this.writeCounter % CLEANUP_EVERY_N_WRITES !== 0 && now - this.lastCleanupAtMs < CLEANUP_MIN_INTERVAL_MS) {
      return;
    }
    this.lastCleanupAtMs = now;
    void this.prisma
      .$executeRaw(
        Prisma.sql`
          DELETE FROM "cache_entries"
          WHERE "key" IN (
            SELECT "key" FROM "cache_entries"
            WHERE "expiresAt" <= NOW()
            LIMIT ${CLEANUP_BATCH_LIMIT}
          )
        `,
      )
      .catch(() => undefined);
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
    if (this.redis) await this.redis.quit().catch(() => undefined);
  }
}
