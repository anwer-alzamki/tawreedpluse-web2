import { DeleteObjectCommand, ListBucketsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'fs';
import { mkdir, mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import configuration from '../../config/configuration';
import { StorageService } from './storage.service';

jest.mock('fs/promises', () => {
  const actual = jest.requireActual<typeof import('fs/promises')>('fs/promises');
  return { ...actual, mkdir: jest.fn(actual.mkdir) };
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function s3Config(overrides: Record<string, unknown> = {}) {
  return new ConfigService({
    publicUrl: 'https://shely-backend-74mb.vercel.app',
    storage: {
      driver: 's3',
      localDir: 'uploads',
      maxFileSizeMb: 5,
      s3: {
        bucket: 'shely-media',
        region: 'eu-central-1',
        endpoint: 'https://br-test.storage.c-8.eu-central-1.aws.neon.tech',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        forcePathStyle: true,
        ...overrides,
      },
    },
  });
}

describe('StorageService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uploads directly to configured S3 bucket and returns derived URL', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never);
    const svc = new StorageService(s3Config());

    const stored = await svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' });

    expect(send).toHaveBeenCalledTimes(1);
    const cmd = send.mock.calls[0][0];
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect((cmd as PutObjectCommand).input).toMatchObject({
      Bucket: 'shely-media',
      ContentType: 'image/png',
    });
    expect(stored.key).toMatch(/^banners\/\d{4}-\d{2}\/.+\.png$/);
    expect(stored.url).toBe(`https://br-test.storage.c-8.eu-central-1.aws.neon.tech/shely-media/${stored.key}`);
  });

  it('throws clear ServiceUnavailableException when ListBuckets returns zero or multiple buckets', async () => {
    jest
      .spyOn(S3Client.prototype, 'send')
      .mockResolvedValueOnce({ Buckets: [] } as never)
      .mockResolvedValueOnce({ Buckets: [{ Name: 'b1' }, { Name: 'b2' }] } as never);
    const svc = new StorageService(s3Config({ bucket: undefined }));

    await expect(svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' })).rejects.toThrow(
      /No S3 buckets found/,
    );
    await expect(svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' })).rejects.toThrow(
      /Multiple S3 buckets found/,
    );
  });

  it('discovers and caches single Neon bucket via ListBucketsCommand when bucket env is unset', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (cmd) => {
      if (cmd instanceof ListBucketsCommand) return { Buckets: [{ Name: 'shely-media' }] } as never;
      return {} as never;
    });
    const svc = new StorageService(s3Config({ bucket: undefined }));

    const first = await svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' });
    const second = await svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' });
    await svc.remove(first.key);

    expect(first.url).toBe(`https://br-test.storage.c-8.eu-central-1.aws.neon.tech/shely-media/${first.key}`);
    expect(second.url).toBe(`https://br-test.storage.c-8.eu-central-1.aws.neon.tech/shely-media/${second.key}`);
    const listCalls = send.mock.calls.filter(([c]) => c instanceof ListBucketsCommand);
    const deleteCalls = send.mock.calls.filter(([c]) => c instanceof DeleteObjectCommand);
    expect(listCalls).toHaveLength(1);
    expect((deleteCalls[0][0] as DeleteObjectCommand).input.Bucket).toBe('shely-media');
  });

  it('translates S3 failures into ServiceUnavailableException and clears failed bucket cache', async () => {
    let fail = true;
    jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (cmd) => {
      if (cmd instanceof ListBucketsCommand) {
        if (fail) throw new Error('network hiccup');
        return { Buckets: [{ Name: 'shely-media' }] } as never;
      }
      return {} as never;
    });
    const svc = new StorageService(s3Config({ bucket: undefined }));

    await expect(svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    fail = false;
    await expect(svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' })).resolves.toMatchObject({
      key: expect.stringMatching(/^banners\//),
    });
  });

  it('surfaces ServiceUnavailableException when local directory is read-only (EROFS)', async () => {
    const erofs = Object.assign(new Error('EROFS: read-only file system, mkdir'), { code: 'EROFS' });
    (mkdir as jest.Mock).mockRejectedValueOnce(erofs);
    const svc = new StorageService(
      new ConfigService({
        publicUrl: 'https://shely-backend-74mb.vercel.app',
        storage: { driver: 'local', localDir: '/var/task/uploads', maxFileSizeMb: 5, s3: { forcePathStyle: true } },
      }),
    );

    await expect(svc.save(PNG, { folder: 'banners', ext: 'png', mime: 'image/png' })).rejects.toMatchObject({
      name: ServiceUnavailableException.name,
      message: expect.stringMatching(/not writable/i),
    });
  });

  it('surfaces actionable ServiceUnavailableException when Vercel Lambda mkdir throws ENOENT under /var/task', async () => {
    const enoent = Object.assign(new Error("ENOENT: no such file or directory, mkdir '/var/task/uploads'"), {
      code: 'ENOENT',
    });
    (mkdir as jest.Mock).mockRejectedValueOnce(enoent);
    const svc = new StorageService(
      new ConfigService({
        publicUrl: 'https://shely-backend-74mb.vercel.app',
        storage: { driver: 'local', localDir: '/var/task/uploads', maxFileSizeMb: 5, s3: { forcePathStyle: true } },
      }),
    );

    await expect(svc.save(PNG, { folder: 'payment-methods', ext: 'png', mime: 'image/png' })).rejects.toMatchObject({
      name: ServiceUnavailableException.name,
      message: expect.stringMatching(/not writable.*AWS_ENDPOINT_URL_S3/i),
    });
  });

  it('strips accidental quotes from S3 env vars and supports AWS_ENDPOINT_URL alias in configuration', () => {
    const prev = { ...process.env };
    try {
      process.env.VERCEL = '1';
      process.env.STORAGE_DRIVER = '"local"';
      process.env.S3_BUCKET = '"shely-media"';
      process.env.AWS_ENDPOINT_URL = '"https://br-prod.storage.c-8.eu-central-1.aws.neon.tech/"';
      process.env.AWS_ACCESS_KEY_ID = '"nak_key"';
      process.env.AWS_SECRET_ACCESS_KEY = '"secret_val"';
      process.env.AWS_REGION = '"eu-central-1"';
      delete process.env.S3_ENDPOINT;
      delete process.env.AWS_ENDPOINT_URL_S3;
      delete process.env.S3_PUBLIC_URL;

      const cfg = configuration();
      expect(cfg.storage.driver).toBe('s3');
      expect(cfg.storage.s3.bucket).toBe('shely-media');
      expect(cfg.storage.s3.endpoint).toBe('https://br-prod.storage.c-8.eu-central-1.aws.neon.tech');
      expect(cfg.storage.s3.publicUrl).toBe('https://br-prod.storage.c-8.eu-central-1.aws.neon.tech/shely-media');
      expect(cfg.storage.s3.accessKeyId).toBe('nak_key');
      expect(cfg.storage.s3.secretAccessKey).toBe('secret_val');
      expect(cfg.storage.s3.region).toBe('eu-central-1');
    } finally {
      process.env = prev;
    }
  });

  it('automatically uses database storage driver on Vercel when S3 credentials are absent and persists/reads/removes uploads', async () => {
    const prev = { ...process.env };
    const store = new Map<string, { id: string; key: string; mimeType: string; size: number; data: Buffer }>();
    const prismaStub = {
      storedUpload: {
        create: jest.fn(async ({ data }: { data: { key: string; mimeType: string; size: number; data: Buffer } }) => {
          const row = { id: 'upload-1', ...data };
          store.set(row.key, row);
          return row;
        }),
        findUnique: jest.fn(async ({ where }: { where: { key: string } }) => store.get(where.key) ?? null),
        deleteMany: jest.fn(async ({ where }: { where: { key: string } }) => {
          store.delete(where.key);
          return { count: 1 };
        }),
      },
    };
    try {
      process.env.VERCEL = '1';
      process.env.STORAGE_DRIVER = 'local';
      delete process.env.S3_BUCKET;
      delete process.env.S3_ENDPOINT;
      delete process.env.AWS_ENDPOINT_URL_S3;
      delete process.env.AWS_ENDPOINT_URL;
      delete process.env.S3_ACCESS_KEY_ID;
      delete process.env.AWS_ACCESS_KEY_ID;
      delete process.env.S3_SECRET_ACCESS_KEY;
      delete process.env.AWS_SECRET_ACCESS_KEY;

      const cfg = configuration();
      expect(cfg.storage.driver).toBe('database');

      const svc = new StorageService(
        new ConfigService({
          publicUrl: 'https://shely-backend-74mb.vercel.app',
          storage: cfg.storage,
        }),
        prismaStub as never,
      );
      expect(svc.driver).toBe('database');

      const saved = await svc.save(PNG, { folder: 'payment-methods', ext: 'png', mime: 'image/png' });
      expect(saved.key).toMatch(/^payment-methods\/\d{4}-\d{2}\/.+\.png$/);
      expect(saved.url).toBe(`https://shely-backend-74mb.vercel.app/uploads/${saved.key}`);

      const fetched = await svc.readFromDatabase(saved.key);
      expect(fetched).toMatchObject({ id: 'upload-1', key: saved.key, mimeType: 'image/png', size: PNG.length });
      expect(fetched!.data.equals(PNG)).toBe(true);

      await svc.remove(saved.key);
      expect(await svc.readFromDatabase(saved.key)).toBeNull();
    } finally {
      process.env = prev;
    }
  });

  it('writes and removes local payment-methods files when local directory is writable', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'shely-storage-'));
    try {
      const svc = new StorageService(
        new ConfigService({
          publicUrl: 'http://localhost:4000',
          storage: { driver: 'local', localDir: dir, maxFileSizeMb: 5, s3: { forcePathStyle: true } },
        }),
      );
      const stored = await svc.save(PNG, { folder: 'payment-methods', ext: 'png', mime: 'image/png' });
      expect(stored.key).toMatch(/^payment-methods\/\d{4}-\d{2}\/.+\.png$/);
      expect(stored.url).toBe(`http://localhost:4000/uploads/${stored.key}`);
      expect(existsSync(join(dir, stored.key))).toBe(true);
      await svc.remove(stored.key);
      expect(existsSync(join(dir, stored.key))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
