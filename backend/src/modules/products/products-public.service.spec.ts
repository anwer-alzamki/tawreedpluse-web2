import { MediaRole, MediaType, Prisma } from '@prisma/client';
import { ProductsPublicService } from './products-public.service';

const D = (v: string) => new Prisma.Decimal(v);
const img = (id: string, role: MediaRole, extra: Record<string, unknown> = {}) => ({
  id,
  url: `https://cdn.shely.test/${id}.png`,
  role,
  mediaType: MediaType.IMAGE,
  altText: null,
  sortOrder: 0,
  variantId: null,
  isPrimary: false,
  ...extra,
});

/** A product exactly as it looks before Beauty Studio data is filled in (post-migration defaults). */
function legacyRow(over: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    sku: 'SHL-LIP-01',
    slug: 'satin-luxe-lipstick',
    nameEn: 'Satin Luxe Lipstick',
    nameAr: 'أحمر شفاه ساتان فاخر',
    shortDescEn: 'Creamy satin colour',
    shortDescAr: 'لون ساتان كريمي',
    descriptionEn: 'Long description',
    descriptionAr: 'وصف',
    barcode: null,
    sellingPriceYER: D('69.00'),
    discountPriceYER: null,
    stockQuantity: 100,
    reservedQuantity: 0,
    isFeatured: true,
    isBestSeller: false,
    isNewArrival: false,
    createdAt: new Date('2026-08-03T09:00:00Z'),
    productType: null,
    isVirtualTryOnEnabled: false,
    virtualTryOnType: null,
    finish: null,
    texture: null,
    ingredientsEn: null,
    ingredientsAr: null,
    howToUseEn: null,
    howToUseAr: null,
    applicationInstructionsEn: null,
    applicationInstructionsAr: null,
    brand: { id: 'b1', name: 'Velvet Rose', slug: 'velvet-rose' },
    category: { id: 'c1', nameEn: 'Lipstick', nameAr: 'أحمر شفاه', slug: 'lipstick' },
    subcategory: null,
    images: [img('main', MediaRole.MAIN, { isPrimary: true, altText: 'pack shot' })],
    variants: [
      {
        id: 'v1',
        sku: 'SHL-LIP-01-NUDE',
        titleEn: 'Rose Nude',
        titleAr: 'نود وردي',
        type: 'COLOR',
        value: '#C97B84',
        additionalPriceYER: D('0'),
        stockQuantity: 40,
        reservedQuantity: 0,
        shadeCode: null,
        finish: null,
        media: [] as { url: string }[],
      },
    ],
    ...over,
  };
}

function makeService(detail: unknown) {
  const prisma = {
    product: {
      findFirst: jest.fn().mockResolvedValue(detail),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      fields: { reservedQuantity: 'reservedQuantity' },
    },
    category: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const cache = { wrap: jest.fn((_k: string, _t: number, fn: () => unknown) => fn()) };
  return { service: new ProductsPublicService(prisma as never, cache as never), prisma };
}

const LEGACY_CARD_KEYS = [
  'id', 'sku', 'slug', 'name', 'nameEn', 'nameAr', 'shortDescription', 'price', 'discountPrice', 'finalPrice', 'discountPercent',
  'currency', 'inStock', 'availableQuantity', 'image', 'images', 'brand', 'category', 'isFeatured', 'isBestSeller', 'isNewArrival',
  'hasVariants', 'variants',
];
const LEGACY_VARIANT_KEYS = ['id', 'sku', 'title', 'type', 'value', 'price', 'finalPrice', 'inStock', 'availableQuantity'];
const LEGACY_DETAIL_KEYS = [...LEGACY_CARD_KEYS, 'description', 'descriptionEn', 'descriptionAr', 'barcode', 'gallery', 'subcategory', 'related'];

describe('ProductsPublicService (mobile API serialization)', () => {
  it('keeps every legacy card field with the same values for products without Beauty Studio data', () => {
    const { service } = makeService(null);
    const card = service.toCard({ ...legacyRow(), images: [{ url: 'https://cdn.shely.test/main.png' }] } as never, 'en');
    for (const k of LEGACY_CARD_KEYS) expect(card).toHaveProperty(k);
    for (const k of LEGACY_VARIANT_KEYS) expect(card.variants[0]).toHaveProperty(k);
    expect(card).toMatchObject({
      name: 'Satin Luxe Lipstick',
      price: '69.00',
      finalPrice: '69.00',
      discountPrice: null,
      image: 'https://cdn.shely.test/main.png',
      images: ['https://cdn.shely.test/main.png'],
      hasVariants: true,
      inStock: true,
      availableQuantity: 40,
    });
    expect(card.variants[0]).toMatchObject({ id: 'v1', title: 'Rose Nude', type: 'COLOR', value: '#C97B84', price: '69.00', inStock: true });
    // New fields are present but empty.
    expect(card).toMatchObject({ productType: null, isVirtualTryOnEnabled: false, virtualTryOnType: null, finish: null, texture: null });
    expect(card.variants[0]).toMatchObject({ shadeCode: null, finish: null, image: null });
  });

  it('returns variant shade information (shadeName, shadeCode, hexColor, finish, image)', () => {
    const { service } = makeService(null);
    const row = legacyRow({
      variants: [{ ...legacyRow().variants[0], value: '#c97b84', shadeCode: 'R01', finish: 'SATIN', media: [{ url: 'https://cdn.shely.test/swatch.png' }] }],
    });
    const v = service.toCard(row as never, 'ar').variants[0];
    expect(v).toMatchObject({ shadeName: 'نود وردي', shadeCode: 'R01', hexColor: '#C97B84', finish: 'SATIN', image: 'https://cdn.shely.test/swatch.png' });
    expect(v.value).toBe('#c97b84'); // legacy field untouched
  });

  it('serves product details without Beauty Studio metadata unchanged (tryOn null, media = gallery)', async () => {
    const { service } = makeService(legacyRow());
    const d = await service.get('satin-luxe-lipstick', 'en');
    for (const k of LEGACY_DETAIL_KEYS) expect(d).toHaveProperty(k);
    expect(d.gallery).toEqual([{ url: 'https://cdn.shely.test/main.png', altText: 'pack shot' }]);
    expect(d.images).toEqual(['https://cdn.shely.test/main.png']);
    expect(d.tryOn).toBeNull();
    expect(d.media.map((m) => m.role)).toEqual(['MAIN']);
    expect(d).toMatchObject({ ingredients: null, howToUse: null, applicationInstructions: null });
  });

  it('separates role-based media: gallery stays MAIN/HERO, try-on assets go to media and tryOn', async () => {
    const row = legacyRow({
      productType: 'LIPSTICK',
      isVirtualTryOnEnabled: true,
      virtualTryOnType: 'LIP',
      finish: 'SATIN',
      ingredientsEn: 'Shea butter, vitamin E',
      ingredientsAr: 'زبدة الشيا، فيتامين E',
      images: [
        img('main', MediaRole.MAIN, { isPrimary: true }),
        img('hero', MediaRole.HERO, { sortOrder: 1 }),
        img('application', MediaRole.APPLICATION),
        img('base', MediaRole.TRY_ON_BASE),
        img('mask', MediaRole.TRY_ON_MASK),
        img('swatch', MediaRole.VARIANT, { variantId: 'v1' }),
        img('preview', MediaRole.TRY_ON_PREVIEW, { variantId: 'v1' }),
        img('orphan', MediaRole.VARIANT, { variantId: 'inactive-variant' }),
      ],
    });
    const { service } = makeService(row);
    const d = await service.get('satin-luxe-lipstick', 'ar');

    expect(d.images).toEqual(['https://cdn.shely.test/main.png', 'https://cdn.shely.test/hero.png']);
    expect(d.image).toBe('https://cdn.shely.test/main.png');
    expect(d.gallery.map((g) => g.url)).toEqual(d.images);
    expect(d.media.map((m) => m.id)).toEqual(['main', 'hero', 'application', 'base', 'mask', 'swatch', 'preview']); // inactive variant hidden
    expect(d.media.every((m) => !('storageKey' in m) && !('isPrimary' in m))).toBe(true);
    expect(d.tryOn).toMatchObject({ type: 'LIP', enabled: true, baseImage: { id: 'base' }, maskImage: { id: 'mask' }, applicationImage: { id: 'application' } });
    expect(d.variants[0].media.map((m) => m.role)).toEqual(['VARIANT', 'TRY_ON_PREVIEW']);
    expect(d).toMatchObject({ productType: 'LIPSTICK', finish: 'SATIN', ingredients: 'زبدة الشيا، فيتامين E', ingredientsEn: 'Shea butter, vitamin E' });
  });

  it('applies Beauty Studio list filters on the existing /products endpoint', async () => {
    const { service, prisma } = makeService(null);
    await service.list({ page: 1, limit: 20, productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', tryOn: true } as never, 'en');
    const where = prisma.product.findMany.mock.calls[0][0].where;
    expect(where.AND).toEqual(
      expect.arrayContaining([{ productType: 'NAIL_POLISH' }, { virtualTryOnType: 'NAIL' }, { isVirtualTryOnEnabled: true }]),
    );
  });

  it('reads only gallery roles for card images (cart, wishlist, listings share this select)', async () => {
    const { service, prisma } = makeService(null);
    await service.list({ page: 1, limit: 20 } as never, 'en');
    const select = prisma.product.findMany.mock.calls[0][0].select;
    expect(select.images.where).toEqual({ role: { in: ['MAIN', 'HERO'] } });
    expect(select.purchasePrice).toBeUndefined(); // cost fields are still never exposed
  });
});
