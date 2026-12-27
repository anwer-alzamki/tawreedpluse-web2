import type { Prisma, PrismaClient, ProductFinish, ProductTexture, ProductType, VirtualTryOnType } from '@prisma/client';
import { BEAUTY_STUDIO_CATALOG, tryOnReady, type BeautyStudioMeta } from './beauty-studio-data';

export interface BeautyCurrent {
  productType: ProductType | null;
  texture: ProductTexture | null;
  finish: ProductFinish | null;
  virtualTryOnType: VirtualTryOnType | null;
  isVirtualTryOnEnabled: boolean;
  variants: { type: string; value: string; isActive: boolean }[];
}

/**
 * Fields to write for one product. Fill-blanks only: a value already set (by an earlier run or
 * by an admin in the dashboard) is never overwritten. Try-on is only switched on together with
 * the first assignment of virtualTryOnType, so an admin who later disables it stays in control.
 */
export function planBeautyUpdate(current: BeautyCurrent, meta: BeautyStudioMeta): Prisma.ProductUpdateInput {
  const data: Prisma.ProductUpdateInput = {};
  if (current.productType === null) data.productType = meta.productType;
  if (current.texture === null && meta.texture) data.texture = meta.texture;
  if (current.finish === null && meta.finish) data.finish = meta.finish;
  if (current.virtualTryOnType === null) {
    data.virtualTryOnType = meta.virtualTryOnType;
    if (!current.isVirtualTryOnEnabled && tryOnReady(meta.virtualTryOnType, current.variants)) data.isVirtualTryOnEnabled = true;
  }
  return data;
}

export interface BeautyReport {
  defined: number;
  updated: number;
  unchanged: number;
  missing: string[];
  changes: { sku: string; fields: Record<string, unknown> }[];
}

/**
 * Applies BEAUTY_STUDIO_CATALOG to existing products, matched by SKU. Idempotent and additive:
 * touches only the Beauty Studio columns, never prices, stock, categories, variants or images,
 * and never creates or deletes rows. With dryRun it only reports what it would change.
 */
export async function seedBeautyStudio(prisma: PrismaClient, opts: { dryRun?: boolean; log?: boolean } = {}): Promise<BeautyReport> {
  const skus = Object.keys(BEAUTY_STUDIO_CATALOG);
  const rows = await prisma.product.findMany({
    where: { sku: { in: skus } },
    select: {
      id: true,
      sku: true,
      productType: true,
      texture: true,
      finish: true,
      virtualTryOnType: true,
      isVirtualTryOnEnabled: true,
      variants: { select: { type: true, value: true, isActive: true } },
    },
  });
  const bySku = new Map(rows.map((r) => [r.sku, r]));
  const report: BeautyReport = { defined: skus.length, updated: 0, unchanged: 0, missing: [], changes: [] };

  for (const sku of skus) {
    const row = bySku.get(sku);
    if (!row) {
      report.missing.push(sku);
      continue;
    }
    const data = planBeautyUpdate(row, BEAUTY_STUDIO_CATALOG[sku]);
    if (!Object.keys(data).length) {
      report.unchanged++;
      continue;
    }
    if (!opts.dryRun) await prisma.product.update({ where: { id: row.id }, data });
    report.updated++;
    report.changes.push({ sku, fields: data });
  }

  if (opts.log !== false) {
    const verb = opts.dryRun ? 'would update' : 'updated';
    console.log(`✔ Beauty Studio: ${report.defined} mapped, ${report.updated} ${verb}, ${report.unchanged} already set, ${report.missing.length} not in database`);
    if (report.missing.length) console.log(`  ! Not found (skipped): ${report.missing.join(', ')}`);
  }
  return report;
}
