import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, PriceField, Prisma, VirtualTryOnType } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { StorageService } from '../../common/storage/storage.service';
import { D, marginPercent, money } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { slugify } from '../../common/utils/slug';
import { PrismaService } from '../../database/prisma.service';
import { stockStatus } from '../inventory/inventory-admin.service';
import { InventoryService, type Tx } from '../inventory/inventory.service';
import {
  ADMIN_PRODUCT_SORT,
  type BulkProductDto,
  type CreateProductDto,
  type ProductQueryDto,
  type UpdateProductDto,
  type UpdateVariantDto,
  type VariantDto,
} from './dto/product.dto';
import { GALLERY_IMAGE_WHERE, hexColorOf, isGalleryRole } from './beauty-studio';
import { formatRate, isForeign, MissingExchangeRateError, productYerPrices, toYer } from '../currency/currency';
import { ExchangeRateService } from '../currency/exchange-rate.service';
import { isPriced, originalUnitPrice, unitPrice } from './pricing';

export const ADMIN_LIST_SELECT = {
  id: true,
  sku: true,
  slug: true,
  barcode: true,
  nameEn: true,
  nameAr: true,
  currency: true,
  purchasePrice: true,
  sellingPrice: true,
  discountPrice: true,
  purchasePriceYER: true,
  sellingPriceYER: true,
  discountPriceYER: true,
  stockQuantity: true,
  reservedQuantity: true,
  minStockAlert: true,
  status: true,
  isFeatured: true,
  isBestSeller: true,
  isNewArrival: true,
  soldCount: true,
  productType: true,
  isVirtualTryOnEnabled: true,
  virtualTryOnType: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { id: true, nameEn: true, nameAr: true } },
  subcategory: { select: { id: true, nameEn: true, nameAr: true } },
  brand: { select: { id: true, name: true } },
  images: { where: GALLERY_IMAGE_WHERE, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { url: true } },
  _count: { select: { variants: true } },
} satisfies Prisma.ProductSelect;

const DETAIL_INCLUDE = {
  category: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
  subcategory: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
  brand: { select: { id: true, name: true, logo: true } },
  // All media; shapeDetail splits it into `images` (gallery, what the dashboard renders) and `media` (every role).
  images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
  variants: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ProductInclude;

type ListRow = Prisma.ProductGetPayload<{ select: typeof ADMIN_LIST_SELECT }>;
type DetailRow = Prisma.ProductGetPayload<{ include: typeof DETAIL_INCLUDE }>;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly cache: CacheService,
    private readonly storage: StorageService,
    private readonly rates: ExchangeRateService,
  ) {}

  // ------------------------------------------------------------------ queries
  buildWhere(q: ProductQueryDto): Prisma.ProductWhereInput {
    const fields = this.prisma.product.fields;
    const and: Prisma.ProductWhereInput[] = [{ deletedAt: null }];
    if (q.status) and.push({ status: q.status });
    else if (!q.includeArchived) and.push({ status: { not: 'ARCHIVED' } });
    if (q.categoryId) and.push({ OR: [{ categoryId: q.categoryId }, { subcategoryId: q.categoryId }] });
    if (q.brandId) and.push({ brandId: q.brandId });
    if (q.isFeatured !== undefined) and.push({ isFeatured: q.isFeatured });
    if (q.isBestSeller !== undefined) and.push({ isBestSeller: q.isBestSeller });
    if (q.isNewArrival !== undefined) and.push({ isNewArrival: q.isNewArrival });
    if (q.productType) and.push({ productType: q.productType });
    if (q.virtualTryOnType) and.push({ virtualTryOnType: q.virtualTryOnType });
    // Price filters are in YER so products entered in different currencies compare correctly.
    if (q.minPrice) and.push({ sellingPriceYER: { gte: q.minPrice } });
    if (q.maxPrice) and.push({ sellingPriceYER: { lte: q.maxPrice } });
    if (q.currency) and.push({ currency: q.currency });
    if (q.stock === 'out') and.push({ stockQuantity: { lte: 0 } });
    if (q.stock === 'low') and.push({ stockQuantity: { gt: 0, lte: fields.minStockAlert } });
    if (q.stock === 'in') and.push({ stockQuantity: { gt: fields.minStockAlert } });
    if (q.search) {
      and.push({
        OR: [
          { nameEn: { contains: q.search, mode: 'insensitive' } },
          { nameAr: { contains: q.search } },
          { sku: { contains: q.search, mode: 'insensitive' } },
          { barcode: { contains: q.search } },
          { variants: { some: { sku: { contains: q.search, mode: 'insensitive' } } } },
        ],
      });
    }
    return { AND: and };
  }

  shapeListRow(p: ListRow) {
    const { images, _count, ...rest } = p;
    return {
      ...rest,
      ...this.priceSummary(p),
      image: images[0]?.url ?? null,
      variantCount: _count.variants,
      availableQuantity: p.stockQuantity - p.reservedQuantity,
      stockStatus: stockStatus(p.stockQuantity, p.reservedQuantity, p.minStockAlert),
    };
  }

  /**
   * Admin price fields. Original amounts are in `currency`; `effectivePrice`/`profitAmount` are YER
   * (null while a SAR product has no rate yet). The margin % is currency-independent, so it is computed
   * from the original amounts.
   */
  private priceSummary(p: ListRow | DetailRow) {
    const priced = isPriced(p);
    const original = originalUnitPrice(p);
    const effective = priced ? unitPrice(p) : null;
    return {
      priced,
      originalEffectivePrice: money(original),
      effectivePrice: effective ? money(effective) : null,
      profitAmount: effective ? money(effective.minus(D(p.purchasePriceYER))) : null,
      profitMargin: marginPercent(original, p.purchasePrice),
    };
  }

  private shapeDetail(p: DetailRow) {
    return {
      ...p,
      ...this.priceSummary(p),
      images: p.images.filter((i) => isGalleryRole(i.role)),
      media: p.images,
      availableQuantity: p.stockQuantity - p.reservedQuantity,
      stockStatus: stockStatus(p.stockQuantity, p.reservedQuantity, p.minStockAlert),
      variants: p.variants.map((v) => ({
        ...v,
        originalPrice: money(originalUnitPrice(p, v)),
        price: isPriced(p) && v.additionalPriceYER !== null ? money(unitPrice(p, v)) : null, // YER
        availableQuantity: v.stockQuantity - v.reservedQuantity,
        hexColor: hexColorOf(v),
      })),
    };
  }

  async list(q: ProductQueryDto) {
    const where = this.buildWhere(q);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        select: ADMIN_LIST_SELECT,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ADMIN_PRODUCT_SORT, { createdAt: 'desc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.product.count({ where }),
    ]);
    return paginated(rows.map((r) => this.shapeListRow(r)), total, q.page, q.limit);
  }

  async get(id: string) {
    const p = await this.prisma.product.findFirst({ where: { id, deletedAt: null }, include: DETAIL_INCLUDE });
    if (!p) throw new NotFoundException('Product not found');
    // Rate the YER prices of a SAR product were converted with (null for YER products).
    const exchangeRate = isForeign(p.currency) ? formatRate(await this.rates.currentRate(p.currency)) : null;
    return { ...this.shapeDetail(p), exchangeRate };
  }

  // ------------------------------------------------------------------ mutations
  async create(dto: CreateProductDto, userId: string) {
    this.assertPricing(dto.sellingPrice, dto.purchasePrice, dto.discountPrice);
    this.assertTryOn(dto.isVirtualTryOnEnabled ?? false, dto.virtualTryOnType ?? null);
    await this.assertRefs(dto.categoryId, dto.subcategoryId, dto.brandId);
    await this.assertSkus([dto.sku, ...(dto.variants ?? []).map((v) => v.sku)]);
    const hasVariants = (dto.variants?.length ?? 0) > 0;
    if (hasVariants && dto.stockQuantity) {
      throw new BadRequestException('Products with variants hold stock per variant; set stockQuantity on each variant');
    }

    const { variants = [], imageUrls = [], stockQuantity = 0, ...data } = dto;
    const currency = dto.currency ?? Currency.YER;
    const id = await this.inventory.transaction(async (tx) => {
      const rate = await this.rateFor(tx, currency);
      const product = await tx.product.create({
        data: {
          ...data,
          currency,
          ...productYerPrices({ purchasePrice: dto.purchasePrice, sellingPrice: dto.sellingPrice, discountPrice: dto.discountPrice ?? null }, currency, rate),
          sku: dto.sku.toUpperCase(),
          slug: await this.uniqueSlug(tx, dto.nameEn),
          descriptionEn: dto.descriptionEn ?? '',
          descriptionAr: dto.descriptionAr ?? '',
          images: { create: imageUrls.map((url, i) => ({ url, sortOrder: i, isPrimary: i === 0 })) },
          variants: {
            create: variants.map(({ stockQuantity: _s, ...v }) => ({
              ...v,
              sku: v.sku.toUpperCase(),
              additionalPrice: v.additionalPrice ?? '0',
              additionalPriceYER: toYer(v.additionalPrice ?? '0', currency, rate),
            })),
          },
        },
        include: { variants: true },
      });
      await tx.productPriceHistory.createMany({
        data: [
          { productId: product.id, field: PriceField.PURCHASE_PRICE, newValue: dto.purchasePrice, newCurrency: currency, reason: 'Initial price', userId },
          { productId: product.id, field: PriceField.SELLING_PRICE, newValue: dto.sellingPrice, newCurrency: currency, reason: 'Initial price', userId },
          ...(dto.discountPrice
            ? [{ productId: product.id, field: PriceField.DISCOUNT_PRICE, newValue: dto.discountPrice, newCurrency: currency, reason: 'Initial price', userId }]
            : []),
        ],
      });

      // Initial stock is recorded in the ledger like any other movement.
      const initial = hasVariants
        ? product.variants.map((v) => ({ variantId: v.id, qty: variants.find((x) => x.sku.toUpperCase() === v.sku)?.stockQuantity ?? 0 }))
        : [{ variantId: null, qty: stockQuantity }];
      const lines = initial.filter((l) => l.qty > 0);
      if (lines.length) {
        await this.inventory.lock(tx, lines.map((l) => ({ productId: product.id, variantId: l.variantId })));
        for (const l of lines) {
          await this.inventory.move(tx, {
            productId: product.id,
            variantId: l.variantId,
            delta: l.qty,
            type: 'INITIAL_STOCK',
            reason: 'Opening stock',
            referenceType: 'PRODUCT',
            referenceId: product.id,
            userId,
          });
        }
      }
      return product.id;
    });
    await this.invalidate();
    return this.get(id);
  }

  async update(id: string, dto: UpdateProductDto, userId: string) {
    const current = await this.prisma.product.findFirst({ where: { id, deletedAt: null } });
    if (!current) throw new NotFoundException('Product not found');
    const selling = dto.sellingPrice ?? current.sellingPrice.toString();
    const purchase = dto.purchasePrice ?? current.purchasePrice.toString();
    const discount = dto.discountPrice === undefined ? current.discountPrice?.toString() ?? null : dto.discountPrice;
    this.assertPricing(selling, purchase, discount);
    this.assertTryOn(
      dto.isVirtualTryOnEnabled ?? current.isVirtualTryOnEnabled,
      dto.virtualTryOnType === undefined ? current.virtualTryOnType : dto.virtualTryOnType,
    );
    if (dto.categoryId || dto.subcategoryId !== undefined || dto.brandId) {
      await this.assertRefs(dto.categoryId ?? current.categoryId, dto.subcategoryId === undefined ? current.subcategoryId : dto.subcategoryId, dto.brandId);
    }
    if (dto.sku && dto.sku.toUpperCase() !== current.sku) await this.assertSkus([dto.sku], id);

    const { priceChangeReason, ...data } = dto;
    const currency = dto.currency ?? current.currency;
    const currencyChanged = currency !== current.currency;
    const priceTouched = currencyChanged || dto.sellingPrice !== undefined || dto.purchasePrice !== undefined || dto.discountPrice !== undefined;

    // Price history: a value is "changed" when the amount differs or its currency changed.
    const changes: Prisma.ProductPriceHistoryCreateManyInput[] = [];
    const cmp = (field: PriceField, oldV: Prisma.Decimal | null, newV: string | null) => {
      if (oldV === null && newV === null) return; // e.g. no discount before or after
      const same = !currencyChanged && (oldV === null ? newV === null : newV !== null && D(newV).equals(oldV));
      if (same) return;
      changes.push({
        productId: id,
        field,
        oldValue: oldV,
        newValue: newV,
        oldCurrency: oldV === null ? null : current.currency,
        newCurrency: newV === null ? null : currency,
        reason: priceChangeReason ?? 'Manual update',
        userId,
      });
    };
    cmp('PURCHASE_PRICE', current.purchasePrice, purchase);
    cmp('SELLING_PRICE', current.sellingPrice, selling);
    cmp('DISCOUNT_PRICE', current.discountPrice, discount);

    await this.inventory.transaction(async (tx) => {
      // YER columns are re-derived from the (new) original amounts whenever a price or the currency
      // changes; other edits leave them alone (so non-price edits never need an exchange rate).
      const rate = priceTouched ? await this.rateFor(tx, currency) : null;
      const yer = priceTouched ? productYerPrices({ purchasePrice: purchase, sellingPrice: selling, discountPrice: discount }, currency, rate) : {};
      await tx.product.update({
        where: { id },
        data: { ...data, ...yer, ...(dto.sku ? { sku: dto.sku.toUpperCase() } : {}) },
      });
      if (currencyChanged) {
        // Variant surcharges are amounts in the product currency: they now read in the new currency.
        const variants = await tx.productVariant.findMany({ where: { productId: id }, select: { id: true, additionalPrice: true } });
        for (const v of variants) {
          await tx.productVariant.update({ where: { id: v.id }, data: { additionalPriceYER: toYer(v.additionalPrice, currency, rate) } });
        }
      }
      if (changes.length) await tx.productPriceHistory.createMany({ data: changes });
    });
    await this.invalidate();
    return this.get(id);
  }

  /** Soft delete: hides the product everywhere but keeps order history intact. */
  async remove(id: string) {
    const p = await this.prisma.product.findFirst({ where: { id, deletedAt: null } });
    if (!p) throw new NotFoundException('Product not found');
    if (p.reservedQuantity > 0) throw new BadRequestException('Product has stock reserved by pending orders');
    await this.prisma.$transaction([
      this.prisma.product.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED', isFeatured: false } }),
      this.prisma.cartItem.deleteMany({ where: { productId: id } }),
      this.prisma.wishlistItem.deleteMany({ where: { productId: id } }),
    ]);
    await this.invalidate();
    return { id, deleted: true };
  }

  async bulk(dto: BulkProductDto) {
    const where: Prisma.ProductWhereInput = { id: { in: dto.ids }, deletedAt: null };
    const flag = (data: Prisma.ProductUpdateManyMutationInput) => this.prisma.product.updateMany({ where, data });
    let affected = 0;
    switch (dto.action) {
      case 'activate':
        affected = (await flag({ status: 'ACTIVE' })).count;
        break;
      case 'draft':
        affected = (await flag({ status: 'DRAFT' })).count;
        break;
      case 'archive':
        affected = (await flag({ status: 'ARCHIVED', isFeatured: false })).count;
        break;
      case 'feature':
      case 'unfeature':
        affected = (await flag({ isFeatured: dto.action === 'feature' })).count;
        break;
      case 'bestseller':
      case 'unbestseller':
        affected = (await flag({ isBestSeller: dto.action === 'bestseller' })).count;
        break;
      case 'newarrival':
      case 'unnewarrival':
        affected = (await flag({ isNewArrival: dto.action === 'newarrival' })).count;
        break;
      case 'move': {
        if (!dto.categoryId) throw new BadRequestException('categoryId is required for move');
        await this.assertRefs(dto.categoryId, null, null);
        affected = (await this.prisma.product.updateMany({ where, data: { categoryId: dto.categoryId, subcategoryId: null } })).count;
        break;
      }
      case 'delete': {
        const reserved = await this.prisma.product.count({ where: { ...where, reservedQuantity: { gt: 0 } } });
        if (reserved) throw new BadRequestException(`${reserved} product(s) have stock reserved by pending orders`);
        const [res] = await this.prisma.$transaction([
          this.prisma.product.updateMany({ where, data: { deletedAt: new Date(), status: 'ARCHIVED', isFeatured: false } }),
          this.prisma.cartItem.deleteMany({ where: { productId: { in: dto.ids } } }),
          this.prisma.wishlistItem.deleteMany({ where: { productId: { in: dto.ids } } }),
        ]);
        affected = res.count;
        break;
      }
    }
    await this.invalidate();
    return { action: dto.action, affected };
  }

  // ------------------------------------------------------------------ variants
  async addVariant(productId: string, dto: VariantDto, userId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, deletedAt: null }, include: { _count: { select: { variants: true } } } });
    if (!product) throw new NotFoundException('Product not found');
    if (product._count.variants === 0 && product.stockQuantity !== 0) {
      throw new BadRequestException(
        `This product holds ${product.stockQuantity} unit(s) at product level. Adjust its stock to 0 before adding variants so stock is tracked per variant.`,
      );
    }
    await this.assertSkus([dto.sku]);
    const { stockQuantity = 0, ...data } = dto;
    const variant = await this.inventory.transaction(async (tx) => {
      // The surcharge is entered in the product's currency.
      const rate = await this.rateFor(tx, product.currency);
      const v = await tx.productVariant.create({
        data: {
          ...data,
          sku: dto.sku.toUpperCase(),
          additionalPrice: dto.additionalPrice ?? '0',
          additionalPriceYER: toYer(dto.additionalPrice ?? '0', product.currency, rate),
          productId,
        },
      });
      if (stockQuantity > 0) {
        await this.inventory.lock(tx, [{ productId, variantId: v.id }]);
        await this.inventory.move(tx, { productId, variantId: v.id, delta: stockQuantity, type: 'INITIAL_STOCK', reason: 'Opening stock', referenceType: 'PRODUCT', referenceId: productId, userId });
      }
      return v;
    });
    await this.invalidate();
    return variant;
  }

  async updateVariant(productId: string, variantId: string, dto: UpdateVariantDto) {
    const v = await this.prisma.productVariant.findFirst({ where: { id: variantId, productId }, include: { product: { select: { currency: true } } } });
    if (!v) throw new NotFoundException('Variant not found');
    if (dto.sku && dto.sku.toUpperCase() !== v.sku) await this.assertSkus([dto.sku]);
    const updated = await this.inventory.transaction(async (tx) => {
      const surcharge =
        dto.additionalPrice === undefined
          ? {}
          : { additionalPriceYER: toYer(dto.additionalPrice, v.product.currency, await this.rateFor(tx, v.product.currency)) };
      return tx.productVariant.update({
        where: { id: variantId },
        data: { ...dto, ...surcharge, ...(dto.sku ? { sku: dto.sku.toUpperCase() } : {}) },
      });
    });
    await this.invalidate();
    return updated;
  }

  /** Deletes a variant with no stock and no order history; otherwise deactivates it. */
  async removeVariant(productId: string, variantId: string) {
    const v = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId },
      include: { _count: { select: { orderItems: true, purchaseOrderItems: true } } },
    });
    if (!v) throw new NotFoundException('Variant not found');
    if (v.reservedQuantity > 0) throw new BadRequestException('Variant has stock reserved by pending orders');
    if (v.stockQuantity !== 0) throw new BadRequestException(`Variant still holds ${v.stockQuantity} unit(s); adjust stock to 0 first`);
    if (v._count.orderItems || v._count.purchaseOrderItems) {
      await this.prisma.productVariant.update({ where: { id: variantId }, data: { isActive: false } });
      await this.prisma.cartItem.deleteMany({ where: { variantId } });
      await this.invalidate();
      return { id: variantId, deactivated: true };
    }
    // Variant media rows cascade with the variant; remove their stored files too.
    const media = await this.prisma.productImage.findMany({ where: { variantId }, select: { storageKey: true } });
    await this.prisma.productVariant.delete({ where: { id: variantId } });
    for (const m of media) await this.storage.remove(m.storageKey);
    await this.invalidate();
    return { id: variantId, deleted: true };
  }

  // ------------------------------------------------------------------ history
  async priceHistory(productId: string) {
    return this.prisma.productPriceHistory.findMany({
      where: { productId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { user: { select: { id: true, fullName: true } } },
    });
  }

  // ------------------------------------------------------------------ helpers
  /**
   * Exchange rate for converting `currency` prices inside `tx` (takes the shared rate lock, see
   * ExchangeRateService). null for YER. Throws 400 when SAR prices are saved before any rate exists.
   */
  async rateFor(tx: Tx, currency: Currency): Promise<Prisma.Decimal | null> {
    if (!isForeign(currency)) return null;
    const rate = await this.rates.lockedRate(tx, currency);
    if (!rate) throw new MissingExchangeRateError(currency);
    return rate;
  }

  assertPricing(selling: string, purchase: string, discount?: string | null) {
    if (D(selling).lessThanOrEqualTo(0)) throw new BadRequestException('sellingPrice must be greater than 0');
    if (discount !== null && discount !== undefined) {
      if (D(discount).lessThanOrEqualTo(0)) throw new BadRequestException('discountPrice must be greater than 0 (or null)');
      if (D(discount).greaterThanOrEqualTo(selling)) throw new BadRequestException('discountPrice must be lower than sellingPrice');
    }
    if (D(purchase).lessThan(0)) throw new BadRequestException('purchasePrice cannot be negative');
  }

  /** Try-on can only be enabled once an experience (NAIL, LIP, FACE, SKINCARE) is selected. */
  assertTryOn(enabled: boolean, type: VirtualTryOnType | null) {
    if (enabled && (!type || type === VirtualTryOnType.NONE)) {
      throw new BadRequestException('Select a virtualTryOnType (NAIL, LIP, FACE or SKINCARE) before enabling virtual try-on');
    }
  }

  async assertRefs(categoryId: string, subcategoryId?: string | null, brandId?: string | null) {
    const cat = await this.prisma.category.findFirst({ where: { id: categoryId, deletedAt: null } });
    if (!cat) throw new BadRequestException('Category not found');
    if (subcategoryId) {
      const sub = await this.prisma.category.findFirst({ where: { id: subcategoryId, deletedAt: null } });
      if (!sub || sub.parentId !== categoryId) throw new BadRequestException('Subcategory must be a child of the selected category');
    }
    if (brandId) {
      const brand = await this.prisma.brand.findFirst({ where: { id: brandId, deletedAt: null } });
      if (!brand) throw new BadRequestException('Brand not found');
    }
  }

  async assertSkus(skus: string[], exceptProductId?: string) {
    const upper = skus.map((s) => s.toUpperCase());
    if (new Set(upper).size !== upper.length) throw new BadRequestException('Duplicate SKUs in request');
    const [p, v] = await Promise.all([
      this.prisma.product.findFirst({ where: { sku: { in: upper }, id: exceptProductId ? { not: exceptProductId } : undefined }, select: { sku: true } }),
      this.prisma.productVariant.findFirst({ where: { sku: { in: upper } }, select: { sku: true } }),
    ]);
    if (p || v) throw new ConflictException(`SKU ${(p ?? v)!.sku} is already in use`);
  }

  async uniqueSlug(tx: Tx, name: string): Promise<string> {
    const base = slugify(name);
    for (let i = 0; i < 50; i++) {
      const candidate = i === 0 ? base : `${base}-${i + 1}`;
      if (!(await tx.product.findUnique({ where: { slug: candidate }, select: { id: true } }))) return candidate;
    }
    return `${base}-${Date.now()}`;
  }

  invalidate() {
    return this.cache.delByPrefix(CacheKeys.catalog);
  }
}
