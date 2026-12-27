/**
 * Dual currency (YER base + SAR input) end-to-end tests: the real Nest app against a real PostgreSQL
 * database. Same safety rule as the other e2e suites: DATABASE_URL must point at a LOCAL disposable
 * database (migrated; seeded or a migrated legacy copy).
 *
 *   export DATABASE_URL=postgresql://<user>@127.0.0.1:<port>/<disposable_db> DATABASE_URL_UNPOOLED=$DATABASE_URL NEON_BRANCH=local
 *   npm run test:e2e -- test/currency.e2e-spec.ts
 *
 * The suite rewrites exchange-rate history and the STORE shipping/tax settings while it runs (both are
 * restored at the end) and leaves test products, a customer, staff users, a coupon and one cancelled order.
 */
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Prisma, type ExchangeRate } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { PrismaService as PrismaServiceType } from '../src/database/prisma.service';

const LOCAL_DB = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('Dual currency (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaServiceType;
  let adminToken: string;
  const stamp = Date.now();
  const api = () => request(app.getHttpServer());
  const as = (token: string) => (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  const admin = (r: request.Test) => as(adminToken)(r);
  const setRate = (rate: string | number, note = 'e2e') => admin(api().put('/api/v1/admin/currency/rate')).send({ rate, note });
  const adminProduct = async (id: string): Promise<Json> => (await admin(api().get(`/api/v1/admin/products/${id}`)).expect(200)).body.data;
  const publicProduct = async (slug: string): Promise<Json> => (await api().get(`/api/v1/products/${slug}`).expect(200)).body.data;

  let categoryId: string;
  let originalRates: ExchangeRate[] = [];
  let originalStore: Json;

  beforeAll(async () => {
    if (!LOCAL_DB.test(process.env.DATABASE_URL ?? '')) {
      throw new Error('E2E tests only run against a local disposable database: export DATABASE_URL=postgresql://…@127.0.0.1:<port>/<db>');
    }
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/main');
    const { PrismaService } = await import('../src/database/prisma.service');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    await configureApp(app as NestExpressApplication);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);

    const login = await api()
      .post('/api/v1/admin/auth/login')
      .send({ identifier: process.env.SEED_ADMIN_EMAIL ?? 'admin@shely.com', password: process.env.SEED_ADMIN_PASSWORD })
      .expect(200);
    adminToken = login.body.data.accessToken;
    categoryId = (await prisma.category.findFirstOrThrow({ where: { deletedAt: null, isActive: true, parentId: null }, orderBy: { sortOrder: 'asc' } })).id;
    originalRates = await prisma.exchangeRate.findMany({ orderBy: { createdAt: 'asc' } });
    originalStore = (await admin(api().get('/api/v1/admin/settings/STORE')).expect(200)).body.data.value;
  });

  afterAll(async () => {
    if (app) {
      // Restore the STORE settings and put back the rate history this suite replaced.
      await admin(api().put('/api/v1/admin/settings/STORE')).send({ value: originalStore });
      const last = originalRates[originalRates.length - 1];
      if (last) {
        await setRate(last.rate.toString(), 'e2e: restore previous rate');
        await prisma.exchangeRate.createMany({ data: originalRates, skipDuplicates: true });
      }
      await app.close();
    }
  });

  const createProduct = (body: Json) =>
    admin(api().post('/api/v1/admin/products')).send({
      categoryId,
      nameAr: 'منتج تجريبي',
      status: 'ACTIVE',
      purchasePrice: '1.00',
      ...body,
    });

  // ------------------------------------------------------------------ missing exchange rate
  describe('before any exchange rate exists', () => {
    let legacySar: { id: string; slug: string; sellingPrice: { toString(): string }; discountPrice: { toString(): string } | null } | null;

    beforeAll(async () => {
      // Arrange the state right after the migration on a legacy SAR database: no rate, SAR prices unconverted.
      await prisma.exchangeRate.deleteMany({});
      await prisma.product.updateMany({ where: { currency: 'SAR' }, data: { sellingPriceYER: null, discountPriceYER: null, purchasePriceYER: null } });
      await prisma.productVariant.updateMany({ where: { product: { currency: 'SAR' } }, data: { additionalPriceYER: null } });
      legacySar = await prisma.product.findFirst({
        where: { currency: 'SAR', status: 'ACTIVE', deletedAt: null, category: { isActive: true } },
        select: { id: true, slug: true, sellingPrice: true, discountPrice: true },
        orderBy: { sku: 'asc' },
      });
    });

    it('reports no current rate', async () => {
      const res = (await admin(api().get('/api/v1/admin/currency')).expect(200)).body.data;
      expect(res).toEqual({
        baseCurrency: 'YER',
        currencies: ['YER', 'SAR'],
        rates: [{ currency: 'SAR', rate: null, updatedAt: null, updatedBy: null }],
      });
    });

    it('hides unpriced SAR products from customers instead of showing an unconverted SAR price', async () => {
      const total = (await api().get('/api/v1/products?limit=1').expect(200)).body.meta.total;
      const priced = await prisma.product.count({ where: { deletedAt: null, status: 'ACTIVE', category: { isActive: true, deletedAt: null }, sellingPriceYER: { not: null } } });
      expect(total).toBe(priced);
      if (legacySar) {
        await api().get(`/api/v1/products/${legacySar.slug}`).expect(404);
        expect((await adminProduct(legacySar.id)).priced).toBe(false); // admins still see and edit it
      }
    });

    it('refuses SAR prices until a rate is set, but YER products work', async () => {
      const res = await createProduct({ sku: `CUR-NORATE-${stamp}`, nameEn: 'No rate SAR', currency: 'SAR', sellingPrice: '10.00' }).expect(400);
      expect(res.body.message).toMatch(/exchange rate/i);
      const yer = (await createProduct({ sku: `CUR-NORATE-Y-${stamp}`, nameEn: 'No rate YER', currency: 'YER', sellingPrice: '1000.00', stockQuantity: 1 }).expect(201)).body.data;
      expect(yer).toMatchObject({ currency: 'YER', sellingPrice: '1000.00', sellingPriceYER: '1000.00', effectivePrice: '1000.00', priced: true });
    });

    it('setting the first rate converts every SAR product and makes it visible again', async () => {
      const res = (await setRate('140', 'e2e: first rate').expect(200)).body.data;
      expect(res).toMatchObject({ currency: 'SAR', baseCurrency: 'YER', rate: '140', previousRate: null });
      expect(res.productsRecalculated).toBe(await prisma.product.count({ where: { currency: 'SAR' } }));
      if (legacySar) {
        const card = await publicProduct(legacySar.slug);
        const yer = (v: { toString(): string }) => new Prisma.Decimal(v.toString()).times(140).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
        expect(card).toMatchObject({ currency: 'YER', price: yer(legacySar.sellingPrice) });
        if (legacySar.discountPrice) expect(card.discountPrice).toBe(yer(legacySar.discountPrice));
      }
    });
  });

  // ------------------------------------------------------------------ admin endpoints & permissions
  describe('exchange-rate administration', () => {
    let customerToken: string;
    let productManagerToken: string;
    let adminRoleToken: string;

    beforeAll(async () => {
      const reg = await api()
        .post('/api/v1/auth/register')
        .send({ fullName: 'Currency Customer', email: `cur-${stamp}@shely.test`, phone: `+9665${String(stamp).slice(-8)}`, password: 'E2eSecret123' })
        .expect(201);
      customerToken = reg.body.data.accessToken;
      const roles: Json[] = (await admin(api().get('/api/v1/admin/roles')).expect(200)).body.data;
      const staff = async (roleName: string) => {
        const email = `cur-${roleName.toLowerCase()}-${stamp}@shely.test`;
        const role = roles.find((r) => r.name === roleName)!;
        await admin(api().post('/api/v1/admin/users')).send({ email, fullName: `E2E ${roleName}`, password: 'E2eSecret123', roleIds: [role.id] }).expect(201);
        return (await api().post('/api/v1/admin/auth/login').send({ identifier: email, password: 'E2eSecret123' }).expect(200)).body.data.accessToken as string;
      };
      productManagerToken = await staff('PRODUCT_MANAGER');
      adminRoleToken = await staff('ADMIN');
    });

    it('requires an admin token: anonymous and customer tokens are rejected', async () => {
      await api().get('/api/v1/admin/currency').expect(401);
      await api().put('/api/v1/admin/currency/rate').send({ rate: '1' }).expect(401);
      await as(customerToken)(api().get('/api/v1/admin/currency')).expect(401);
      await as(customerToken)(api().put('/api/v1/admin/currency/rate')).send({ rate: '1' }).expect(401);
    });

    it('lets product editors read the rate (for previews) but not change it or read its history', async () => {
      const res = (await as(productManagerToken)(api().get('/api/v1/admin/currency')).expect(200)).body.data;
      expect(res.rates[0].rate).toBe('140');
      await as(productManagerToken)(api().get('/api/v1/admin/currency/rates')).expect(403);
      const denied = await as(productManagerToken)(api().put('/api/v1/admin/currency/rate')).send({ rate: '1' }).expect(403);
      expect(denied.body.message).toMatch(/currency:update/);
      expect((await admin(api().get('/api/v1/admin/currency')).expect(200)).body.data.rates[0].rate).toBe('140');
    });

    it('lets the ADMIN role (currency:update) change the rate', async () => {
      const res = (await as(adminRoleToken)(api().put('/api/v1/admin/currency/rate')).send({ rate: '141', note: 'by ADMIN role' }).expect(200)).body.data;
      expect(res).toMatchObject({ rate: '141', previousRate: '140', note: 'by ADMIN role', changedBy: { fullName: 'E2E ADMIN' } });
      await setRate('140').expect(200);
    });

    it.each([
      [{ rate: '0' }],
      [{ rate: '-140' }],
      [{ rate: 'abc' }],
      [{ rate: '' }],
      [{ rate: '140.12345' }],
      [{ rate: '1e3' }],
      [{ rate: '2000000' }],
      [{}],
      [{ rate: '140', currency: 'YER' }],
      [{ rate: '140', currency: 'USD' }],
      [{ rate: '140', extra: 'x' }],
    ])('rejects invalid input %j without recording a rate', async (body) => {
      const before = await prisma.exchangeRate.count();
      await admin(api().put('/api/v1/admin/currency/rate')).send(body).expect(400);
      expect(await prisma.exchangeRate.count()).toBe(before);
    });

    it('records who changed the rate and when (newest first)', async () => {
      const history: Json[] = (await admin(api().get('/api/v1/admin/currency/rates?limit=3')).expect(200)).body.data;
      expect(history[0]).toMatchObject({ currency: 'SAR', rate: '140', previousRate: '141', changedBy: { fullName: expect.any(String) } });
      expect(history[1]).toMatchObject({ rate: '141', previousRate: '140', changedBy: { fullName: 'E2E ADMIN' } });
      expect(new Date(history[0].createdAt).getTime()).toBeGreaterThanOrEqual(new Date(history[1].createdAt).getTime());
      const audit = await prisma.auditLog.findFirst({ where: { entityType: 'ExchangeRate' }, orderBy: { createdAt: 'desc' } });
      expect(audit).not.toBeNull();
    });
  });

  // ------------------------------------------------------------------ products
  describe('products in YER and SAR', () => {
    let yer: Json; // 10000 YER
    let sar: Json; // 20.00 SAR, on sale 18.00, variants +0 / +2.00 SAR
    let round: Json; // 29.90 SAR (rounding case)
    // Customer-facing price fields of a card, and a guard that no SAR amount / original price / rate leaks out.
    const prices = (card: Json) => ({ price: card.price, discountPrice: card.discountPrice, finalPrice: card.finalPrice, currency: card.currency });
    const SAR_CARD = { price: '2800.00', discountPrice: '2520.00', finalPrice: '2520.00', currency: 'YER' };
    const noSar = (body: unknown) => expect(JSON.stringify(body)).not.toMatch(/"currency":"SAR"|"(sellingPrice|discountPriceYER|purchasePrice|originalUnitPrice|exchangeRate)"/);

    beforeAll(async () => {
      yer = (
        await createProduct({ sku: `CUR-Y-${stamp}`, nameEn: `CurrencyE2E ${stamp} Yer`, currency: 'YER', sellingPrice: '10000.00', purchasePrice: '6000.00', stockQuantity: 50, isFeatured: true }).expect(201)
      ).body.data;
      sar = (
        await createProduct({
          sku: `CUR-S-${stamp}`,
          nameEn: `CurrencyE2E ${stamp} Sar`,
          currency: 'SAR',
          sellingPrice: '20.00',
          discountPrice: '18.00',
          purchasePrice: '12.00',
          isFeatured: true,
          variants: [
            { sku: `CUR-S-${stamp}-A`, titleEn: 'Small', titleAr: 'صغير', type: 'SIZE', value: 'S', additionalPrice: '0', stockQuantity: 20 },
            { sku: `CUR-S-${stamp}-B`, titleEn: 'Large', titleAr: 'كبير', type: 'SIZE', value: 'L', additionalPrice: '2.00', stockQuantity: 20 },
          ],
        }).expect(201)
      ).body.data;
      round = (await createProduct({ sku: `CUR-R-${stamp}`, nameEn: `CurrencyE2E ${stamp} Round`, currency: 'SAR', sellingPrice: '29.90', stockQuantity: 10 }).expect(201)).body.data;
    });

    it('creates a YER product: the YER price is the entered price', () => {
      expect(yer).toMatchObject({ currency: 'YER', sellingPrice: '10000.00', sellingPriceYER: '10000.00', purchasePriceYER: '6000.00', effectivePrice: '10000.00', exchangeRate: null });
    });

    it('creates a SAR product: keeps the SAR prices and stores their YER value', () => {
      expect(sar).toMatchObject({
        currency: 'SAR',
        sellingPrice: '20.00',
        discountPrice: '18.00',
        purchasePrice: '12.00',
        sellingPriceYER: '2800.00',
        discountPriceYER: '2520.00',
        purchasePriceYER: '1680.00',
        originalEffectivePrice: '18.00',
        effectivePrice: '2520.00',
        profitAmount: '840.00',
        profitMargin: '33.33',
        exchangeRate: '140',
      });
      const large = sar.variants.find((v: Json) => v.value === 'L');
      expect(large).toMatchObject({ additionalPrice: '2.00', additionalPriceYER: '280.00', originalPrice: '20.00', price: '2800.00' });
      expect(round).toMatchObject({ sellingPrice: '29.90', sellingPriceYER: '4186.00' });
    });

    it('rejects invalid prices, unsupported currencies and client-supplied YER prices', async () => {
      const base = { sku: `CUR-BAD-${stamp}`, nameEn: 'Bad' };
      await createProduct({ ...base, sellingPrice: '0' }).expect(400);
      await createProduct({ ...base, sellingPrice: '-1' }).expect(400);
      await createProduct({ ...base, sellingPrice: 'abc' }).expect(400);
      await createProduct({ ...base, sellingPrice: '10', currency: 'USD' }).expect(400);
      await createProduct({ ...base, sellingPrice: '10', discountPrice: '10' }).expect(400);
      await createProduct({ ...base, sellingPrice: '10', sellingPriceYER: '1' }).expect(400); // converted prices are computed server-side only
      await admin(api().post(`/api/v1/admin/products/${sar.id}/variants`)).send({ sku: `CUR-BAD-V-${stamp}`, titleEn: 'x', titleAr: 'x', type: 'SIZE', value: 'x', additionalPrice: '-1' }).expect(400);
      await admin(api().put(`/api/v1/admin/products/${sar.id}/variants/${sar.variants[0].id}`)).send({ additionalPriceYER: '1' }).expect(400);
      expect(await prisma.product.count({ where: { sku: base.sku.toUpperCase() } })).toBe(0);
    });

    it('edits price and currency; variants follow the product currency; history records currencies', async () => {
      const p = (await createProduct({ sku: `CUR-E-${stamp}`, nameEn: `CurrencyE2E ${stamp} Edit`, currency: 'YER', sellingPrice: '5000.00' }).expect(201)).body.data;
      let d = (await admin(api().put(`/api/v1/admin/products/${p.id}`)).send({ sellingPrice: '6000.00' }).expect(200)).body.data;
      expect(d).toMatchObject({ currency: 'YER', sellingPrice: '6000.00', sellingPriceYER: '6000.00' });

      const v = (await admin(api().post(`/api/v1/admin/products/${p.id}/variants`)).send({ sku: `CUR-E-${stamp}-V`, titleEn: 'V', titleAr: 'V', type: 'SIZE', value: 'V', additionalPrice: '500.00' }).expect(201)).body.data;
      expect(v).toMatchObject({ additionalPrice: '500.00', additionalPriceYER: '500.00' });

      // YER → SAR: every amount (incl. the variant surcharge) is now read as SAR.
      d = (await admin(api().put(`/api/v1/admin/products/${p.id}`)).send({ currency: 'SAR', sellingPrice: '50.00', purchasePrice: '30.00', priceChangeReason: 'Imported line' }).expect(200)).body.data;
      expect(d).toMatchObject({ currency: 'SAR', sellingPrice: '50.00', sellingPriceYER: '7000.00', purchasePriceYER: '4200.00', exchangeRate: '140' });
      expect(d.variants[0]).toMatchObject({ additionalPrice: '500.00', additionalPriceYER: '70000.00' });

      const vu = (await admin(api().put(`/api/v1/admin/products/${p.id}/variants/${v.id}`)).send({ additionalPrice: '4.00' }).expect(200)).body.data;
      expect(vu).toMatchObject({ additionalPrice: '4.00', additionalPriceYER: '560.00' });
      const vt = (await admin(api().put(`/api/v1/admin/products/${p.id}/variants/${v.id}`)).send({ titleEn: 'V2' }).expect(200)).body.data;
      expect(vt.additionalPriceYER).toBe('560.00'); // non-price edits leave the YER value alone

      // Non-price edit: YER columns untouched.
      d = (await admin(api().put(`/api/v1/admin/products/${p.id}`)).send({ nameEn: `CurrencyE2E ${stamp} Edit 2` }).expect(200)).body.data;
      expect(d.sellingPriceYER).toBe('7000.00');

      const history: Json[] = (await admin(api().get(`/api/v1/admin/products/${p.id}/price-history`)).expect(200)).body.data;
      const selling = history.filter((h) => h.field === 'SELLING_PRICE');
      expect(selling[0]).toMatchObject({ oldValue: '6000.00', oldCurrency: 'YER', newValue: '50.00', newCurrency: 'SAR', reason: 'Imported line' });
      expect(selling[1]).toMatchObject({ oldValue: '5000.00', oldCurrency: 'YER', newValue: '6000.00', newCurrency: 'YER' });
      expect(history.find((h) => h.field === 'PURCHASE_PRICE' && h.newCurrency === 'SAR')).toMatchObject({ newValue: '30.00' });
    });

    it('admin list shows original currency/price next to the YER price, filters by currency and YER price', async () => {
      const rows: Json[] = (await admin(api().get(`/api/v1/admin/products?search=${encodeURIComponent(`CurrencyE2E ${stamp}`)}&currency=SAR&limit=50`)).expect(200)).body.data;
      const row = rows.find((r) => r.id === sar.id)!;
      expect(row).toMatchObject({ currency: 'SAR', sellingPrice: '20.00', sellingPriceYER: '2800.00', effectivePrice: '2520.00', originalEffectivePrice: '18.00', priced: true });
      expect(rows.every((r) => r.currency === 'SAR')).toBe(true);
      const cheap: Json[] = (await admin(api().get(`/api/v1/admin/products?search=${encodeURIComponent(`CurrencyE2E ${stamp}`)}&maxPrice=3000&limit=50`)).expect(200)).body.data;
      expect(cheap.map((r) => r.id)).toContain(sar.id); // 2800 YER, although 20 < 3000 either way
      expect(cheap.map((r) => r.id)).not.toContain(yer.id); // 10000 YER
    });

    // -------------------------------------------------------------- customer API
    describe('customer API (Flutter)', () => {

      it('returns the converted YER price for a SAR product, the entered price for a YER product', async () => {
        const d = await publicProduct(sar.slug);
        expect(prices(d)).toEqual(SAR_CARD);
        expect(d.variants.map((v: Json) => [v.value, v.price, v.finalPrice])).toEqual([
          ['S', '2800.00', '2520.00'],
          ['L', '3080.00', '2800.00'],
        ]);
        expect(prices(await publicProduct(yer.slug))).toEqual({ price: '10000.00', discountPrice: null, finalPrice: '10000.00', currency: 'YER' });
        expect((await publicProduct(round.slug)).price).toBe('4186.00');
        noSar(d);
      });

      it('listing, search, category, price filter, sort and featured agree on the same YER price', async () => {
        const q = encodeURIComponent(`CurrencyE2E ${stamp}`);
        const fromList = (await api().get(`/api/v1/products?q=${q}&limit=50`).expect(200)).body.data.find((p: Json) => p.id === sar.id);
        const fromSearch = (await api().get(`/api/v1/products/search?q=${q}&limit=50`).expect(200)).body.data.find((p: Json) => p.id === sar.id);
        const fromCategory = (await api().get(`/api/v1/products?categoryId=${categoryId}&q=${q}&limit=50`).expect(200)).body.data.find((p: Json) => p.id === sar.id);
        const featured: Json[] = (await api().get('/api/v1/products/featured?limit=50').expect(200)).body.data;
        for (const card of [fromList, fromSearch, fromCategory, featured.find((p) => p.id === sar.id)]) expect(prices(card)).toEqual(SAR_CARD);
        // Price filters and sorting use YER: 2520 is inside [2000, 3000]; the SAR amount 18 is not.
        const filtered: Json[] = (await api().get(`/api/v1/products?q=${q}&minPrice=2000&maxPrice=3000&limit=50`).expect(200)).body.data;
        expect(filtered.map((p) => p.id)).toEqual([sar.id]);
        const sorted: Json[] = (await api().get(`/api/v1/products?q=${q}&sort=price_asc&limit=50`).expect(200)).body.data;
        expect(sorted.map((p) => p.id).filter((id) => [sar.id, round.id, yer.id].includes(id))).toEqual([sar.id, round.id, yer.id]);
        noSar([fromList, fromSearch, fromCategory, featured]);
      });

      it('public store settings report YER; no endpoint accepts or exposes the exchange rate', async () => {
        const settings = (await api().get('/api/v1/app/settings').expect(200)).body.data;
        expect(settings.STORE.currency).toBe('YER');
        expect(JSON.stringify(settings)).not.toMatch(/yerAmountsConfirmed|exchangeRate/);
      });
    });

    // -------------------------------------------------------------- cart, checkout, rate changes
    describe('cart, checkout and exchange-rate changes', () => {
      let customer: string;
      const me = (r: request.Test) => as(customer)(r).set('Accept-Language', 'en');
      let addressId: string;
      let orderId: string;
      let adminOrderBefore: Json;
      let ordersBefore: unknown[];
      const orderSnapshot = () =>
        prisma.order.findMany({
          orderBy: { id: 'asc' },
          select: { id: true, currency: true, subtotal: true, discountAmount: true, shippingFee: true, taxAmount: true, totalAmount: true, paidAmount: true, exchangeRate: true, items: { orderBy: { id: 'asc' } }, payments: { orderBy: { id: 'asc' } } },
        });

      beforeAll(async () => {
        // Known YER store rules for exact totals (restored in afterAll). Shipping 1500 YER, no free shipping, 5% tax.
        await admin(api().put('/api/v1/admin/settings/STORE'))
          .send({ value: { ...originalStore, defaultShippingFee: '1500.00', freeShippingThreshold: null, taxRatePercent: 5 } })
          .expect(200);
        await admin(api().post('/api/v1/admin/coupons'))
          .send({ code: `CUR${String(stamp).slice(-8)}`, discountType: 'FIXED', discountValue: '1000.00', minOrderAmount: '5000.00', startDate: new Date(Date.now() - 86_400_000).toISOString(), endDate: new Date(Date.now() + 86_400_000).toISOString() })
          .expect(201);
        const reg = await api()
          .post('/api/v1/auth/register')
          .send({ fullName: 'Checkout Customer', email: `cur-buyer-${stamp}@shely.test`, phone: `+9665${String(stamp + 1).slice(-8)}`, password: 'E2eSecret123' })
          .expect(201);
        customer = reg.body.data.accessToken;
        addressId = (await me(api().post('/api/v1/customers/addresses')).send({ recipientName: 'Buyer', phone: '+967700000000', city: 'Sanaa', street: 'Hadda St' }).expect(201)).body.data.id;
      });

      it('cart prices and totals are YER', async () => {
        const large = sar.variants.find((v: Json) => v.value === 'L');
        await me(api().post('/api/v1/cart/items')).send({ productId: yer.id, quantity: 1 }).expect(201);
        const cart = (await me(api().post('/api/v1/cart/items')).send({ productId: sar.id, variantId: large.id, quantity: 2 }).expect(201)).body.data;
        const line = cart.items.find((i: Json) => i.product.id === sar.id);
        expect(line).toMatchObject({ unitPrice: '2800.00', lineTotal: '5600.00', issue: null });
        expect(line.product).toMatchObject({ currency: 'YER', finalPrice: '2520.00' });
        // 10000 + 2×2800 = 15600; shipping 1500; tax 5% of 17100 = 855; total 17955.
        expect(cart.summary).toMatchObject({ subtotal: '15600.00', shippingFee: '1500.00', taxAmount: '855.00', taxRatePercent: 5, total: '17955.00', currency: 'YER' });
        noSar(cart);

        const wish = (await me(api().post('/api/v1/wishlist')).send({ productId: sar.id }).expect(200)).body.data;
        expect(prices(wish.find((w: Json) => w.product.id === sar.id).product)).toEqual(SAR_CARD);
        const coupon = (await me(api().post('/api/v1/coupons/validate')).send({ code: `CUR${String(stamp).slice(-8)}` }).expect(200)).body.data;
        expect(coupon).toMatchObject({ subtotal: '15600.00', discountAmount: '1000.00' });
      });

      it('checkout rejects client-supplied price, currency and exchange-rate fields', async () => {
        const large = sar.variants.find((v: Json) => v.value === 'L');
        await me(api().post('/api/v1/orders')).send({ addressId, currency: 'SAR' }).expect(400);
        await me(api().post('/api/v1/orders')).send({ addressId, exchangeRate: '1' }).expect(400);
        await me(api().post('/api/v1/orders')).send({ addressId, items: [{ productId: sar.id, variantId: large.id, quantity: 1, unitPrice: '1.00' }] }).expect(400);
        await me(api().post('/api/v1/orders')).send({ addressId, subtotal: '1.00' }).expect(400);
      });

      it('checkout totals are YER and the order stores a YER snapshot plus the original price for audit', async () => {
        const order = (await me(api().post('/api/v1/orders')).send({ addressId, couponCode: `CUR${String(stamp).slice(-8)}` }).expect(201)).body.data;
        orderId = order.id;
        // 15600 − 1000 = 14600; + shipping 1500 = 16100; tax 5% = 805; total 16905.
        expect(order).toMatchObject({ currency: 'YER', subtotal: '15600.00', discountAmount: '1000.00', shippingFee: '1500.00', taxAmount: '805.00', totalAmount: '16905.00' });
        expect(order.items.map((i: Json) => [i.sku, i.unitPrice, i.quantity, i.totalPrice]).sort()).toEqual(
          [
            [`CUR-S-${stamp}-B`, '2800.00', 2, '5600.00'],
            [`CUR-Y-${stamp}`, '10000.00', 1, '10000.00'],
          ].sort(),
        );
        for (const i of order.items) {
          expect(i).not.toHaveProperty('costPrice');
          expect(i).not.toHaveProperty('originalUnitPrice');
        }
        noSar(order);

        adminOrderBefore = (await admin(api().get(`/api/v1/admin/orders/${orderId}`)).expect(200)).body.data;
        expect(adminOrderBefore).toMatchObject({ currency: 'YER', exchangeRate: '140', totalAmount: '16905.00' });
        const sarItem = adminOrderBefore.items.find((i: Json) => i.productId === sar.id);
        expect(sarItem).toMatchObject({ unitPrice: '2800.00', costPrice: '1680.00', originalUnitPrice: '20.00', originalCurrency: 'SAR' });
        expect(adminOrderBefore.items.find((i: Json) => i.productId === yer.id)).toMatchObject({ unitPrice: '10000.00', originalUnitPrice: '10000.00', originalCurrency: 'YER' });
        ordersBefore = await orderSnapshot();
      });

      it('a rate change recalculates SAR products only, immediately visible to customers (cache invalidated)', async () => {
        // Warm the featured cache with the old price first.
        expect(prices((await api().get('/api/v1/products/featured?limit=50').expect(200)).body.data.find((p: Json) => p.id === sar.id))).toEqual(SAR_CARD);
        const res = (await setRate('150.15', 'e2e: market update').expect(200)).body.data;
        expect(res).toMatchObject({ rate: '150.15', previousRate: '140' });

        // 20 × 150.15 = 3003.00; 18 × 150.15 = 2702.70; 12 × 150.15 = 1801.80; +2 × 150.15 = 300.30
        const s = await adminProduct(sar.id);
        expect(s).toMatchObject({ sellingPrice: '20.00', sellingPriceYER: '3003.00', discountPriceYER: '2702.70', purchasePriceYER: '1801.80', exchangeRate: '150.15' });
        expect(s.variants.find((v: Json) => v.value === 'L')).toMatchObject({ additionalPrice: '2.00', additionalPriceYER: '300.30', price: '3003.00' });
        // 29.90 × 150.15 = 4489.485 → 4489.49 (exact decimal half-up; floating point would give 4489.48)
        expect((await adminProduct(round.id)).sellingPriceYER).toBe('4489.49');
        // YER products are never touched.
        expect(await adminProduct(yer.id)).toMatchObject({ sellingPrice: '10000.00', sellingPriceYER: '10000.00', purchasePriceYER: '6000.00' });

        const card = (await api().get('/api/v1/products/featured?limit=50').expect(200)).body.data.find((p: Json) => p.id === sar.id);
        expect(prices(card)).toEqual({ price: '3003.00', discountPrice: '2702.70', finalPrice: '2702.70', currency: 'YER' });
        expect(prices(await publicProduct(sar.slug))).toEqual(prices(card));
        const cart = (await me(api().get('/api/v1/cart')).expect(200)).body.data;
        expect(cart.items).toEqual([]); // cleared by checkout
        const fresh = (await me(api().post('/api/v1/cart/items')).send({ productId: round.id, quantity: 1 }).expect(201)).body.data;
        expect(fresh.items[0]).toMatchObject({ unitPrice: '4489.49' });
        await me(api().delete('/api/v1/cart')).expect(200);
      });

      it('historical orders (including any pre-existing SAR orders) are not changed by rate changes', async () => {
        expect(await orderSnapshot()).toEqual(ordersBefore);
        const after = (await admin(api().get(`/api/v1/admin/orders/${orderId}`)).expect(200)).body.data;
        const pick = (o: Json) => ({ ...o, updatedAt: undefined, allowedTransitions: undefined });
        expect(pick(after)).toEqual(pick(adminOrderBefore));
        const mine = (await me(api().get(`/api/v1/orders/${orderId}`)).expect(200)).body.data;
        expect(mine).toMatchObject({ currency: 'YER', totalAmount: '16905.00' });
        expect(mine).not.toHaveProperty('exchangeRate');
      });

      it('never converts twice: re-saving the same rate or editing a SAR product keeps the same YER values', async () => {
        const res = (await setRate('150.15', 'e2e: same rate again').expect(200)).body.data;
        expect(res).toMatchObject({ rate: '150.15', previousRate: '150.15' });
        expect(await adminProduct(sar.id)).toMatchObject({ sellingPriceYER: '3003.00', discountPriceYER: '2702.70' });
        const edited = (await admin(api().put(`/api/v1/admin/products/${sar.id}`)).send({ sellingPrice: '20.00', discountPrice: '18.00' }).expect(200)).body.data;
        expect(edited).toMatchObject({ sellingPriceYER: '3003.00', discountPriceYER: '2702.70' }); // from 20 SAR, not from 3003 YER
        expect((await publicProduct(sar.slug)).finalPrice).toBe('2702.70');
        expect(await adminProduct(yer.id)).toMatchObject({ sellingPriceYER: '10000.00' });
      });

      afterAll(async () => {
        if (orderId) await me(api().post(`/api/v1/orders/${orderId}/cancel`)).send({ reason: 'e2e cleanup' });
      });
    });
  });
});
