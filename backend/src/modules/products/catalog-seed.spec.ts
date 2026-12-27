import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { SEED_BRANDS, SEED_CATEGORIES, SEED_PRODUCTS, openingStock, seedPrices } from '../../../prisma/seed/catalog-data';

const IMAGES = resolve(__dirname, '..', '..', '..', 'public', 'images');
const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{1,59}$/;
const HEX = /^#[0-9A-F]{6}$/i;

describe('catalog seed data', () => {
  it('defines exactly 4 categories with 10 products each', () => {
    expect(SEED_CATEGORIES.map((c) => c.key)).toEqual(['nail-polish', 'lipstick', 'face-powder', 'skincare']);
    expect(SEED_PRODUCTS).toHaveLength(40);
    for (const c of SEED_CATEGORIES) expect(SEED_PRODUCTS.filter((p) => p.category === c.key)).toHaveLength(10);
  });

  it('uses unique SKUs, slugs, images and variant SKUs', () => {
    const variantSkus = SEED_PRODUCTS.flatMap((p) => (p.variants ?? []).map((v) => `${p.sku}-${v.code}`));
    for (const list of [SEED_PRODUCTS.map((p) => p.sku), SEED_PRODUCTS.map((p) => p.slug), SEED_PRODUCTS.map((p) => p.image), variantSkus]) {
      expect(new Set(list).size).toBe(list.length);
    }
    for (const sku of [...SEED_PRODUCTS.map((p) => p.sku), ...variantSkus]) {
      expect(sku).toMatch(SKU);
      expect(sku).toBe(sku.toUpperCase());
    }
  });

  it('references known brands and has bilingual copy', () => {
    const brands = new Set(SEED_BRANDS.map((b) => b.key));
    for (const p of SEED_PRODUCTS) {
      expect(brands.has(p.brand)).toBe(true);
      for (const field of [p.nameEn, p.nameAr, p.shortDescEn, p.shortDescAr, p.descriptionEn, p.descriptionAr]) expect(field.trim().length).toBeGreaterThan(1);
      expect(p.nameAr).toMatch(/[؀-ۿ]/);
      expect(p.descriptionAr).toMatch(/[؀-ۿ]/);
    }
  });

  it('has sane prices and stock', () => {
    for (const p of SEED_PRODUCTS) {
      const { sellingPrice, discountPrice, purchasePrice } = seedPrices(p);
      expect(Number(purchasePrice)).toBeGreaterThan(0);
      expect(Number(purchasePrice)).toBeLessThan(Number(discountPrice ?? sellingPrice));
      if (discountPrice) expect(Number(discountPrice)).toBeLessThan(Number(sellingPrice));
      expect(openingStock(p)).toBeGreaterThan(0);
      if (p.variants?.length) expect(p.stock).toBeUndefined();
      for (const v of p.variants ?? []) if (v.type === 'COLOR') expect(v.value).toMatch(HEX);
      expect(Number.isNaN(Date.parse(p.createdAt))).toBe(false);
    }
  });

  it('maps a sale price onto sellingPrice/discountPrice', () => {
    const onSale = SEED_PRODUCTS.find((p) => p.originalPrice)!;
    expect(seedPrices(onSale)).toMatchObject({ sellingPrice: onSale.originalPrice, discountPrice: onSale.price });
    const regular = SEED_PRODUCTS.find((p) => !p.originalPrice)!;
    expect(seedPrices(regular)).toMatchObject({ sellingPrice: regular.price, discountPrice: null });
  });
});

describe('catalog SVG assets', () => {
  const files = SEED_PRODUCTS.map((p) => join(IMAGES, 'products', p.image));

  it('follows the <category>/<prefix>-NN.svg layout', () => {
    for (const c of SEED_CATEGORIES) {
      const expected = Array.from({ length: 10 }, (_, i) => `${c.folder}/${c.filePrefix}-${String(i + 1).padStart(2, '0')}.svg`);
      expect(SEED_PRODUCTS.filter((p) => p.category === c.key).map((p) => p.image)).toEqual(expected);
    }
  });

  it('ships one self-contained, valid SVG per product with no duplicates', () => {
    const hashes = new Set<string>();
    for (const f of files) {
      expect(existsSync(f)).toBe(true);
      const svg = readFileSync(f, 'utf8');
      expect(svg).toMatch(/<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 400 400"/);
      expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
      expect(svg).not.toMatch(/(?:href|src)=["'](?!#)/); // no external images / links
      expect(svg).not.toMatch(/<script/i);
      hashes.add(createHash('sha1').update(svg).digest('hex'));
    }
    expect(hashes.size).toBe(40);
  });

  it('ships an image for every category', () => {
    for (const c of SEED_CATEGORIES) expect(existsSync(join(IMAGES, c.image))).toBe(true);
  });

  it('ships raster PNG siblings alongside SVG artwork for mobile compatibility', () => {
    for (const p of SEED_PRODUCTS) {
      const png = join(IMAGES, 'products', p.image.replace(/\.svg$/i, '.png'));
      expect(existsSync(png)).toBe(true);
    }
    for (const c of SEED_CATEGORIES) {
      const png = join(IMAGES, c.image.replace(/\.svg$/i, '.png'));
      expect(existsSync(png)).toBe(true);
    }
  });
});
