import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { lastValueFrom, of } from 'rxjs';
import { TransformInterceptor } from './transform.interceptor';

function mockContext(url = '/api/v1/products'): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ url }),
      getResponse: () => ({ statusCode: 200, headersSent: false }),
    }),
  } as unknown as ExecutionContext;
}

describe('TransformInterceptor media URL normalization', () => {
  it('normalizes legacy localhost and relative catalog/upload URLs on standard responses', async () => {
    const config = new ConfigService({
      publicUrl: 'https://shely-backend-74mb.vercel.app',
      storage: { driver: 's3', s3: { publicUrl: 'https://bucket.neon.tech/shely-media' } },
    });
    const interceptor = new TransformInterceptor(config);
    const body = {
      image: 'http://localhost:4000/images/categories/lipstick.svg',
      images: ['ignored-raw-array'],
      gallery: [{ url: '/images/products/lipstick/lipstick-01.svg' }],
      logoUrl: 'http://127.0.0.1:4000/uploads/store/2026-11/logo.png',
    };
    const next: CallHandler = { handle: () => of(body) };

    const out = (await lastValueFrom(interceptor.intercept(mockContext(), next))) as { data: typeof body };
    expect(out.data.image).toBe('https://bucket.neon.tech/shely-media/images/categories/lipstick.png');
    expect(out.data.gallery[0].url).toBe('https://bucket.neon.tech/shely-media/images/products/lipstick/lipstick-01.png');
    expect(out.data.logoUrl).toBe('https://shely-backend-74mb.vercel.app/uploads/store/2026-11/logo.png');
  });

  it('leaves audit-log diffs untouched', async () => {
    const config = new ConfigService({
      publicUrl: 'https://shely-backend-74mb.vercel.app',
      storage: { driver: 's3', s3: { publicUrl: 'https://bucket.neon.tech/shely-media' } },
    });
    const interceptor = new TransformInterceptor(config);
    const rawUrl = 'http://localhost:4000/images/categories/lipstick.svg';
    const next: CallHandler = { handle: () => of([{ newValues: { image: rawUrl } }]) };

    const out = (await lastValueFrom(interceptor.intercept(mockContext('/api/v1/admin/audit-logs'), next))) as {
      data: Array<{ newValues: { image: string } }>;
    };
    expect(out.data[0].newValues.image).toBe(rawUrl);
  });
});

