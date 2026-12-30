import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../database/prisma.service';
import { WhatsAppOtpService } from '../../modules/storefront/whatsapp-otp.service';
import type { WhatsAppClient } from '../../modules/whatsapp/whatsapp.client';
import { CacheService } from './cache.service';

interface PgRow {
  key: string;
  value: unknown;
  expiresAt: Date;
  updatedAt: Date;
}

/**
 * Simulates a shared Neon PostgreSQL `cache_entries` table across multiple
 * independent serverless instances, including row-level locking on $transaction.
 */
function createSharedPostgresMock() {
  const table = new Map<string, PgRow>();
  const keyLocks = new Map<string, Promise<void>>();

  const withKeyLock = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = keyLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    keyLocks.set(key, next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const cacheEntry = {
    findUnique: jest.fn(async ({ where }: { where: { key: string } }) => {
      const row = table.get(where.key);
      return row ? { value: row.value, expiresAt: row.expiresAt } : null;
    }),
    upsert: jest.fn(async ({ where, create, update }: { where: { key: string }; create: Omit<PgRow, 'updatedAt'>; update: Partial<PgRow> }) => {
      const existing = table.get(where.key);
      const now = new Date();
      if (existing) {
        const nextRow: PgRow = {
          key: where.key,
          value: update.value ?? existing.value,
          expiresAt: update.expiresAt ?? existing.expiresAt,
          updatedAt: now,
        };
        table.set(where.key, nextRow);
        return nextRow;
      }
      const created: PgRow = {
        key: create.key,
        value: create.value,
        expiresAt: create.expiresAt,
        updatedAt: now,
      };
      table.set(where.key, created);
      return created;
    }),
    deleteMany: jest.fn(async ({ where }: { where: { key?: string | { startsWith?: string }; expiresAt?: { lte?: Date } } }) => {
      let count = 0;
      for (const [k, v] of Array.from(table.entries())) {
        const keyMatches =
          !where.key ||
          (typeof where.key === 'string' && k === where.key) ||
          (typeof where.key === 'object' && typeof where.key.startsWith === 'string' && k.startsWith(where.key.startsWith));
        const expMatches = !where.expiresAt?.lte || v.expiresAt.getTime() <= where.expiresAt.lte.getTime();
        if (keyMatches && expMatches) {
          table.delete(k);
          count += 1;
        }
      }
      return { count };
    }),
  };

  const makePrisma = () =>
    ({
      cacheEntry,
      $queryRaw: jest.fn(async (sqlObj: { values?: unknown[]; strings?: string[] }) => {
        const sqlText = (sqlObj?.strings ?? []).join(' ');
        const values = sqlObj?.values ?? [];
        const key = String(values[0] ?? '');

        if (sqlText.includes('FOR UPDATE')) {
          const row = table.get(key);
          return row ? [{ value: row.value, expiresAt: row.expiresAt }] : [];
        }

        // Atomic increment SQL
        return withKeyLock(key, async () => {
          const expiresAt = values[1] instanceof Date ? values[1] : new Date(Date.now() + 60_000);
          const existing = table.get(key);
          const now = new Date();
          if (!existing || existing.expiresAt.getTime() <= now.getTime()) {
            table.set(key, { key, value: 1, expiresAt, updatedAt: now });
            return [{ count: 1 }];
          }
          const next = Number(existing.value ?? 0) + 1;
          table.set(key, { key, value: next, expiresAt: existing.expiresAt, updatedAt: now });
          return [{ count: next }];
        });
      }),
      $executeRaw: jest.fn(async () => 0),
      $transaction: jest.fn(async <T>(cb: (tx: unknown) => Promise<T>): Promise<T> => {
        // Lock by otp key if single-key transaction
        return withKeyLock('tx', () => cb(makePrisma()));
      }),
    }) as unknown as PrismaService;

  return { table, makePrisma };
}

describe('CacheService (PostgreSQL persistence, Redis priority, production fail-closed, OTP & concurrency)', () => {
  const mkConfig = (overrides: Record<string, string | undefined> = {}) =>
    ({
      get: (k: string) => overrides[k],
    }) as unknown as ConfigService;

  it('persists conversation state and clientMessageId idempotency across separate serverless instances via PostgreSQL', async () => {
    const { makePrisma } = createSharedPostgresMock();
    const instanceA = new CacheService(mkConfig({ nodeEnv: 'production' }), makePrisma());
    const instanceB = new CacheService(mkConfig({ nodeEnv: 'production' }), makePrisma());

    expect(instanceA.driver).toBe('postgres');
    expect(instanceB.driver).toBe('postgres');

    await instanceA.set(
      'storefront:conv:guest:sess-1:conv-1',
      { id: 'conv-1', ownerKey: 'guest:sess-1', turns: [{ role: 'user', text: 'اقلام' }] },
      3600,
    );
    await instanceA.set('storefront:idem:guest:sess-1:msg-1', { conversationId: 'conv-1', turn: { id: 't1' } }, 600);

    const convFromB = await instanceB.get<{ id: string; ownerKey: string }>('storefront:conv:guest:sess-1:conv-1');
    const idemFromB = await instanceB.get<{ conversationId: string }>('storefront:idem:guest:sess-1:msg-1');
    const crossGuest = await instanceB.get('storefront:conv:guest:sess-2:conv-1');

    expect(convFromB?.id).toBe('conv-1');
    expect(idemFromB?.conversationId).toBe('conv-1');
    expect(crossGuest).toBeUndefined();
  });

  it('never returns expired entries and deletes them on read', async () => {
    const { table, makePrisma } = createSharedPostgresMock();
    const cache = new CacheService(mkConfig({ nodeEnv: 'production' }), makePrisma());

    table.set('expired:key', {
      key: 'expired:key',
      value: { secret: 'stale' },
      expiresAt: new Date(Date.now() - 5000),
      updatedAt: new Date(),
    });

    const res = await cache.get('expired:key');
    expect(res).toBeUndefined();
    expect(table.has('expired:key')).toBe(false);
  });

  it('handles concurrent writes and atomic rate-limit increments consistently across instances', async () => {
    const { makePrisma } = createSharedPostgresMock();
    const instanceA = new CacheService(mkConfig({ nodeEnv: 'production' }), makePrisma());
    const instanceB = new CacheService(mkConfig({ nodeEnv: 'production' }), makePrisma());

    await Promise.all([
      instanceA.set('concurrent:k', { step: 1 }, 60),
      instanceB.set('concurrent:k', { step: 2 }, 60),
      instanceA.set('concurrent:k', { step: 3 }, 60),
    ]);
    const finalVal = await instanceA.get<{ step: number }>('concurrent:k');
    expect([1, 2, 3]).toContain(finalVal?.step);

    const counts = await Promise.all([
      instanceA.increment('rate:guest:1', 900),
      instanceB.increment('rate:guest:1', 900),
      instanceA.increment('rate:guest:1', 900),
      instanceB.increment('rate:guest:1', 900),
      instanceA.increment('rate:guest:1', 900),
      instanceB.increment('rate:guest:1', 900),
    ]);
    expect(counts.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('enforces atomic OTP attempt increments across concurrent verification requests without plaintext storage', async () => {
    const { table, makePrisma } = createSharedPostgresMock();
    const cacheA = new CacheService(mkConfig({ nodeEnv: 'production' }), makePrisma());
    const cacheB = new CacheService(mkConfig({ nodeEnv: 'production' }), makePrisma());

    const waClient = {
      canSend: true,
      sendTemplate: jest.fn(async () => ({ status: 'SENT' })),
    } as unknown as WhatsAppClient;

    const otpConfig = {
      get: (k: string) =>
        k === 'whatsapp'
          ? { otpTtlSeconds: 300, otpMaxAttempts: 3, otpResendCooldownSeconds: 60, otpTemplateName: 'auth_otp', otpTemplateLanguage: 'ar' }
          : undefined,
    } as unknown as ConfigService;

    const otpA = new WhatsAppOtpService(cacheA, otpConfig, waClient);
    const otpB = new WhatsAppOtpService(cacheB, otpConfig, waClient);

    const issued = await otpA.issueAndSendOtp({
      ownerKey: 'guest:sess-otp',
      conversationId: 'conv-otp',
      customerId: 'cust-otp',
      phone: '+967771234567',
    });
    expect(issued).toEqual({ issued: true, sent: true });

    const storedChallenge = table.get('storefront:otp:session:guest:sess-otp:conv-otp')?.value as Record<string, unknown>;
    expect(storedChallenge.codeHashHex).toBeDefined();
    expect(JSON.stringify(storedChallenge)).not.toContain('otpCode');

    // Fire 3 concurrent wrong OTP checks across two separate instances (maxAttempts = 3)
    const results = await Promise.all([
      otpA.verifyOtp({ ownerKey: 'guest:sess-otp', conversationId: 'conv-otp', normalizedPhone: '+967771234567', otpCode: '000000' }),
      otpB.verifyOtp({ ownerKey: 'guest:sess-otp', conversationId: 'conv-otp', normalizedPhone: '+967771234567', otpCode: '111111' }),
      otpA.verifyOtp({ ownerKey: 'guest:sess-otp', conversationId: 'conv-otp', normalizedPhone: '+967771234567', otpCode: '222222' }),
    ]);

    expect(results.every((r) => !r.ok)).toBe(true);
    expect(results.some((r) => r.reason === 'MAX_ATTEMPTS')).toBe(true);
    expect(table.has('storefront:otp:session:guest:sess-otp:conv-otp')).toBe(false);
  });

  it('prefers Redis when REDIS_URL is configured and fails safely in production when neither Redis nor PostgreSQL is available', async () => {
    const prodNoStorage = new CacheService(mkConfig({ nodeEnv: 'production' }), undefined);
    expect(prodNoStorage.driver).toBe('unavailable');
    await expect(prodNoStorage.get('any')).rejects.toThrow(ServiceUnavailableException);
    await expect(prodNoStorage.set('any', { ok: true }, 60)).rejects.toThrow(ServiceUnavailableException);
    await expect(prodNoStorage.increment('any', 60)).rejects.toThrow(ServiceUnavailableException);

    // Local/test environment still supports in-memory Map when persistent storage is omitted
    const devMemory = new CacheService(mkConfig({ nodeEnv: 'test' }), undefined);
    expect(devMemory.driver).toBe('memory');
    await devMemory.set('local:k', { ok: true }, 60);
    expect(await devMemory.get<{ ok: boolean }>('local:k')).toEqual({ ok: true });

    // Redis priority when REDIS_URL is configured
    const { makePrisma } = createSharedPostgresMock();
    const redisPreferred = new CacheService(
      mkConfig({ nodeEnv: 'production', redisUrl: 'redis://127.0.0.1:6379' }),
      makePrisma(),
    );
    expect(redisPreferred.driver).toBe('redis');
    await redisPreferred.onModuleDestroy();
  });

  it('performs atomic WATCH/MULTI/EXEC updates across multiple Redis-backed CacheService instances and fails closed if unsupported', async () => {
    const store = new Map<string, { value: string; expiresAtMs: number; version: number }>();

    const makeFakeRedis = () => {
      let watchedKey: string | null = null;
      let watchedVersion = -1;
      return {
        watch: jest.fn(async (k: string) => {
          watchedKey = k;
          watchedVersion = store.get(k)?.version ?? 0;
        }),
        unwatch: jest.fn(async () => {
          watchedKey = null;
          watchedVersion = -1;
        }),
        get: jest.fn(async (k: string) => {
          const entry = store.get(k);
          if (!entry || entry.expiresAtMs <= Date.now()) return null;
          return entry.value;
        }),
        pttl: jest.fn(async (k: string) => {
          const entry = store.get(k);
          if (!entry) return -2;
          const rem = entry.expiresAtMs - Date.now();
          if (rem <= 0) {
            store.delete(k);
            return -2;
          }
          return rem;
        }),
        multi: jest.fn(() => {
          const ops: Array<() => void> = [];
          const tx = {
            del: (k: string) => {
              ops.push(() => store.delete(k));
              return tx;
            },
            set: (k: string, val: string, _exFlag: string, ttlSec: number) => {
              ops.push(() => {
                const prevVer = store.get(k)?.version ?? 0;
                store.set(k, {
                  value: val,
                  expiresAtMs: Date.now() + ttlSec * 1000,
                  version: prevVer + 1,
                });
              });
              return tx;
            },
            exec: jest.fn(async () => {
              // Simulate optimistic concurrency check against watchedKey version
              if (watchedKey) {
                const currentVer = store.get(watchedKey)?.version ?? 0;
                if (currentVer !== watchedVersion) {
                  watchedKey = null;
                  return null; // Contention -> triggers retry
                }
              }
              for (const op of ops) op();
              watchedKey = null;
              return ops.map(() => [null, 'OK']);
            }),
          };
          return tx;
        }),
        quit: jest.fn(async () => 'OK'),
      };
    };

    const instA = new CacheService(mkConfig({ nodeEnv: 'production' }), undefined);
    const instB = new CacheService(mkConfig({ nodeEnv: 'production' }), undefined);
    (instA as unknown as { redis: unknown }).redis = makeFakeRedis();
    (instB as unknown as { redis: unknown }).redis = makeFakeRedis();

    // Missing/expired key starts undefined
    const firstClaim = await Promise.all([
      instA.atomicUpdate<{ count: number }>('redis:counter', 120, (cur) => ({
        next: { count: (cur?.count ?? 0) + 1 },
        ttlSeconds: 120,
      })),
      instB.atomicUpdate<{ count: number }>('redis:counter', 120, (cur) => ({
        next: { count: (cur?.count ?? 0) + 1 },
        ttlSeconds: 120,
      })),
    ]);

    expect(firstClaim.map((r) => r?.count).sort()).toEqual([1, 2]);
    expect(JSON.parse(store.get('tawreed:cache:redis:counter')!.value)).toEqual({ count: 2 });

    // Expired key is treated as missing
    store.get('tawreed:cache:redis:counter')!.expiresAtMs = Date.now() - 1000;
    const afterExpiry = await instA.atomicUpdate<{ count: number }>('redis:counter', 60, (cur, expMs) => {
      expect(cur).toBeUndefined();
      expect(expMs).toBeUndefined();
      return { next: { count: 1 }, ttlSeconds: 60 };
    });
    expect(afterExpiry).toEqual({ count: 1 });

    // Fail safely when Redis client lacks WATCH/MULTI
    const brokenRedisInst = new CacheService(mkConfig({ nodeEnv: 'production' }), undefined);
    (brokenRedisInst as unknown as { redis: unknown }).redis = { get: jest.fn(), set: jest.fn(), quit: jest.fn() };
    await expect(
      brokenRedisInst.atomicUpdate('redis:broken', 60, () => ({ next: { ok: true } })),
    ).rejects.toThrow(ServiceUnavailableException);
  });
});
