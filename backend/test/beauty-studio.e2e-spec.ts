/**
 * Beauty Studio end-to-end tests: the real Nest app against a real PostgreSQL database.
 *
 * SAFETY: refuses to run unless DATABASE_URL (exported in the shell, not read from .env)
 * points at localhost. Use a disposable database that has been migrated and seeded:
 *
 *   export DATABASE_URL=postgresql://<user>@127.0.0.1:<port>/<disposable_db>
 *   export DATABASE_URL_UNPOOLED=$DATABASE_URL NEON_BRANCH=local
 *   npx prisma migrate deploy && npm run prisma:seed && npm run test:e2e
 *
 * The suite writes test data (a product, media, a face model, a staff user, a customer and
 * an order). Uploaded files go to a temporary directory and are removed at the end.
 */
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';

const LOCAL_DB = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'ascii'), Buffer.alloc(32)]);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const LEGACY_CARD_KEYS = ['id', 'sku', 'slug', 'name', 'price', 'discountPrice', 'finalPrice', 'currency', 'inStock', 'image', 'images', 'brand', 'category', 'hasVariants', 'variants'];
const BEAUTY_CARD_KEYS = ['productType', 'isVirtualTryOnEnabled', 'virtualTryOnType', 'finish', 'texture'];

describe('Beauty Studio (e2e)', () => {
  let app: INestApplication;
  let uploadDir: string;
  let adminToken: string;
  const api = () => request(app.getHttpServer());
  const admin = (r: request.Test) => r.set('Authorization', `Bearer ${adminToken}`);
  const products = async (query: string): Promise<Json[]> => (await api().get(`/api/v1/products?limit=50&${query}`).expect(200)).body.data;
  const detail = async (slug: string, lang = 'en'): Promise<Json> => (await api().get(`/api/v1/products/${slug}`).set('Accept-Language', lang).expect(200)).body.data;

  beforeAll(async () => {
    if (!LOCAL_DB.test(process.env.DATABASE_URL ?? '')) {
      throw new Error('E2E tests only run against a local disposable database: export DATABASE_URL=postgresql://…@127.0.0.1:<port>/<db>');
    }
    uploadDir = mkdtempSync(join(tmpdir(), 'shely-e2e-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    process.env.STORAGE_DRIVER = 'local';

    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/main');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    await configureApp(app as NestExpressApplication);
    // Keep one listening server for the whole suite. Otherwise supertest starts and stops a server per
    // request, and Node's keep-alive agent can reuse a socket to a closed server (ECONNRESET flakes).
    await app.listen(0, '127.0.0.1');

    const count = (await api().get('/api/v1/products?limit=1').expect(200)).body.meta.total;
    if (count < 40) throw new Error('Seed the e2e database first: npx prisma migrate deploy && npm run prisma:seed');

    const login = await api()
      .post('/api/v1/admin/auth/login')
      .send({ identifier: process.env.SEED_ADMIN_EMAIL ?? 'admin@shely.com', password: process.env.SEED_ADMIN_PASSWORD })
      .expect(200);
    adminToken = login.body.data.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    if (uploadDir) rmSync(uploadDir, { recursive: true, force: true });
  });

  // ------------------------------------------------------------------ catalog read APIs
  describe('catalog (existing endpoints, existing data)', () => {
    it('keeps the response envelope and every legacy card field, adding Beauty Studio fields', async () => {
      const res = await api().get('/api/v1/products?limit=50').expect(200);
      expect(res.body).toMatchObject({ success: true, statusCode: 200, message: 'OK', meta: { page: 1, limit: 50 } });
      expect(res.body.data.length).toBeGreaterThanOrEqual(40);
      for (const p of res.body.data as Json[]) {
        for (const k of [...LEGACY_CARD_KEYS, ...BEAUTY_CARD_KEYS]) expect(p).toHaveProperty(k);
        expect(p).not.toHaveProperty('purchasePrice');
      }
    });

    it.each([
      ['NAIL_POLISH', 10, 20, 7],
      ['LIPSTICK', 10, 26, 10],
    ])('returns %s shades with their variant data', async (type, productCount, shadeCount, tryOnCount) => {
      const list = (await products(`productType=${type}`)).filter((p) => p.sku.startsWith('SHL-'));
      expect(list).toHaveLength(productCount);
      const shades = list.flatMap((p) => p.variants.filter((v: Json) => v.type === 'COLOR'));
      expect(shades).toHaveLength(shadeCount);
      for (const v of shades) {
        expect(v.hexColor).toBe(v.value.toUpperCase());
        expect(v.shadeName).toBe(v.title);
        expect(v).toMatchObject({ shadeCode: null, image: null });
        expect(typeof v.price).toBe('string');
        expect(typeof v.availableQuantity).toBe('number');
      }
      expect(list.filter((p) => p.isVirtualTryOnEnabled)).toHaveLength(tryOnCount);
    });

    it('supports face powder skin-tone and makeup shades', async () => {
      const list = (await products('virtualTryOnType=FACE')).filter((p) => p.sku.startsWith('SHL-PWD-'));
      expect(list).toHaveLength(10);
      const shades = (types: string[]) => list.filter((p) => types.includes(p.productType)).flatMap((p) => p.variants);
      expect(shades(['FACE_POWDER', 'FOUNDATION'])).toHaveLength(12);
      expect(shades(['BLUSH'])).toHaveLength(3);
      expect(shades(['HIGHLIGHTER'])).toHaveLength(2);
      expect(list.filter((p) => p.isVirtualTryOnEnabled)).toHaveLength(6);
      expect(new Set(list.map((p) => p.productType))).toEqual(new Set(['FACE_POWDER', 'FOUNDATION', 'BLUSH', 'HIGHLIGHTER', 'BRONZER']));
    });

    it('supports skincare texture and application information without inventing data', async () => {
      const list = (await products('virtualTryOnType=SKINCARE')).filter((p) => p.sku.startsWith('SHL-SKN-'));
      expect(list).toHaveLength(10);
      for (const p of list) expect(p).toMatchObject({ texture: expect.any(String), isVirtualTryOnEnabled: false });
      const d = await detail('pink-clay-purifying-mask');
      expect(d).toMatchObject({ productType: 'SKINCARE_CLAY', texture: 'CLAY', ingredients: null, howToUse: null, applicationInstructions: null });
      expect(d.tryOn).toMatchObject({ type: 'SKINCARE', enabled: false, applicationImage: null, textureImage: null, applicationVideo: null });
    });

    it('returns try-on config with null assets (no fake URLs) before anything is uploaded', async () => {
      const d = await detail('gel-shine-nail-lacquer');
      expect(d.tryOn).toMatchObject({ type: 'NAIL', enabled: true, baseImage: null, maskImage: null, overlayImage: null, previewVideo: null });
      expect(d.gallery).toHaveLength(1);
      expect(d.media).toEqual([expect.objectContaining({ role: 'MAIN', mediaType: 'IMAGE', url: d.image })]);
    });

    it('filters try-on products on the existing list endpoint', async () => {
      const list = await products('tryOn=true');
      expect(list.length).toBeGreaterThanOrEqual(23);
      expect(list.every((p) => p.isVirtualTryOnEnabled)).toBe(true);
    });
  });

  // ------------------------------------------------------------------ admin management
  describe('admin management', () => {
    let lip: Json;
    const uploaded: string[] = [];

    beforeAll(async () => {
      lip = await detail('liquid-matte-lip-cream');
    });

    afterAll(async () => {
      for (const id of uploaded) await admin(api().delete(`/api/v1/admin/products/${lip.id}/images/${id}`));
    });

    it('rejects enabling try-on without a try-on type', async () => {
      await admin(api().put(`/api/v1/admin/products/${lip.id}`)).send({ isVirtualTryOnEnabled: true, virtualTryOnType: 'NONE' }).expect(400);
    });

    it('sets ingredients and usage instructions (bilingual)', async () => {
      await admin(api().put(`/api/v1/admin/products/${lip.id}`))
        .send({ ingredientsEn: 'E2E ingredients', ingredientsAr: 'مكونات', howToUseEn: 'E2E how to use', applicationInstructionsEn: 'E2E steps' })
        .expect(200);
      expect(await detail(lip.slug, 'ar')).toMatchObject({ ingredients: 'مكونات', howToUse: 'E2E how to use', applicationInstructions: 'E2E steps' });
      await admin(api().put(`/api/v1/admin/products/${lip.id}`))
        .send({ ingredientsEn: null, ingredientsAr: null, howToUseEn: null, applicationInstructionsEn: null })
        .expect(200);
    });

    it('uploads role-based media, variant images and videos; the legacy gallery is unchanged', async () => {
      const variant = lip.variants[0];
      const up = (name: string, body: Buffer, fields: Record<string, string>) => {
        const r = admin(api().post(`/api/v1/admin/products/${lip.id}/images`)).attach('files', body, name);
        for (const [k, v] of Object.entries(fields)) r.field(k, v);
        return r;
      };
      const ids = async (res: request.Response, role: string) => (res.body.data as Json[]).filter((m) => m.role === role).map((m) => m.id);

      uploaded.push(...(await ids(await up('mask.png', PNG, { role: 'TRY_ON_MASK' }).expect(201), 'TRY_ON_MASK')));
      uploaded.push(...(await ids(await up('base.png', PNG, { role: 'TRY_ON_BASE' }).expect(201), 'TRY_ON_BASE')));
      uploaded.push(...(await ids(await up('swatch.png', PNG, { role: 'VARIANT', variantId: variant.id }).expect(201), 'VARIANT')));
      uploaded.push(...(await ids(await up('apply.mp4', MP4, { role: 'APPLICATION' }).expect(201), 'APPLICATION')));
      await up('main.mp4', MP4, {}).expect(400); // videos are not gallery images
      await up('bad.png', PNG, { role: 'VARIANT' }).expect(400); // variantId required
      await up('bad.png', PNG, { role: 'NOT_A_ROLE' }).expect(400);

      const d = await detail(lip.slug);
      expect(d.images).toEqual(lip.images);
      expect(d.gallery).toEqual(lip.gallery);
      expect(d.image).toBe(lip.image);
      expect(d.media.map((m: Json) => m.role).sort()).toEqual(['APPLICATION', 'MAIN', 'TRY_ON_BASE', 'TRY_ON_MASK', 'VARIANT']);
      expect(d.tryOn.maskImage.url).toMatch(/\/uploads\/products\//);
      expect(d.tryOn.applicationVideo.mediaType).toBe('VIDEO');
      const shade = d.variants.find((v: Json) => v.id === variant.id);
      expect(shade.image).toMatch(/\/uploads\/products\//);
      expect(shade.media).toEqual([expect.objectContaining({ role: 'VARIANT', variantId: variant.id })]);
      // Stored file is really served (no placeholder URL).
      await api().get(new URL(d.tryOn.maskImage.url).pathname).expect(200);

      const adminDetail = (await admin(api().get(`/api/v1/admin/products/${lip.id}`)).expect(200)).body.data;
      expect(adminDetail.images).toHaveLength(1); // dashboard gallery unchanged
      expect(adminDetail.media).toHaveLength(5);
    });

    it('sets shade code and finish on a variant', async () => {
      const variant = lip.variants[1];
      await admin(api().put(`/api/v1/admin/products/${lip.id}/variants/${variant.id}`)).send({ shadeCode: 'E2E-01', finish: 'MATTE' }).expect(200);
      const v = (await detail(lip.slug)).variants.find((x: Json) => x.id === variant.id);
      expect(v).toMatchObject({ shadeCode: 'E2E-01', finish: 'MATTE', hexColor: variant.hexColor, price: variant.price });
      await admin(api().put(`/api/v1/admin/products/${lip.id}/variants/${variant.id}`)).send({ shadeCode: null, finish: null }).expect(200);
    });

    it('creates products without Beauty Studio metadata exactly as before', async () => {
      const categoryId = lip.category.id;
      const res = await admin(api().post('/api/v1/admin/products'))
        .send({ sku: `E2E-PLAIN-${Date.now()}`, nameEn: 'E2E Plain Product', nameAr: 'منتج', categoryId, purchasePrice: '5.00', sellingPrice: '10.00', status: 'ACTIVE', stockQuantity: 3 })
        .expect(201);
      const d = await detail(res.body.data.slug);
      expect(d).toMatchObject({ productType: null, virtualTryOnType: null, isVirtualTryOnEnabled: false, tryOn: null, media: [], images: [], image: null });
      await admin(api().delete(`/api/v1/admin/products/${res.body.data.id}`)).expect(200);
    });
  });

  // ------------------------------------------------------------------ face models
  describe('face models', () => {
    let modelId: string;

    it('admin uploads images and creates a model; mobile lists active models', async () => {
      const file = await admin(api().post('/api/v1/admin/uploads?folder=beauty-studio')).attach('file', PNG, 'face.png').expect(201);
      const baseImageUrl = file.body.data.url as string;
      await admin(api().post('/api/v1/admin/beauty-studio/models')).send({ nameEn: 'E2E', nameAr: 'تجربة', skinTone: 'MEDIUM', baseImageUrl: 'not a url' }).expect(400);
      const created = await admin(api().post('/api/v1/admin/beauty-studio/models'))
        .send({ nameEn: 'E2E Model', nameAr: 'عارضة', skinTone: 'MEDIUM', baseImageUrl, cheekMaskUrl: baseImageUrl })
        .expect(201);
      modelId = created.body.data.id;

      const list: Json[] = (await api().get('/api/v1/beauty-studio/models?skinTone=MEDIUM').set('Accept-Language', 'ar').expect(200)).body.data;
      expect(list.find((m) => m.id === modelId)).toEqual({
        id: modelId,
        name: 'عارضة',
        nameEn: 'E2E Model',
        nameAr: 'عارضة',
        skinTone: 'MEDIUM',
        baseImage: baseImageUrl,
        faceMask: null,
        cheekMask: baseImageUrl,
        highlightMask: null,
        contourMask: null,
        sortOrder: expect.any(Number),
      });
      expect((await api().get('/api/v1/beauty-studio/models?skinTone=DEEP').expect(200)).body.data.find((m: Json) => m.id === modelId)).toBeUndefined();
    });

    it('deactivated models are hidden from the mobile app', async () => {
      await admin(api().patch(`/api/v1/admin/beauty-studio/models/${modelId}/status`)).send({ isActive: false }).expect(200);
      const list: Json[] = (await api().get('/api/v1/beauty-studio/models').expect(200)).body.data;
      expect(list.find((m) => m.id === modelId)).toBeUndefined();
      await admin(api().delete(`/api/v1/admin/beauty-studio/models/${modelId}`)).expect(200);
    });
  });

  // ------------------------------------------------------------------ access control
  describe('access control', () => {
    let customerToken: string;
    let supportToken: string;

    beforeAll(async () => {
      const stamp = Date.now();
      const reg = await api()
        .post('/api/v1/auth/register')
        .send({ fullName: 'E2E Customer', email: `e2e-${stamp}@shely.test`, phone: `+9665${String(stamp).slice(-8)}`, password: 'E2eSecret123' })
        .expect(201);
      customerToken = reg.body.data.accessToken;

      const roles: Json[] = (await admin(api().get('/api/v1/admin/roles')).expect(200)).body.data;
      const support = roles.find((r) => r.name === 'CUSTOMER_SUPPORT')!;
      const email = `e2e-support-${stamp}@shely.test`;
      await admin(api().post('/api/v1/admin/users')).send({ email, fullName: 'E2E Support', password: 'E2eSecret123', roleIds: [support.id] }).expect(201);
      supportToken = (await api().post('/api/v1/admin/auth/login').send({ identifier: email, password: 'E2eSecret123' }).expect(200)).body.data.accessToken;
    });

    it('admin face model routes need an admin token with products permissions', async () => {
      await api().get('/api/v1/admin/beauty-studio/models').expect(401);
      await api().get('/api/v1/admin/beauty-studio/models').set('Authorization', `Bearer ${customerToken}`).expect(401);
      await api().get('/api/v1/admin/beauty-studio/models').set('Authorization', `Bearer ${supportToken}`).expect(200); // products:view
      await api()
        .post('/api/v1/admin/beauty-studio/models')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ nameEn: 'x', nameAr: 'x', skinTone: 'LIGHT', baseImageUrl: 'https://cdn.shely.test/x.png' })
        .expect(403);
    });

    it('customers and view-only staff cannot change Beauty Studio metadata or media', async () => {
      const lip = await detail('liquid-matte-lip-cream');
      await api().put(`/api/v1/admin/products/${lip.id}`).set('Authorization', `Bearer ${customerToken}`).send({ productType: 'OTHER' }).expect(401);
      await api().put(`/api/v1/admin/products/${lip.id}`).set('Authorization', `Bearer ${supportToken}`).send({ productType: 'OTHER' }).expect(403);
      await api().post(`/api/v1/admin/products/${lip.id}/images/urls`).set('Authorization', `Bearer ${supportToken}`).send({ urls: ['https://cdn.shely.test/x.png'], role: 'TRY_ON_MASK' }).expect(403);
      expect((await detail('liquid-matte-lip-cream')).productType).toBe('LIPSTICK');
    });

    it('cart, wishlist and checkout keep working; order snapshots use gallery images, never try-on assets', async () => {
      const auth = (r: request.Test) => r.set('Authorization', `Bearer ${customerToken}`).set('Accept-Language', 'en');
      const lip = await detail('satin-luxe-lipstick', 'en');
      const variant = lip.variants[0];

      // A product whose only media is a try-on mask: it has no product image, so the mask must
      // not surface as the card image or the order-item snapshot image.
      const plain = (
        await admin(api().post('/api/v1/admin/products'))
          .send({ sku: `E2E-MASK-${Date.now()}`, nameEn: 'E2E Mask Only', nameAr: 'قناع', categoryId: lip.category.id, purchasePrice: '5.00', sellingPrice: '10.00', status: 'ACTIVE', stockQuantity: 3 })
          .expect(201)
      ).body.data;
      await admin(api().post(`/api/v1/admin/products/${plain.id}/images`)).attach('files', PNG, 'mask.png').field('role', 'TRY_ON_MASK').expect(201);

      const cart = (await auth(api().post('/api/v1/cart/items')).send({ productId: lip.id, variantId: variant.id, quantity: 1 }).expect(201)).body.data;
      expect(cart.items[0]).toMatchObject({ issue: null, variant: { id: variant.id, title: variant.title, value: variant.value } });
      expect(cart.items[0].product).toMatchObject({ image: lip.image, isVirtualTryOnEnabled: true });
      expect(cart.items[0].product.variants[0]).toMatchObject({ hexColor: variant.hexColor, shadeName: variant.shadeName });
      const cart2 = (await auth(api().post('/api/v1/cart/items')).send({ productId: plain.id, quantity: 1 }).expect(201)).body.data;
      expect(cart2.items.find((i: Json) => i.product.id === plain.id).product).toMatchObject({ image: null, images: [] });

      const wish = (await auth(api().post('/api/v1/wishlist')).send({ productId: lip.id }).expect(200)).body.data;
      expect(wish[0].product).toMatchObject({ id: lip.id, image: lip.image });

      const address = (
        await auth(api().post('/api/v1/customers/addresses'))
          .send({ recipientName: 'E2E Customer', phone: '+966500000000', city: 'Riyadh', street: 'King Fahd Road' })
          .expect(201)
      ).body.data;
      const order = (await auth(api().post('/api/v1/orders')).send({ addressId: address.id }).expect(201)).body.data;
      expect(order.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ productId: lip.id, variantId: variant.id, imageUrl: lip.image }),
          expect.objectContaining({ productId: plain.id, variantId: null, imageUrl: null }),
        ]),
      );
      expect((await auth(api().get('/api/v1/cart')).expect(200)).body.data.items).toEqual([]); // cart cleared as before
    });
  });
});
