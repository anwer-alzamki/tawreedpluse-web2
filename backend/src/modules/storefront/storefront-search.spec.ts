import { StorefrontToolsService, type WebsiteToolContext } from './storefront-tools.service';
import type { PrismaService } from '../../database/prisma.service';
import type { ProductsPublicService } from '../products/products-public.service';

describe('StorefrontToolsService.searchProducts (availability & price gating)', () => {
  const makeRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'prod-pen-1',
    sku: 'OFF-002',
    barcode: null,
    slug: 'blue-ballpoint-pens',
    nameEn: 'Blue Ballpoint Pens',
    nameAr: 'أقلام حبر جاف أزرق',
    shortDescEn: 'Smooth blue pens',
    shortDescAr: 'أقلام حبر أزرق',
    descriptionEn: null,
    descriptionAr: null,
    sellingPriceYER: 2000,
    discountPriceYER: null,
    stockQuantity: 80,
    reservedQuantity: 0,
    soldCount: 5,
    isFeatured: false,
    isNewArrival: false,
    brand: null,
    category: { id: 'cat-1', nameEn: 'Office Supplies', nameAr: 'أدوات مكتبية', slug: 'office-supplies' },
    subcategory: null,
    images: [{ url: 'https://cdn.example.com/pen.jpg' }],
    variants: [],
    ...overrides,
  });

  const makeCtx = (pricesUnlocked: boolean): WebsiteToolContext => ({
    conversationId: 'conv-1',
    customerId: null,
    lang: 'ar',
    pricesUnlocked,
    allowOrderConfirmation: false,
    discoveredProducts: new Map(),
    draftCheckout: {},
  });

  const makeProductsPublic = () =>
    ({
      toCard: jest.fn((row: ReturnType<typeof makeRow>, _lang: string, includePrices: boolean) => {
        const avail = Math.max(0, (row.stockQuantity as number) - (row.reservedQuantity as number));
        return {
          id: row.id,
          sku: row.sku,
          slug: row.slug,
          name: row.nameAr || row.nameEn,
          shortDescription: row.shortDescAr ?? '',
          price: includePrices ? String(row.sellingPriceYER) : null,
          discountPrice: null,
          finalPrice: includePrices ? String(row.sellingPriceYER) : null,
          priceHidden: !includePrices,
          currency: 'YER',
          inStock: avail > 0,
          availableQuantity: avail,
          image: row.images[0]?.url ?? null,
          images: row.images.map((i) => i.url),
          variants: [],
        };
      }),
    }) as unknown as ProductsPublicService;

  it('returns AVAILABLE and protects prices when pricesUnlocked is false', async () => {
    const prisma = {
      product: {
        findMany: jest.fn(async () => [makeRow()]),
      },
    } as unknown as PrismaService;

    const svc = new StorefrontToolsService(prisma, makeProductsPublic(), {} as never, {} as never, {} as never, {} as never);
    const res = await svc.searchProducts({ query: 'أقلام' }, makeCtx(false));

    expect(res.availabilityStatus).toBe('AVAILABLE');
    expect(res.count).toBe(1);
    expect(res.pricesHidden).toBe(true);
    const products = res.products as Array<{ price: string | null; priceHidden: boolean }>;
    expect(products[0].price).toBeNull();
    expect(products[0].priceHidden).toBe(true);
  });

  it('distinguishes OUT_OF_STOCK from NOT_FOUND', async () => {
    const prisma = {
      product: {
        findMany: jest.fn(async () => [makeRow({ stockQuantity: 0 })]),
      },
    } as unknown as PrismaService;

    const svc = new StorefrontToolsService(prisma, makeProductsPublic(), {} as never, {} as never, {} as never, {} as never);
    const res = await svc.searchProducts({ query: 'أقلام', inStockOnly: true }, makeCtx(true));

    expect(res.availabilityStatus).toBe('OUT_OF_STOCK');
    expect(res.outOfStockCount).toBe(1);
    expect(res.count).toBe(0);
  });

  it('reports UNPUBLISHED when only DRAFT products match, while keeping unpublished products hidden', async () => {
    const findManyMock = jest
      .fn()
      .mockResolvedValueOnce([]) // VISIBLE (ACTIVE) query
      .mockResolvedValueOnce([makeRow({ status: 'DRAFT' })]); // non-ACTIVE existence check

    const prisma = { product: { findMany: findManyMock } } as unknown as PrismaService;
    const svc = new StorefrontToolsService(prisma, makeProductsPublic(), {} as never, {} as never, {} as never, {} as never);

    const res = await svc.searchProducts({ query: 'أقلام' }, makeCtx(true));

    expect(res.availabilityStatus).toBe('UNPUBLISHED');
    expect(res.unpublishedMatchCount).toBe(1);
    expect(res.count).toBe(0);
    expect(res.products).toEqual([]);
  });

  it('finds pens for اقلام, ranks ballpoint pens first for قلم جاف, finds دفاتر, and searches أريد أقلام ودفاتر independently', async () => {
    const penBlue = makeRow({ id: 'pen-blue', sku: 'OFF-002', nameAr: 'أقلام حبر جاف أزرق', nameEn: 'Blue Ballpoint Pens', soldCount: 5 });
    const pencil = makeRow({ id: 'pen-hb', sku: 'OFF-006', nameAr: 'أقلام رصاص HB', nameEn: 'HB Pencils', soldCount: 20 });
    const notebook = makeRow({ id: 'nb-a4', sku: 'OFF-005', nameAr: 'دفاتر سلك A4', nameEn: 'Spiral Notebooks A4', soldCount: 10 });

    const prisma = {
      product: {
        findMany: jest.fn(async () => [pencil, penBlue, notebook]),
      },
    } as unknown as PrismaService;
    const svc = new StorefrontToolsService(prisma, makeProductsPublic(), {} as never, {} as never, {} as never, {} as never);

    // 1. اقلام (no hamza)
    const pensRes = await svc.searchProducts({ query: 'اقلام' }, makeCtx(true));
    expect(pensRes.availabilityStatus).toBe('AVAILABLE');
    expect((pensRes.products as Array<{ productId: string }>).some((p) => p.productId === 'pen-blue')).toBe(true);

    // 2. قلم جاف ranks ballpoint pen above pencil
    const ballpointRes = await svc.searchProducts({ query: 'قلم جاف' }, makeCtx(true));
    expect(ballpointRes.availabilityStatus).toBe('AVAILABLE');
    expect((ballpointRes.products as Array<{ productId: string }>)[0].productId).toBe('pen-blue');

    // 3. دفاتر
    const nbRes = await svc.searchProducts({ query: 'دفاتر' }, makeCtx(true));
    expect(nbRes.availabilityStatus).toBe('AVAILABLE');
    expect((nbRes.products as Array<{ productId: string }>)[0].productId).toBe('nb-a4');

    // 4. أريد أقلام ودفاتر searches both independently and returns intentResults
    const multiRes = await svc.searchProducts({ query: 'أريد أقلام ودفاتر', limit: 6 }, makeCtx(true));
    expect(multiRes.availabilityStatus).toBe('AVAILABLE');
    const multiIds = (multiRes.products as Array<{ productId: string }>).map((p) => p.productId);
    expect(multiIds).toContain('nb-a4');
    expect(multiIds.some((id) => id === 'pen-blue' || id === 'pen-hb')).toBe(true);
    const intentResults = multiRes.intentResults as Array<{ term: string; count: number; availabilityStatus: string }>;
    expect(intentResults).toHaveLength(2);
    expect(intentResults.every((r) => r.availabilityStatus === 'AVAILABLE' && r.count > 0)).toBe(true);
  });

  it('keeps available category results in أريد أقلام ودفاتر even when the other category is absent, and returns NOT_FOUND for unavailable items', async () => {
    const penBlue = makeRow({ id: 'pen-blue', sku: 'OFF-002', nameAr: 'أقلام حبر جاف أزرق', nameEn: 'Blue Ballpoint Pens' });
    const prisma = {
      product: {
        findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
          if (where.status && typeof where.status === 'object' && 'not' in where.status) return [];
          return [penBlue];
        }),
      },
    } as unknown as PrismaService;
    const svc = new StorefrontToolsService(prisma, makeProductsPublic(), {} as never, {} as never, {} as never, {} as never);

    const partialMulti = await svc.searchProducts({ query: 'أريد أقلام ودفاتر', limit: 6 }, makeCtx(true));
    expect(partialMulti.availabilityStatus).toBe('AVAILABLE');
    expect((partialMulti.products as Array<{ productId: string }>).map((p) => p.productId)).toEqual(['pen-blue']);
    const intentResults = partialMulti.intentResults as Array<{ term: string; availabilityStatus: string }>;
    expect(intentResults[0].availabilityStatus).toBe('AVAILABLE');
    expect(intentResults[1].availabilityStatus).toBe('NOT_FOUND');

    const missing = await svc.searchProducts({ query: 'طابعة ليزر غير موجودة' }, makeCtx(true));
    expect(missing.availabilityStatus).toBe('NOT_FOUND');
    expect(missing.count).toBe(0);
    expect(missing.products).toEqual([]);
  });
});
