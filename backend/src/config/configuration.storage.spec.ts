import configuration from './configuration';

describe('storage and publicUrl configuration', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('derives publicUrl from Vercel URL when PUBLIC_URL is unset', () => {
    delete process.env.PUBLIC_URL;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'shely-backend-74mb.vercel.app';
    expect(configuration().publicUrl).toBe('https://shely-backend-74mb.vercel.app');
  });

  it('supports Neon Object Storage AWS_* variables and derives path-style publicUrl', () => {
    delete process.env.STORAGE_DRIVER;
    delete process.env.S3_BUCKET;
    delete process.env.S3_ENDPOINT;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;
    delete process.env.S3_PUBLIC_URL;
    process.env.AWS_S3_BUCKET = 'shely-media';
    process.env.AWS_REGION = 'eu-central-1';
    process.env.AWS_ENDPOINT_URL_S3 = 'https://br-test.storage.c-8.eu-central-1.aws.neon.tech/';
    process.env.AWS_ACCESS_KEY_ID = 'nak_live_123';
    process.env.AWS_SECRET_ACCESS_KEY = 'secret_123';

    const cfg = configuration();
    expect(cfg.storage.driver).toBe('s3');
    expect(cfg.storage.s3).toMatchObject({
      bucket: 'shely-media',
      region: 'eu-central-1',
      endpoint: 'https://br-test.storage.c-8.eu-central-1.aws.neon.tech',
      accessKeyId: 'nak_live_123',
      secretAccessKey: 'secret_123',
      publicUrl: 'https://br-test.storage.c-8.eu-central-1.aws.neon.tech/shely-media',
      forcePathStyle: true,
    });
  });

  it('infers s3 driver and bucket from Neon AWS_* + S3_PUBLIC_URL when S3_BUCKET is omitted', () => {
    delete process.env.STORAGE_DRIVER;
    delete process.env.S3_BUCKET;
    delete process.env.AWS_S3_BUCKET;
    process.env.AWS_ENDPOINT_URL_S3 = 'https://br-prod.storage.c-8.eu-central-1.aws.neon.tech';
    process.env.S3_PUBLIC_URL = 'https://br-prod.storage.c-8.eu-central-1.aws.neon.tech/shely-media';
    process.env.AWS_ACCESS_KEY_ID = 'nak_live_123';
    process.env.AWS_SECRET_ACCESS_KEY = 'secret_123';

    const cfg = configuration();
    expect(cfg.storage.driver).toBe('s3');
    expect(cfg.storage.s3.bucket).toBe('shely-media');
  });

  it('enables s3 driver when Neon endpoint + credentials exist even without S3_BUCKET or S3_PUBLIC_URL', () => {
    delete process.env.STORAGE_DRIVER;
    delete process.env.S3_BUCKET;
    delete process.env.AWS_S3_BUCKET;
    delete process.env.S3_PUBLIC_URL;
    process.env.AWS_ENDPOINT_URL_S3 = 'https://br-prod.storage.c-8.eu-central-1.aws.neon.tech';
    process.env.AWS_ACCESS_KEY_ID = 'nak_live_123';
    process.env.AWS_SECRET_ACCESS_KEY = 'secret_123';

    const cfg = configuration();
    expect(cfg.storage.driver).toBe('s3');
    expect(cfg.storage.s3.bucket).toBeUndefined();
  });

  it('prefers s3 over STORAGE_DRIVER=local on Vercel when S3 config exists, while honoring local outside Vercel', () => {
    process.env.STORAGE_DRIVER = 'local';
    process.env.AWS_ENDPOINT_URL_S3 = 'https://br-prod.storage.c-8.eu-central-1.aws.neon.tech';
    process.env.AWS_ACCESS_KEY_ID = 'nak_live_123';
    process.env.AWS_SECRET_ACCESS_KEY = 'secret_123';
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    expect(configuration().storage.driver).toBe('local');

    process.env.VERCEL = '1';
    expect(configuration().storage.driver).toBe('s3');
  });
});

