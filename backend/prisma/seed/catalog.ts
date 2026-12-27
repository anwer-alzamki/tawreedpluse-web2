import { Currency, PriceField, Prisma, PrismaClient } from '@prisma/client';
import { EXCHANGE_RATE_LOCK_KEY, formatRate, parseRate, productYerPrices, recalculateForeignPrices, toYer } from '../../src/modules/currency/currency';
import { SEED_BRANDS, SEED_CATEGORIES, SEED_PRODUCTS, openingStock, seedPrices, type BrandKey, type CategoryKey, type SeedProduct } from './catalog-data';

import { resolvePublicUrl, resolveS3PublicUrl } from '../../src/common/utils/media-url';

/** Public base URL for catalog images (Neon Object Storage S3 bucket if configured, otherwise API /images). */
function assetBase(): string {
  const e = process.env;
  const endpoint = e.S3_ENDPOINT?.trim() || e.AWS_ENDPOINT_URL_S3?.trim();
  const bucket = e.S3_BUCKET?.trim() || e.AWS_S3_BUCKET?.trim();
  const useS3 = e.STORAGE_DRIVER === 's3' || Boolean(e.S3_PUBLIC_URL?.trim() || (bucket && endpoint));
  if (useS3) {
    const s3Base = resolveS3PublicUrl({
      bucket,
      endpoint,
      publicUrl: e.S3_PUBLIC_URL,
      forcePathStyle: e.S3_FORCE_PATH_STYLE !== 'false',
    });
    if (s3Base) return `${s3Base}/images`;
  }
  const port = parseInt(e.PORT ?? '4000', 10);
  return `${resolvePublicUrl(e, port)}/images`;
}

const toRasterImage = (path: string) => path.replace(/\.svg$/i, '.png');

export const productImageUrl = (path: string) => `${assetBase()}/products/${toRasterImage(path)}`;
export const categoryImageUrl = (path: string) => `${assetBase()}/${toRasterImage(path)}`;

async function seedBrands(prisma: PrismaClient): Promise<Map<BrandKey, string>> {
  const ids = new Map<BrandKey, string>();
  let created = 0;
  for (const b of SEED_BRANDS) {
    const existing = await prisma.brand.findFirst({ where: { OR: [{ slug: b.key }, { name: b.name }] }, select: { id: true } });
    if (existing) {
      ids.set(b.key, existing.id);
      continue;
    }
    const row = await prisma.brand.create({ data: { name: b.name, slug: b.key, descriptionEn: b.descriptionEn, descriptionAr: b.descriptionAr } });
    ids.set(b.key, row.id);
    created++;
  }
  console.log(`✔ Brands: ${SEED_BRANDS.length} defined, ${created} created`);
  return ids;
}

async function seedCategories(prisma: PrismaClient): Promise<Map<CategoryKey, string>> {
  const ids = new Map<CategoryKey, string>();
  let created = 0;
  for (const c of SEED_CATEGORIES) {
    const image = categoryImageUrl(c.image);
    const existing = await prisma.category.findFirst({ where: { slug: c.slug, deletedAt: null } });
    if (existing) {
      // Only fill blanks so dashboard edits are never overwritten.
      if (!existing.image || !existing.icon) {
        await prisma.category.update({ where: { id: existing.id }, data: { image: existing.image ?? image, icon: existing.icon ?? c.icon } });
      }
      ids.set(c.key, existing.id);
      continue;
    }
    const row = await prisma.category.create({
      data: {
        slug: c.slug,
        nameEn: c.nameEn,
        nameAr: c.nameAr,
        descriptionEn: c.descriptionEn,
        descriptionAr: c.descriptionAr,
        image,
        icon: c.icon,
        sortOrder: c.sortOrder,
        isActive: true,
      },
    });
    ids.set(c.key, row.id);
    created++;
  }
  console.log(`✔ Categories: ${SEED_CATEGORIES.length} defined, ${created} created`);
  return ids;
}

async function availableSlug(tx: Prisma.TransactionClient, p: SeedProduct): Promise<string> {
  const taken = await tx.product.findUnique({ where: { slug: p.slug }, select: { id: true } });
  return taken ? `${p.slug}-${p.sku.toLowerCase()}` : p.slug;
}

/** Seed prices are SAR (see catalog-data.ts). */
const SEED_CURRENCY = Currency.SAR;

/**
 * The SAR→YER rate the seed converts with. Uses the database's current rate; on a database without
 * one, an initial rate is created only when the operator passes SEED_SAR_TO_YER_RATE (no rate is
 * hardcoded). Without any rate the SAR catalogue is created unpriced and stays hidden from customers
 * until an administrator sets the rate in Settings → Currency.
 */
async function seedExchangeRate(prisma: PrismaClient): Promise<Prisma.Decimal | null> {
  const current = await prisma.exchangeRate.findFirst({ where: { currency: SEED_CURRENCY }, orderBy: { createdAt: 'desc' } });
  if (current) return current.rate;
  const input = process.env.SEED_SAR_TO_YER_RATE;
  if (!input) {
    console.warn('  ! No SAR→YER exchange rate: SAR catalogue products stay hidden until a rate is set (or pass SEED_SAR_TO_YER_RATE).');
    return null;
  }
  const rate = parseRate(input);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${EXCHANGE_RATE_LOCK_KEY})`);
    const { products } = await recalculateForeignPrices(tx, SEED_CURRENCY, rate);
    await tx.exchangeRate.create({ data: { currency: SEED_CURRENCY, rate, productsRecalculated: products, note: 'Initial rate (seed, SEED_SAR_TO_YER_RATE)' } });
  });
  console.log(`✔ Exchange rate: 1 SAR = ${formatRate(rate)} YER (from SEED_SAR_TO_YER_RATE)`);
  return rate;
}

async function createProduct(prisma: PrismaClient, p: SeedProduct, categoryId: string, brandId: string, rate: Prisma.Decimal | null) {
  const prices = seedPrices(p);
  const yer = rate ? productYerPrices(prices, SEED_CURRENCY, rate) : {};
  const variants = p.variants ?? [];
  const stock = openingStock(p);
  const createdAt = new Date(p.createdAt);

  await prisma.$transaction(async (tx) => {
    const product = await tx.product.create({
      data: {
        sku: p.sku,
        slug: await availableSlug(tx, p),
        nameEn: p.nameEn,
        nameAr: p.nameAr,
        shortDescEn: p.shortDescEn,
        shortDescAr: p.shortDescAr,
        descriptionEn: p.descriptionEn,
        descriptionAr: p.descriptionAr,
        categoryId,
        brandId,
        currency: SEED_CURRENCY,
        ...prices,
        ...yer,
        stockQuantity: stock,
        minStockAlert: 5,
        status: p.status,
        isFeatured: p.isFeatured,
        isBestSeller: p.isBestSeller ?? false,
        isNewArrival: p.isNewArrival ?? false,
        createdAt,
        images: { create: [{ url: productImageUrl(p.image), altText: p.nameEn, sortOrder: 0, isPrimary: true, createdAt }] },
        variants: {
          create: variants.map((v) => ({
            sku: `${p.sku}-${v.code}`,
            titleEn: v.titleEn,
            titleAr: v.titleAr,
            type: v.type,
            value: v.value,
            additionalPrice: v.additionalPrice ?? '0',
            additionalPriceYER: rate ? toYer(v.additionalPrice ?? '0', SEED_CURRENCY, rate) : null,
            stockQuantity: v.stock,
            createdAt,
          })),
        },
      },
      include: { variants: { select: { id: true, sku: true, stockQuantity: true } } },
    });

    await tx.productPriceHistory.createMany({
      data: [
        { productId: product.id, field: PriceField.PURCHASE_PRICE, newValue: prices.purchasePrice, newCurrency: SEED_CURRENCY, reason: 'Initial price (catalog seed)', createdAt },
        { productId: product.id, field: PriceField.SELLING_PRICE, newValue: prices.sellingPrice, newCurrency: SEED_CURRENCY, reason: 'Initial price (catalog seed)', createdAt },
        ...(prices.discountPrice
          ? [{ productId: product.id, field: PriceField.DISCOUNT_PRICE, newValue: prices.discountPrice, newCurrency: SEED_CURRENCY, reason: 'Initial price (catalog seed)', createdAt }]
          : []),
      ],
    });

    // Opening stock goes through the inventory ledger like any other movement.
    const lines = product.variants.length
      ? product.variants.map((v) => ({ variantId: v.id as string | null, qty: v.stockQuantity }))
      : [{ variantId: null, qty: stock }];
    await tx.stockMovement.createMany({
      data: lines
        .filter((l) => l.qty > 0)
        .map((l) => ({
          productId: product.id,
          variantId: l.variantId,
          quantity: l.qty,
          previousStock: 0,
          newStock: l.qty,
          operationType: 'INITIAL_STOCK' as const,
          reason: 'Opening stock (catalog seed)',
          referenceType: 'PRODUCT',
          referenceId: product.id,
          createdAt,
        })),
    });
  });
}

/**
 * Seeds the 4 storefront categories and their 40 products. Idempotent: brands and
 * categories are matched by slug, products by SKU; anything that already exists
 * (including soft-deleted products) is left untouched. Never deletes data.
 */
export async function seedCatalog(prisma: PrismaClient) {
  const brands = await seedBrands(prisma);
  const categories = await seedCategories(prisma);
  const rate = await seedExchangeRate(prisma);

  let created = 0;
  let skipped = 0;
  for (const p of SEED_PRODUCTS) {
    const exists = await prisma.product.findUnique({ where: { sku: p.sku }, select: { id: true } });
    if (exists) {
      skipped++;
      continue;
    }
    const variantSkus = (p.variants ?? []).map((v) => `${p.sku}-${v.code}`);
    if (variantSkus.length && (await prisma.productVariant.count({ where: { sku: { in: variantSkus } } }))) {
      console.warn(`  ! ${p.sku}: a variant SKU is already used by another product; skipped`);
      skipped++;
      continue;
    }
    await createProduct(prisma, p, categories.get(p.category)!, brands.get(p.brand)!, rate);
    created++;
  }
  console.log(`✔ Products: ${SEED_PRODUCTS.length} defined, ${created} created, ${skipped} already present`);
}
