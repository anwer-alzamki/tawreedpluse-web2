import { Injectable } from '@nestjs/common';
import { Currency, ProductStatus } from '@prisma/client';
import { D, money } from '../../common/utils/money';
import { buildExport, parseTabular, type Column, type ExportFormat } from '../../common/utils/tabular';
import { PrismaService } from '../../database/prisma.service';
import { productYerPrices, toYer } from '../currency/currency';
import { InventoryService } from '../inventory/inventory.service';
import type { ProductQueryDto } from './dto/product.dto';
import { GALLERY_IMAGE_WHERE } from './beauty-studio';
import { ADMIN_LIST_SELECT, ProductsService } from './products.service';

/** Columns shared by export, import and the import template. */
export const IMPORT_COLUMNS = [
  'sku',
  'nameEn',
  'nameAr',
  'descriptionEn',
  'descriptionAr',
  'shortDescEn',
  'shortDescAr',
  'categorySlug',
  'brandName',
  'barcode',
  'currency', // YER or SAR; prices on the row are in this currency (blank = existing product's, else YER)
  'purchasePrice',
  'sellingPrice',
  'discountPrice',
  'stockQuantity',
  'minStockAlert',
  'status',
  'isFeatured',
  'isBestSeller',
  'isNewArrival',
  'imageUrls',
] as const;

type ImportRow = Partial<Record<(typeof IMPORT_COLUMNS)[number], string>>;

export interface ImportResult {
  total: number;
  created: number;
  updated: number;
  failed: { row: number; sku?: string; error: string }[];
}

const bool = (v?: string) => (v === undefined || v === '' ? undefined : ['1', 'true', 'yes', 'y', 'نعم'].includes(v.toLowerCase()));
const MONEY = /^\d{1,10}(\.\d{1,2})?$/;

@Injectable()
export class ProductsTransferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
  ) {}

  async export(q: ProductQueryDto, format: ExportFormat) {
    const rows = await this.prisma.product.findMany({
      where: this.products.buildWhere(q),
      orderBy: { sku: 'asc' },
      take: 20_000,
      select: {
        ...ADMIN_LIST_SELECT,
        descriptionEn: true,
        descriptionAr: true,
        shortDescEn: true,
        shortDescAr: true,
        category: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
        images: { where: GALLERY_IMAGE_WHERE, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], select: { url: true } },
      },
    });
    type Row = (typeof rows)[number];
    const columns: Column<Row>[] = [
      { header: 'sku', value: (r) => r.sku, width: 18 },
      { header: 'nameEn', value: (r) => r.nameEn, width: 36 },
      { header: 'nameAr', value: (r) => r.nameAr, width: 36 },
      { header: 'descriptionEn', value: (r) => r.descriptionEn, width: 40 },
      { header: 'descriptionAr', value: (r) => r.descriptionAr, width: 40 },
      { header: 'shortDescEn', value: (r) => r.shortDescEn },
      { header: 'shortDescAr', value: (r) => r.shortDescAr },
      { header: 'categorySlug', value: (r) => r.category.slug },
      { header: 'brandName', value: (r) => r.brand?.name },
      { header: 'barcode', value: (r) => r.barcode },
      { header: 'currency', value: (r) => r.currency },
      { header: 'purchasePrice', value: (r) => money(r.purchasePrice) },
      { header: 'sellingPrice', value: (r) => money(r.sellingPrice) },
      { header: 'discountPrice', value: (r) => (r.discountPrice ? money(r.discountPrice) : '') },
      { header: 'sellingPriceYER', value: (r) => (r.sellingPriceYER ? money(r.sellingPriceYER) : '') },
      { header: 'discountPriceYER', value: (r) => (r.discountPriceYER ? money(r.discountPriceYER) : '') },
      { header: 'stockQuantity', value: (r) => r.stockQuantity },
      { header: 'minStockAlert', value: (r) => r.minStockAlert },
      { header: 'status', value: (r) => r.status },
      { header: 'isFeatured', value: (r) => r.isFeatured },
      { header: 'isBestSeller', value: (r) => r.isBestSeller },
      { header: 'isNewArrival', value: (r) => r.isNewArrival },
      { header: 'imageUrls', value: (r) => r.images.map((i) => i.url).join('|'), width: 50 },
      { header: 'soldCount', value: (r) => r.soldCount },
      { header: 'stockValueYER', value: (r) => (r.purchasePriceYER ? money(D(r.purchasePriceYER).times(Math.max(0, r.stockQuantity))) : '') },
    ];
    return buildExport(rows, columns, format, 'shely-products');
  }

  template(format: ExportFormat) {
    const example: ImportRow = {
      sku: 'SHL-NEW-001',
      nameEn: 'Hydrating Rose Toner',
      nameAr: 'تونر الورد المرطب',
      descriptionEn: 'Alcohol-free toner with rose water.',
      descriptionAr: 'تونر خالٍ من الكحول بماء الورد.',
      shortDescEn: '200ml',
      shortDescAr: '200 مل',
      categorySlug: 'skincare',
      brandName: 'SHELY Luxe',
      barcode: '',
      currency: 'YER',
      purchasePrice: '30.00',
      sellingPrice: '89.00',
      discountPrice: '',
      stockQuantity: '50',
      minStockAlert: '10',
      status: 'DRAFT',
      isFeatured: 'false',
      isBestSeller: 'false',
      isNewArrival: 'true',
      imageUrls: 'https://example.com/a.jpg|https://example.com/b.jpg',
    };
    return buildExport([example], IMPORT_COLUMNS.map((c) => ({ header: c, value: (r: ImportRow) => r[c] ?? '' })), format, 'shely-products-template');
  }

  /**
   * Upserts products by SKU. Each row is processed in its own transaction so
   * one bad row does not block the rest. For existing products without
   * variants, a different stockQuantity is applied as an ADJUSTMENT movement.
   */
  async import(file: { buffer: Buffer; originalname: string }, userId: string): Promise<ImportResult> {
    const rows = (await parseTabular(file)) as ImportRow[];
    const result: ImportResult = { total: rows.length, created: 0, updated: 0, failed: [] };
    const categories = new Map((await this.prisma.category.findMany({ where: { deletedAt: null }, select: { id: true, slug: true } })).map((c) => [c.slug, c.id]));
    const brands = new Map((await this.prisma.brand.findMany({ where: { deletedAt: null }, select: { id: true, name: true } })).map((b) => [b.name.toLowerCase(), b.id]));

    for (const [i, row] of rows.entries()) {
      const rowNo = i + 2; // header is row 1
      const sku = row.sku?.trim().toUpperCase();
      try {
        if (!sku) throw new Error('sku is required');
        const existing = await this.prisma.product.findUnique({ where: { sku }, include: { _count: { select: { variants: true } } } });
        if (existing?.deletedAt) throw new Error('SKU belongs to a deleted product');

        const categoryId = row.categorySlug ? categories.get(row.categorySlug.trim()) : existing?.categoryId;
        if (!categoryId) throw new Error(`unknown categorySlug "${row.categorySlug ?? ''}"`);
        const brandId = row.brandName ? brands.get(row.brandName.trim().toLowerCase()) : existing?.brandId ?? null;
        if (row.brandName && !brandId) throw new Error(`unknown brandName "${row.brandName}"`);
        for (const f of ['purchasePrice', 'sellingPrice', 'discountPrice'] as const) {
          if (row[f] && !MONEY.test(row[f]!)) throw new Error(`${f} must be a number with up to 2 decimals`);
        }
        const currencyIn = row.currency?.trim().toUpperCase();
        if (currencyIn && !Object.values(Currency).includes(currencyIn as Currency)) throw new Error(`currency must be YER or SAR (got "${row.currency}")`);
        const currency = (currencyIn as Currency | undefined) || existing?.currency || Currency.YER;
        const currencyChanged = !!existing && existing.currency !== currency;
        const status = row.status ? (row.status.toUpperCase() as ProductStatus) : undefined;
        if (status && !Object.values(ProductStatus).includes(status)) throw new Error(`invalid status "${row.status}"`);
        const stock = row.stockQuantity !== undefined && row.stockQuantity !== '' ? Number(row.stockQuantity) : undefined;
        if (stock !== undefined && (!Number.isInteger(stock) || stock < 0)) throw new Error('stockQuantity must be a non-negative integer');
        const minStock = row.minStockAlert ? Number(row.minStockAlert) : undefined;
        if (minStock !== undefined && (!Number.isInteger(minStock) || minStock < 0)) throw new Error('minStockAlert must be a non-negative integer');

        const selling = row.sellingPrice || existing?.sellingPrice.toString();
        const purchase = row.purchasePrice || existing?.purchasePrice.toString();
        if (!selling || !purchase) throw new Error('purchasePrice and sellingPrice are required for new products');
        const discount = row.discountPrice === undefined ? existing?.discountPrice?.toString() ?? null : row.discountPrice || null;
        this.products.assertPricing(selling, purchase, discount);
        const images = (row.imageUrls ?? '').split('|').map((u) => u.trim()).filter((u) => /^https?:\/\//.test(u));

        const common = {
          nameEn: row.nameEn || existing?.nameEn,
          nameAr: row.nameAr || existing?.nameAr,
          descriptionEn: row.descriptionEn ?? existing?.descriptionEn ?? '',
          descriptionAr: row.descriptionAr ?? existing?.descriptionAr ?? '',
          shortDescEn: row.shortDescEn || existing?.shortDescEn || null,
          shortDescAr: row.shortDescAr || existing?.shortDescAr || null,
          categoryId,
          brandId,
          barcode: row.barcode || existing?.barcode || null,
          currency,
          purchasePrice: purchase,
          sellingPrice: selling,
          discountPrice: discount,
          minStockAlert: minStock ?? existing?.minStockAlert ?? 5,
          status: status ?? existing?.status ?? 'DRAFT',
          isFeatured: bool(row.isFeatured) ?? existing?.isFeatured ?? false,
          isBestSeller: bool(row.isBestSeller) ?? existing?.isBestSeller ?? false,
          isNewArrival: bool(row.isNewArrival) ?? existing?.isNewArrival ?? false,
        };
        if (!common.nameEn || !common.nameAr) throw new Error('nameEn and nameAr are required');

        await this.inventory.transaction(async (tx) => {
          const rate = await this.products.rateFor(tx, currency);
          const yer = productYerPrices({ purchasePrice: purchase, sellingPrice: selling, discountPrice: discount }, currency, rate);
          if (!existing) {
            const p = await tx.product.create({
              data: {
                ...common,
                ...yer,
                nameEn: common.nameEn!,
                nameAr: common.nameAr!,
                sku,
                slug: await this.products.uniqueSlug(tx, common.nameEn!),
                images: { create: images.map((url, idx) => ({ url, sortOrder: idx, isPrimary: idx === 0 })) },
              },
            });
            if (stock) {
              await this.inventory.lock(tx, [{ productId: p.id }]);
              await this.inventory.move(tx, { productId: p.id, delta: stock, type: 'INITIAL_STOCK', reason: 'Opening stock (import)', referenceType: 'IMPORT', userId });
            }
            result.created++;
          } else {
            await tx.product.update({ where: { id: existing.id }, data: { ...common, ...yer, nameEn: common.nameEn!, nameAr: common.nameAr! } });
            if (currencyChanged) {
              // Variant surcharges are in the product currency (same rule as the product form).
              const variants = await tx.productVariant.findMany({ where: { productId: existing.id }, select: { id: true, additionalPrice: true } });
              for (const v of variants) {
                await tx.productVariant.update({ where: { id: v.id }, data: { additionalPriceYER: toYer(v.additionalPrice, currency, rate) } });
              }
            }
            for (const [field, oldV, newV] of [
              ['SELLING_PRICE', existing.sellingPrice, selling],
              ['PURCHASE_PRICE', existing.purchasePrice, purchase],
            ] as const) {
              if (currencyChanged || !D(newV).equals(oldV)) {
                await tx.productPriceHistory.create({
                  data: { productId: existing.id, field, oldValue: oldV, newValue: newV, oldCurrency: existing.currency, newCurrency: currency, reason: 'Import', userId },
                });
              }
            }
            if (images.length) {
              // Only URL-based gallery images are replaced; Beauty Studio media (masks, swatches...) is kept.
              await tx.productImage.deleteMany({ where: { productId: existing.id, storageKey: null, ...GALLERY_IMAGE_WHERE } });
              await tx.productImage.createMany({ data: images.map((url, idx) => ({ productId: existing.id, url, sortOrder: idx, isPrimary: idx === 0 })) });
            }
            if (stock !== undefined && existing._count.variants === 0 && stock !== existing.stockQuantity) {
              await this.inventory.lock(tx, [{ productId: existing.id }]);
              const fresh = await tx.product.findUniqueOrThrow({ where: { id: existing.id }, select: { stockQuantity: true } });
              if (fresh.stockQuantity !== stock) {
                await this.inventory.move(tx, { productId: existing.id, delta: stock - fresh.stockQuantity, type: 'ADJUSTMENT', reason: 'Stock count (import)', referenceType: 'IMPORT', userId });
              }
            }
            result.updated++;
          }
        });
      } catch (e) {
        result.failed.push({ row: rowNo, sku, error: (e as Error).message });
      }
    }
    await this.products.invalidate();
    return result;
  }
}
