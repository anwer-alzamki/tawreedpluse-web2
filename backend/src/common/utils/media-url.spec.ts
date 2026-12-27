import { inferS3BucketFromPublicUrl, normalizeMediaTree, normalizeMediaUrl, resolvePublicUrl, resolveS3PublicUrl } from './media-url';

describe('media-url utilities', () => {
  describe('resolvePublicUrl', () => {
    it('prefers explicit PUBLIC_URL and strips trailing slash', () => {
      expect(resolvePublicUrl({ PUBLIC_URL: 'https://api.shely.shop/', VERCEL_URL: 'preview.vercel.app' }, 4000)).toBe(
        'https://api.shely.shop',
      );
    });

    it('falls back to VERCEL_PROJECT_PRODUCTION_URL then VERCEL_URL with https scheme', () => {
      expect(resolvePublicUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'shely-backend-74mb.vercel.app' }, 4000)).toBe(
        'https://shely-backend-74mb.vercel.app',
      );
      expect(resolvePublicUrl({ VERCEL_URL: 'shely-preview.vercel.app' }, 4000)).toBe('https://shely-preview.vercel.app');
    });

    it('falls back to localhost in local dev without Vercel env vars', () => {
      expect(resolvePublicUrl({}, 4000)).toBe('http://localhost:4000');
    });
  });

  describe('resolveS3PublicUrl', () => {
    it('derives path-style endpoint URL when explicit publicUrl is omitted', () => {
      expect(
        resolveS3PublicUrl({
          bucket: 'shely-media',
          endpoint: 'https://br-123.storage.c-8.eu-central-1.aws.neon.tech/',
          forcePathStyle: true,
        }),
      ).toBe('https://br-123.storage.c-8.eu-central-1.aws.neon.tech/shely-media');
    });

    it('uses explicit S3_PUBLIC_URL when provided', () => {
      expect(
        resolveS3PublicUrl({
          bucket: 'shely-media',
          endpoint: 'https://br-123.storage.c-8.eu-central-1.aws.neon.tech',
          publicUrl: 'https://cdn.shely.shop/',
        }),
      ).toBe('https://cdn.shely.shop');
    });
  });

  describe('inferS3BucketFromPublicUrl', () => {
    it('extracts bucket from path-style S3_PUBLIC_URL matching the endpoint', () => {
      expect(
        inferS3BucketFromPublicUrl(
          'https://br-123.storage.c-8.eu-central-1.aws.neon.tech/shely-media/',
          'https://br-123.storage.c-8.eu-central-1.aws.neon.tech/',
        ),
      ).toBe('shely-media');
    });

    it('returns undefined when publicUrl uses a custom CDN host', () => {
      expect(
        inferS3BucketFromPublicUrl('https://cdn.shely.shop/media', 'https://br-123.storage.c-8.eu-central-1.aws.neon.tech'),
      ).toBeUndefined();
    });
  });

  describe('normalizeMediaUrl', () => {
    const opts = {
      publicUrl: 'https://shely-backend-74mb.vercel.app',
      mediaBaseUrl: 'https://br-123.storage.c-8.eu-central-1.aws.neon.tech/shely-media',
    };

    it('rewrites localhost catalog SVGs onto object-storage PNG URLs', () => {
      expect(normalizeMediaUrl('http://localhost:4000/images/products/lipstick/lipstick-01.svg', opts)).toBe(
        'https://br-123.storage.c-8.eu-central-1.aws.neon.tech/shely-media/images/products/lipstick/lipstick-01.png',
      );
      expect(normalizeMediaUrl('http://127.0.0.1:4000/images/categories/nail-polish.svg', opts)).toBe(
        'https://br-123.storage.c-8.eu-central-1.aws.neon.tech/shely-media/images/categories/nail-polish.png',
      );
    });

    it('rewrites relative /images and /uploads onto active public bases', () => {
      expect(normalizeMediaUrl('/images/categories/lipstick.svg', opts)).toBe(
        'https://br-123.storage.c-8.eu-central-1.aws.neon.tech/shely-media/images/categories/lipstick.png',
      );
      expect(normalizeMediaUrl('http://localhost:4000/uploads/products/2026-11/item.png', opts)).toBe(
        'https://shely-backend-74mb.vercel.app/uploads/products/2026-11/item.png',
      );
    });

    it('leaves already external HTTPS URLs untouched', () => {
      const external = 'https://cdn.shely.test/custom.jpg';
      expect(normalizeMediaUrl(external, opts)).toBe(external);
      expect(normalizeMediaUrl(null, opts)).toBeNull();
    });
  });

  describe('normalizeMediaTree', () => {
    it('normalizes nested media fields while keeping non-media strings and special instances intact', () => {
      class FakeDecimal {
        constructor(readonly v: string) {}
      }
      const createdAt = new Date('2026-11-14T00:00:00Z');
      const decimal = new FakeDecimal('12.50');
      const payload = {
        name: 'Lipstick',
        description: 'See http://localhost:4000/images/note.svg in docs',
        image: 'http://localhost:4000/images/categories/lipstick.svg',
        images: [{ url: '/images/products/lipstick/lipstick-01.svg', createdAt, price: decimal }],
      };

      const out = normalizeMediaTree(payload, { publicUrl: 'https://shely.test' });
      expect(out.image).toBe('https://shely.test/images/categories/lipstick.png');
      expect(out.images[0].url).toBe('https://shely.test/images/products/lipstick/lipstick-01.png');
      expect(out.description).toBe(payload.description);
      expect(out.images[0].createdAt).toBe(createdAt);
      expect(out.images[0].price).toBe(decimal);
    });
  });
});

