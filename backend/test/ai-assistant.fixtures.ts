/**
 * Shared fixtures for the AI assistant tests: catalogue rows shaped like CANDIDATE_SELECT, a Prisma
 * mock that filters them by productType, and a fake Cloudflare Chat Completions response.
 */
import { Prisma, ProductFinish, ProductType, VariantType } from '@prisma/client';

const D = (v: string) => new Prisma.Decimal(v);

export const IDS = {
  lipstick: '11111111-1111-4111-8111-111111111111',
  roseNude: '11111111-1111-4111-8111-1111111111a1',
  rubyRed: '11111111-1111-4111-8111-1111111111a2',
  blush: '22222222-2222-4222-8222-222222222222',
  peach: '22222222-2222-4222-8222-2222222222b1',
  foundation: '33333333-3333-4333-8333-333333333333',
  cream: '44444444-4444-4444-8444-444444444444',
} as const;

function variant(id: string, titleEn: string, titleAr: string, hex: string, stock: number, finish: ProductFinish | null = null) {
  return {
    id,
    sku: `SKU-${id.slice(-4)}`,
    titleEn,
    titleAr,
    type: VariantType.COLOR,
    value: hex,
    additionalPriceYER: D('0'),
    stockQuantity: stock,
    reservedQuantity: 0,
    shadeCode: null,
    finish,
    media: [{ url: `https://cdn.shely.test/${id}.png` }],
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function product(over: Record<string, unknown>): Record<string, any> {
  return {
    sku: 'SKU',
    slug: 'slug',
    shortDescEn: null,
    shortDescAr: null,
    discountPriceYER: null,
    reservedQuantity: 0,
    isFeatured: false,
    isBestSeller: false,
    isNewArrival: false,
    isVirtualTryOnEnabled: false,
    virtualTryOnType: null,
    texture: null,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    soldCount: 0,
    howToUseEn: null,
    howToUseAr: null,
    applicationInstructionsEn: null,
    applicationInstructionsAr: null,
    ingredientsEn: null,
    ingredientsAr: null,
    brand: { id: 'b1', name: 'Velvet Rose', slug: 'velvet-rose' },
    variants: [],
    ...over,
  };
}

/** Lipstick (one shade out of stock), blush on sale, foundation out of stock, skincare cream. */
export function catalog() {
  return [
    product({
      id: IDS.lipstick,
      sku: 'SHL-LIP-01',
      slug: 'velvet-matte-lipstick',
      nameEn: 'Velvet Matte Lipstick',
      nameAr: 'أحمر شفاه مخملي مطفي',
      sellingPriceYER: D('89.00'),
      stockQuantity: 10,
      productType: ProductType.LIPSTICK,
      finish: ProductFinish.MATTE,
      soldCount: 50,
      howToUseEn: 'Apply from the centre of the lips outwards.',
      howToUseAr: 'يوضع من منتصف الشفاه نحو الأطراف.',
      category: { id: 'c-lip', nameEn: 'Lipstick', nameAr: 'أحمر شفاه', slug: 'lipstick' },
      images: [{ url: 'https://cdn.shely.test/lipstick.png' }],
      variants: [
        variant(IDS.roseNude, 'Rose Nude', 'نود وردي', '#C97B84', 10, ProductFinish.MATTE),
        variant(IDS.rubyRed, 'Ruby Red', 'أحمر ياقوتي', '#9B111E', 0, ProductFinish.MATTE),
      ],
    }),
    product({
      id: IDS.blush,
      sku: 'SHL-BLU-01',
      slug: 'glow-blush',
      nameEn: 'Glow Blush',
      nameAr: 'بلشر متوهج',
      sellingPriceYER: D('75.00'),
      discountPriceYER: D('65.00'),
      stockQuantity: 5,
      productType: ProductType.BLUSH,
      finish: ProductFinish.SATIN,
      soldCount: 20,
      category: { id: 'c-face', nameEn: 'Face Powder', nameAr: 'بودرة', slug: 'face-powder' },
      images: [{ url: 'https://cdn.shely.test/blush.png' }],
      variants: [variant(IDS.peach, 'Peach', 'خوخي', '#FFB38A', 5, ProductFinish.SATIN)],
    }),
    product({
      id: IDS.foundation,
      sku: 'SHL-FND-01',
      slug: 'silk-foundation',
      nameEn: 'Silk Foundation',
      nameAr: 'كريم أساس حريري',
      sellingPriceYER: D('140.00'),
      stockQuantity: 0,
      productType: ProductType.FOUNDATION,
      finish: ProductFinish.NATURAL,
      category: { id: 'c-face', nameEn: 'Face Powder', nameAr: 'بودرة', slug: 'face-powder' },
      images: [{ url: 'https://cdn.shely.test/foundation.png' }],
    }),
    product({
      id: IDS.cream,
      sku: 'SHL-CRM-01',
      slug: 'hydra-cream',
      nameEn: 'Hydra Cream',
      nameAr: 'كريم هيدرا',
      sellingPriceYER: D('120.00'),
      stockQuantity: 20,
      productType: ProductType.SKINCARE_CREAM,
      category: { id: 'c-skin', nameEn: 'Skincare Creams', nameAr: 'كريمات العناية', slug: 'skincare-creams' },
      images: [{ url: 'https://cdn.shely.test/cream.png' }],
    }),
  ];
}

/** Collects every `productType: { in: [...] }` in a Prisma where clause. */
function typesIn(where: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(where)) where.forEach((w) => typesIn(w, out));
  else if (where && typeof where === 'object') {
    for (const [k, v] of Object.entries(where)) {
      if (k === 'productType' && v && typeof v === 'object' && Array.isArray((v as { in?: string[] }).in)) (v as { in: string[] }).in.forEach((t) => out.add(t));
      else if (k === 'productType' && typeof v === 'string') out.add(v);
      else typesIn(v, out);
    }
  }
  return out;
}

/** Minimal PrismaService stand-in: product.findMany honours productType filters; other filters are the DB's job. */
export function prismaMock(rows = catalog(), cartRows: unknown[] = []) {
  const findMany = jest.fn(async (args: { where: unknown }) => {
    const types = typesIn(args.where);
    return rows.filter((r) => types.has(r.productType as string));
  });
  const cartFindMany = jest.fn(async () => cartRows);
  return { product: { findMany }, cartItem: { findMany: cartFindMany }, $transaction: jest.fn() };
}

export const settingsMock = () => ({
  getStore: jest.fn(async () => ({
    currency: 'YER',
    defaultShippingFee: '0.00',
    freeShippingThreshold: null,
    taxRatePercent: 0,
    maxQuantityPerItem: 10,
  })),
});

/** A Workers AI OpenAI-compatible chat completion whose message content is `content`. */
export function completion(content: unknown, status = 200) {
  const body = typeof content === 'string' ? content : JSON.stringify(content);
  return new Response(
    JSON.stringify({
      id: 'cmpl-test',
      object: 'chat.completion',
      model: '@cf/meta/llama-4-scout-17b-16e-instruct',
      choices: [{ index: 0, message: { role: 'assistant', content: body }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 300, completion_tokens: 80, total_tokens: 380 },
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

/** A Cloudflare v4 API error response. */
export function cfError(status: number, code: number, message: string) {
  return new Response(JSON.stringify({ success: false, errors: [{ code, message }], result: null }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const AI_ENV = {
  CLOUDFLARE_AI_ENABLED: 'true',
  CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  CLOUDFLARE_API_TOKEN: 'test-cf-token-never-real',
  CLOUDFLARE_AI_MODEL: '@cf/meta/llama-4-scout-17b-16e-instruct',
  CLOUDFLARE_AI_MAX_TOKENS: '700',
  CLOUDFLARE_AI_TIMEOUT_MS: '30000',
};
