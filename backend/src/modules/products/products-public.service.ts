import { Injectable, NotFoundException } from '@nestjs/common';
import { MediaRole, Prisma } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { pick, type Lang } from '../../common/decorators';
import { money } from '../../common/utils/money';
import { pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import { GALLERY_IMAGE_WHERE, MEDIA_SELECT, buildTryOn, hexColorOf, isGalleryRole, shadeNameOf, toMedia } from './beauty-studio';
import type { PublicProductQueryDto } from './dto/product.dto';
import { BASE_CURRENCY } from '../currency/currency';
import { PRICED, discountPercent, listPrice, unitPrice } from './pricing';
import { rankProductsForQuery } from './product-search';

/**
 * Only what customers may see. Never select cost fields or the original (as-entered, possibly SAR)
 * prices here: customer prices come only from the …YER columns.
 */
export const PUBLIC_CARD_SELECT = {
  id: true,
  sku: true,
  slug: true,
  nameEn: true,
  nameAr: true,
  shortDescEn: true,
  shortDescAr: true,
  sellingPriceYER: true,
  discountPriceYER: true,
  stockQuantity: true,
  reservedQuantity: true,
  isFeatured: true,
  isBestSeller: true,
  isNewArrival: true,
  productType: true,
  isVirtualTryOnEnabled: true,
  virtualTryOnType: true,
  finish: true,
  texture: true,
  createdAt: true,
  brand: { select: { id: true, name: true, slug: true } },
  category: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
  images: { where: GALLERY_IMAGE_WHERE, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 2, select: { url: true } },
  variants: {
    where: { isActive: true },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      sku: true,
      titleEn: true,
      titleAr: true,
      type: true,
      value: true,
      additionalPriceYER: true,
      stockQuantity: true,
      reservedQuantity: true,
      shadeCode: true,
      finish: true,
      media: { where: { role: MediaRole.VARIANT }, orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
    },
  },
} satisfies Prisma.ProductSelect;

const PUBLIC_DETAIL_SELECT = {
  ...PUBLIC_CARD_SELECT,
  descriptionEn: true,
  descriptionAr: true,
  barcode: true,
  subcategory: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
  ingredientsEn: true,
  ingredientsAr: true,
  howToUseEn: true,
  howToUseAr: true,
  applicationInstructionsEn: true,
  applicationInstructionsAr: true,
  // All media (every role); toDetail splits it into the legacy gallery and the role-aware `media`.
  images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }], select: { ...MEDIA_SELECT, isPrimary: true } },
} satisfies Prisma.ProductSelect;

export type PublicCardRow = Prisma.ProductGetPayload<{ select: typeof PUBLIC_CARD_SELECT }>;
type PublicDetailRow = Prisma.ProductGetPayload<{ select: typeof PUBLIC_DETAIL_SELECT }>;

/** Customer visibility: live, active, in an active category and priced in YER (see PRICED). */
export const VISIBLE: Prisma.ProductWhereInput = { deletedAt: null, status: 'ACTIVE', category: { isActive: true, deletedAt: null }, ...PRICED };

@Injectable()
export class ProductsPublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  /** Every customer price is in the base currency (YER). */
  async currency(): Promise<string> {
    return BASE_CURRENCY;
  }

  /** Customer product card. Prices and `currency` are always the base currency (YER), or redacted when `includePrices` is false. */
  toCard(p: PublicCardRow, lang: Lang, includePrices = true) {
    const hasVariants = p.variants.length > 0;
    const available = hasVariants
      ? p.variants.reduce((n, v) => n + Math.max(0, v.stockQuantity - v.reservedQuantity), 0)
      : Math.max(0, p.stockQuantity - p.reservedQuantity);
    return {
      id: p.id,
      sku: p.sku,
      slug: p.slug,
      name: pick(lang, p.nameEn, p.nameAr),
      nameEn: p.nameEn,
      nameAr: p.nameAr,
      shortDescription: pick(lang, p.shortDescEn, p.shortDescAr),
      price: includePrices ? money(listPrice(p)) : null,
      discountPrice: includePrices && p.discountPriceYER ? money(p.discountPriceYER) : null,
      finalPrice: includePrices ? money(unitPrice(p)) : null,
      discountPercent: includePrices ? discountPercent(p) : 0,
      priceHidden: !includePrices,
      currency: BASE_CURRENCY,
      inStock: available > 0,
      availableQuantity: available,
      image: p.images[0]?.url ?? null,
      images: p.images.map((i) => i.url),
      brand: p.brand,
      category: { id: p.category.id, slug: p.category.slug, name: pick(lang, p.category.nameEn, p.category.nameAr) },
      isFeatured: p.isFeatured,
      isBestSeller: p.isBestSeller,
      isNewArrival: p.isNewArrival,
      hasVariants,
      // Beauty Studio (additive; null when not set)
      productType: p.productType,
      isVirtualTryOnEnabled: p.isVirtualTryOnEnabled,
      virtualTryOnType: p.virtualTryOnType,
      finish: p.finish,
      texture: p.texture,
      variants: p.variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        title: pick(lang, v.titleEn, v.titleAr),
        type: v.type,
        value: v.value,
        price: includePrices ? money(listPrice(p, v)) : null,
        finalPrice: includePrices ? money(unitPrice(p, v)) : null,
        inStock: v.stockQuantity - v.reservedQuantity > 0,
        availableQuantity: Math.max(0, v.stockQuantity - v.reservedQuantity),
        shadeName: shadeNameOf(v, lang),
        shadeCode: v.shadeCode,
        hexColor: hexColorOf(v),
        finish: v.finish,
        image: v.media[0]?.url ?? null,
      })),
    };
  }

  private toDetail(p: PublicDetailRow, lang: Lang, includePrices = true) {
    // Media of inactive variants is hidden together with the variant.
    const active = new Set(p.variants.map((v) => v.id));
    const media = p.images.filter((m) => m.variantId === null || active.has(m.variantId));
    const gallery = media.filter((m) => isGalleryRole(m.role));
    const card = this.toCard({ ...p, images: gallery.map((i) => ({ url: i.url })) }, lang, includePrices);
    return {
      ...card,
      description: pick(lang, p.descriptionEn, p.descriptionAr),
      descriptionEn: p.descriptionEn,
      descriptionAr: p.descriptionAr,
      barcode: p.barcode,
      gallery: gallery.map((i) => ({ url: i.url, altText: i.altText })),
      subcategory: p.subcategory ? { id: p.subcategory.id, slug: p.subcategory.slug, name: pick(lang, p.subcategory.nameEn, p.subcategory.nameAr) } : null,
      // Beauty Studio (additive; null / empty when not set)
      ingredients: pick(lang, p.ingredientsEn, p.ingredientsAr),
      ingredientsEn: p.ingredientsEn,
      ingredientsAr: p.ingredientsAr,
      howToUse: pick(lang, p.howToUseEn, p.howToUseAr),
      howToUseEn: p.howToUseEn,
      howToUseAr: p.howToUseAr,
      applicationInstructions: pick(lang, p.applicationInstructionsEn, p.applicationInstructionsAr),
      applicationInstructionsEn: p.applicationInstructionsEn,
      applicationInstructionsAr: p.applicationInstructionsAr,
      media: media.map(toMedia),
      tryOn: buildTryOn(p, media),
      variants: card.variants.map((v) => ({ ...v, media: media.filter((m) => m.variantId === v.id).map(toMedia) })),
    };
  }

  private async categoryScope(categoryId: string): Promise<Prisma.ProductWhereInput> {
    const children = await this.prisma.category.findMany({ where: { parentId: categoryId, deletedAt: null }, select: { id: true } });
    const ids = [categoryId, ...children.map((c) => c.id)];
    return { OR: [{ categoryId: { in: ids } }, { subcategoryId: { in: ids } }] };
  }

  async list(q: PublicProductQueryDto, lang: Lang, includePrices = true) {
    const and: Prisma.ProductWhereInput[] = [VISIBLE];
    if (q.categoryId) and.push(await this.categoryScope(q.categoryId));
    if (q.brandId) and.push({ brandId: q.brandId });
    if (q.featured) and.push({ isFeatured: true });
    if (q.bestSeller) and.push({ isBestSeller: true });
    if (q.newArrival) and.push({ isNewArrival: true });
    if (includePrices && q.onSale) and.push({ discountPriceYER: { not: null } });
    if (q.productType) and.push({ productType: q.productType });
    if (q.virtualTryOnType) and.push({ virtualTryOnType: q.virtualTryOnType });
    if (q.tryOn) and.push({ isVirtualTryOnEnabled: true });
    if (q.inStock) and.push({ stockQuantity: { gt: this.prisma.product.fields.reservedQuantity } });
    // Price filters (YER) only apply when the caller is eligible to view wholesale prices (prevents binary-search probing).
    if (includePrices && (q.minPrice || q.maxPrice)) {
      const range = { ...(q.minPrice ? { gte: q.minPrice } : {}), ...(q.maxPrice ? { lte: q.maxPrice } : {}) };
      and.push({ OR: [{ discountPriceYER: range }, { discountPriceYER: null, sellingPriceYER: range }] });
    }
    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      includePrices && q.sort === 'price_asc'
        ? [{ sellingPriceYER: 'asc' }]
        : includePrices && q.sort === 'price_desc'
          ? [{ sellingPriceYER: 'desc' }]
          : q.sort === 'best_selling'
            ? [{ soldCount: 'desc' }, { createdAt: 'desc' }]
            : q.sort === 'name'
              ? [lang === 'en' ? { nameEn: 'asc' } : { nameAr: 'asc' }]
              : [{ createdAt: 'desc' }];

    if (q.q?.trim()) {
      const baseWhere = { AND: and };
      const candidates = await this.prisma.product.findMany({
        where: baseWhere,
        select: {
          ...PUBLIC_CARD_SELECT,
          descriptionEn: true,
          descriptionAr: true,
          barcode: true,
          soldCount: true,
          subcategory: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
        },
        orderBy,
        take: 200,
      });
      const ranked = rankProductsForQuery(
        candidates.map((r) => ({
          ...r,
          brandName: r.brand?.name ?? null,
          categoryNameEn: r.category?.nameEn ?? null,
          categoryNameAr: r.category?.nameAr ?? null,
          categorySlug: r.category?.slug ?? null,
          subcategoryNameEn: r.subcategory?.nameEn ?? null,
          subcategoryNameAr: r.subcategory?.nameAr ?? null,
          inStock:
            (r.variants.length > 0
              ? r.variants.reduce((n, v) => n + Math.max(0, v.stockQuantity - v.reservedQuantity), 0)
              : Math.max(0, r.stockQuantity - r.reservedQuantity)) > 0,
        })),
        q.q.trim(),
        200,
      );
      const limit = Math.min(q.limit, 50);
      const start = (Math.max(1, q.page) - 1) * limit;
      const paged = ranked.matches.slice(start, start + limit).map((m) => this.toCard(m.item, lang, includePrices));
      return paginated(paged, ranked.matches.length, q.page, limit);
    }

    const where = { AND: and };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({ where, select: PUBLIC_CARD_SELECT, orderBy, ...pageArgs(q.page, q.limit) }),
      this.prisma.product.count({ where }),
    ]);
    return paginated(rows.map((r) => this.toCard(r, lang, includePrices)), total, q.page, Math.min(q.limit, 50));
  }

  async get(idOrSlug: string, lang: Lang, includePrices = true) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(idOrSlug);
    const p = await this.prisma.product.findFirst({
      where: { ...VISIBLE, ...(isUuid ? { id: idOrSlug } : { slug: idOrSlug }) },
      select: PUBLIC_DETAIL_SELECT,
    });
    if (!p) throw new NotFoundException('Product not found');
    const related = await this.prisma.product.findMany({
      where: { ...VISIBLE, categoryId: p.category.id, id: { not: p.id } },
      select: PUBLIC_CARD_SELECT,
      orderBy: { soldCount: 'desc' },
      take: 8,
    });
    return { ...this.toDetail(p, lang, includePrices), related: related.map((r) => this.toCard(r, lang, includePrices)) };
  }

  /** Curated collections (cached briefly; stock badges may lag by ≤60s). */
  collection(kind: 'featured' | 'best-sellers' | 'new-arrivals', limit: number, lang: Lang, includePrices = true) {
    return this.cache.wrap(`${CacheKeys.catalog}collection:${kind}:${limit}:${lang}:${includePrices ? 'p' : 'r'}`, 60, async () => {
      const flag: Prisma.ProductWhereInput =
        kind === 'featured' ? { isFeatured: true } : kind === 'new-arrivals' ? { isNewArrival: true } : { isBestSeller: true };
      const orderBy: Prisma.ProductOrderByWithRelationInput[] =
        kind === 'best-sellers' ? [{ soldCount: 'desc' }] : [{ createdAt: 'desc' }];
      let rows = await this.prisma.product.findMany({ where: { AND: [VISIBLE, flag] }, select: PUBLIC_CARD_SELECT, orderBy, take: limit });
      if (kind === 'best-sellers' && rows.length < limit) {
        // Top up with the actual best-selling products by units sold.
        const extra = await this.prisma.product.findMany({
          where: { AND: [VISIBLE, { id: { notIn: rows.map((r) => r.id) } }, { soldCount: { gt: 0 } }] },
          select: PUBLIC_CARD_SELECT,
          orderBy: [{ soldCount: 'desc' }],
          take: limit - rows.length,
        });
        rows = [...rows, ...extra];
      }
      if (kind === 'new-arrivals' && rows.length < limit) {
        const extra = await this.prisma.product.findMany({
          where: { AND: [VISIBLE, { id: { notIn: rows.map((r) => r.id) } }] },
          select: PUBLIC_CARD_SELECT,
          orderBy: [{ createdAt: 'desc' }],
          take: limit - rows.length,
        });
        rows = [...rows, ...extra];
      }
      return rows.map((r) => this.toCard(r, lang, includePrices));
    });
  }

  async byIds(ids: string[], lang: Lang, includePrices = true) {
    if (!ids.length) return [];
    const rows = await this.prisma.product.findMany({ where: { AND: [VISIBLE, { id: { in: ids } }] }, select: PUBLIC_CARD_SELECT });
    const map = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => map.get(id)).filter((r): r is PublicCardRow => !!r).map((r) => this.toCard(r, lang, includePrices));
  }
}
