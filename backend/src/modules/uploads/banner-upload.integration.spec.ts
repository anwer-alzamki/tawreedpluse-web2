import { ListBucketsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Global, Module, RequestMethod } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CacheService } from '../../common/cache/cache.service';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { StorageService } from '../../common/storage/storage.service';
import configuration from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { AdminBannersController } from '../app-content/content.controller';
import { ContentService } from '../app-content/content.service';
import { SettingsService } from '../app-content/settings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ProductsPublicService } from '../products/products-public.service';
import { UploadsModule } from './uploads.module';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

@Global()
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
class TestStorageModule {}

describe('Banner upload & creation HTTP flow (integration)', () => {
  const savedEnv = { ...process.env };
  let app: NestExpressApplication;
  const createdBanners: Array<Record<string, unknown>> = [];
  const storedUploads = new Map<string, { id: string; key: string; mimeType: string; size: number; data: Buffer }>();

  const prismaStub = {
    banner: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: 'banner-1', createdAt: new Date(), updatedAt: new Date(), ...data };
        createdBanners.push(row);
        return row;
      }),
    },
    storedUpload: {
      create: jest.fn(async ({ data }: { data: { key: string; mimeType: string; size: number; data: Buffer } }) => {
        const row = { id: `up-${storedUploads.size + 1}`, ...data };
        storedUploads.set(row.key, row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => storedUploads.get(where.key) ?? null),
      deleteMany: jest.fn(async ({ where }: { where: { key: string } }) => {
        storedUploads.delete(where.key);
        return { count: 1 };
      }),
    },
  };
  const cacheStub = { delByPrefix: jest.fn().mockResolvedValue(undefined) };

  beforeEach(async () => {
    createdBanners.length = 0;
    storedUploads.clear();
    jest.restoreAllMocks();
    process.env = {
      ...savedEnv,
      NODE_ENV: 'production',
      VERCEL: '1',
      STORAGE_DRIVER: 'local',
      AWS_ENDPOINT_URL_S3: 'https://br-prod.storage.c-8.eu-central-1.aws.neon.tech',
      AWS_ACCESS_KEY_ID: 'nak_test',
      AWS_SECRET_ACCESS_KEY: 'secret_test',
      AWS_REGION: 'eu-central-1',
    };
    delete process.env.S3_BUCKET;
    delete process.env.AWS_S3_BUCKET;
    delete process.env.S3_PUBLIC_URL;
  });

  afterEach(async () => {
    await app?.close();
    process.env = { ...savedEnv };
  });

  async function bootApp() {
    @Global()
    @Module({
      providers: [{ provide: PrismaService, useValue: prismaStub }],
      exports: [PrismaService],
    })
    class TestPrismaModule {}

    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [configuration] }),
        TestPrismaModule,
        TestStorageModule,
        UploadsModule,
      ],
      controllers: [AdminBannersController],
      providers: [
        ContentService,
        { provide: CacheService, useValue: cacheStub },
        { provide: SettingsService, useValue: {} },
        { provide: ProductsPublicService, useValue: {} },
        { provide: NotificationsService, useValue: {} },
      ],
    }).compile();

    app = mod.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api/v1', {
      exclude: [{ path: 'uploads/:folder/:period/:filename', method: RequestMethod.GET }],
    });
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalInterceptors(new TransformInterceptor(app.get(ConfigService)));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    return app.getHttpServer();
  }

  it('uploads banner image to auto-discovered Neon bucket and creates banner cleanly', async () => {
    jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (cmd) => {
      if (cmd instanceof ListBucketsCommand) return { Buckets: [{ Name: 'shely-media' }] } as never;
      if (cmd instanceof PutObjectCommand) return { $metadata: { httpStatusCode: 200 } } as never;
      return {} as never;
    });

    const server = await bootApp();

    const up = await request(server)
      .post('/api/v1/admin/uploads?folder=banners')
      .attach('file', PNG, 'banner.png')
      .expect(201);

    expect(up.body.success).toBe(true);
    expect(up.body.data.url).toMatch(
      /^https:\/\/br-prod\.storage\.c-8\.eu-central-1\.aws\.neon\.tech\/shely-media\/banners\/\d{4}-\d{2}\/.+\.png$/,
    );

    const created = await request(server)
      .post('/api/v1/admin/banners')
      .send({
        titleEn: 'Spring Sale',
        titleAr: 'تخفيضات الربيع',
        imageUrl: up.body.data.url,
        placement: 'HOME_HERO',
        actionType: 'NONE',
        isActive: true,
      })
      .expect(201);

    expect(created.body.data.imageUrl).toBe(up.body.data.url);
    expect(createdBanners).toHaveLength(1);
    expect(cacheStub.delByPrefix).toHaveBeenCalled();
  });

  it('returns actionable 503 instead of 500 Internal server error when object storage upload fails in production', async () => {
    jest.spyOn(S3Client.prototype, 'send').mockImplementation(async () => {
      throw new Error('AccessDenied');
    });

    const server = await bootApp();

    const res = await request(server)
      .post('/api/v1/admin/uploads?folder=banners')
      .attach('file', PNG, 'banner.png')
      .expect(503);

    expect(res.body.success).toBe(false);
    expect(res.body.statusCode).toBe(503);
    expect(res.body.message).toMatch(/object storage/i);
  });

  it('persists payment-methods logo in PostgreSQL on Vercel when S3 env vars are not configured and serves it publicly at /uploads/*', async () => {
    delete process.env.AWS_ENDPOINT_URL_S3;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
    delete process.env.S3_ENDPOINT;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;
    process.env.VERCEL = '1';
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'shely-backend-74mb.vercel.app';

    const server = await bootApp();

    const up = await request(server)
      .post('/api/v1/admin/uploads?folder=payment-methods')
      .attach('file', PNG, 'jawali-logo.png')
      .expect(201);

    expect(up.body.success).toBe(true);
    expect(up.body.data.key).toMatch(/^payment-methods\/\d{4}-\d{2}\/.+\.png$/);
    expect(up.body.data.url).toBe(`https://shely-backend-74mb.vercel.app/uploads/${up.body.data.key}`);

    const fetched = await request(server).get(`/uploads/${up.body.data.key}`).expect(200);
    expect(fetched.headers['content-type']).toMatch(/^image\/png/);
    expect(fetched.headers['cache-control']).toContain('immutable');
    expect(Buffer.from(fetched.body).equals(PNG)).toBe(true);

    // Conditional ETag returns 304 Not Modified
    await request(server)
      .get(`/uploads/${up.body.data.key}`)
      .set('If-None-Match', fetched.headers.etag)
      .expect(304);
  });
});
