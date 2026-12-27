import type { ProductFinish, ProductTexture, ProductType, VirtualTryOnType } from '@prisma/client';

/**
 * Beauty Studio classification of the starter catalog (prisma/seed/catalog-data.ts), keyed by SKU.
 *
 * Source of truth: each product's own name, short description and description. A field is set
 * only when that copy states it explicitly ("matte", "satin", "gel", "foam", "clay"...). Anything
 * ambiguous is left null for the catalog team to fill in the dashboard.
 *
 * Deliberately NOT populated (no reliable structured source):
 *  - ingredients / howToUse / applicationInstructions: descriptions name a few hero ingredients,
 *    not a full INCI list or usage steps.
 *  - variant shadeCode: the seed's variant `code` (SKU suffix such as "NUDE") is an internal code,
 *    not a brand shade code.
 *  - any media: try-on bases, masks, application and texture images must be uploaded.
 *
 * Shade name and hex need no backfill: they already live on every COLOR variant as
 * titleEn/titleAr and `value`, and the API exposes them as shadeName / hexColor.
 *
 * isVirtualTryOnEnabled is not listed here. It is derived when the data is applied: true only for
 * NAIL / LIP / FACE products that have at least one active COLOR variant with a valid hex.
 */
export interface BeautyStudioMeta {
  productType: ProductType;
  virtualTryOnType: VirtualTryOnType;
  finish?: ProductFinish;
  texture?: ProductTexture;
  /** Why a judgement call was made, for the catalog team. */
  note?: string;
}

export const BEAUTY_STUDIO_CATALOG: Record<string, BeautyStudioMeta> = {
  // ---------------------------------------------------------------- nail polish
  'SHL-NAIL-01': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', finish: 'GLOSSY' }, // "High-gloss gel finish"
  'SHL-NAIL-02': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', finish: 'MATTE' }, // "Soft-touch matte finish"
  'SHL-NAIL-03': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', finish: 'PEARL' }, // "opaque pearl finish"
  'SHL-NAIL-04': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', finish: 'GLOSSY' }, // "glossy colour", "mirror-like shine"
  'SHL-NAIL-05': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', note: 'Two-bottle French set (sheer base + white); no single finish' },
  'SHL-NAIL-06': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', finish: 'GLITTER' }, // glitter top coat
  'SHL-NAIL-07': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', note: '"soft natural shine": finish left for the catalog team' },
  'SHL-NAIL-08': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL' },
  'SHL-NAIL-09': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', note: 'Treatment base coat, no shade variants' },
  'SHL-NAIL-10': { productType: 'NAIL_POLISH', virtualTryOnType: 'NAIL', note: 'Three-shade gift set without variants' },

  // ---------------------------------------------------------------- lipstick
  'SHL-LIP-01': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'SATIN' }, // "Creamy satin colour"
  'SHL-LIP-02': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'MATTE' }, // "full-coverage matte"
  'SHL-LIP-03': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'MATTE', texture: 'LIQUID' }, // "liquid lipstick", "soft matte"
  'SHL-LIP-04': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'GLOSSY', note: 'Lip gloss; productType has no GLOSS value' }, // "glass-shine gloss"
  'SHL-LIP-05': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'SHEER', texture: 'BALM' }, // "nourishing balm", "Sheer colour"
  'SHL-LIP-06': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', note: '"Semi-matte" crayon: no exact finish value' },
  'SHL-LIP-07': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'SHEER', texture: 'OIL' }, // "tinted lip oil", "sheer rosy tint"
  'SHL-LIP-08': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'CREAM' }, // "Long-wearing creamy colour"
  'SHL-LIP-09': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'MATTE' }, // "soft matte"
  'SHL-LIP-10': { productType: 'LIPSTICK', virtualTryOnType: 'LIP', finish: 'SATIN' }, // "matching satin lipstick"

  // ---------------------------------------------------------------- face powder
  'SHL-PWD-01': { productType: 'FACE_POWDER', virtualTryOnType: 'FACE', texture: 'POWDER' }, // "pressed powder"
  'SHL-PWD-02': { productType: 'FACE_POWDER', virtualTryOnType: 'FACE', texture: 'POWDER' }, // "loose powder"
  'SHL-PWD-03': { productType: 'BLUSH', virtualTryOnType: 'FACE', texture: 'POWDER' }, // "silky powder blush"
  'SHL-PWD-04': { productType: 'BLUSH', virtualTryOnType: 'FACE', note: 'Mixed palette: 2 matte blushes + 2 highlighters; classified by its name' },
  'SHL-PWD-05': { productType: 'HIGHLIGHTER', virtualTryOnType: 'FACE' }, // "baked highlighter"
  'SHL-PWD-06': { productType: 'FACE_POWDER', virtualTryOnType: 'FACE', finish: 'MATTE', texture: 'POWDER' }, // "Mattifying Compact Powder"
  'SHL-PWD-07': { productType: 'BRONZER', virtualTryOnType: 'FACE', texture: 'POWDER', note: 'Bronzer + contour duo' }, // "blendable powders"
  'SHL-PWD-08': { productType: 'FACE_POWDER', virtualTryOnType: 'FACE', texture: 'POWDER' }, // "mineral powder"
  'SHL-PWD-09': { productType: 'FOUNDATION', virtualTryOnType: 'FACE', texture: 'POWDER' }, // "powder foundation"
  'SHL-PWD-10': { productType: 'HIGHLIGHTER', virtualTryOnType: 'FACE', finish: 'PEARL' }, // "three pearly highlighters"

  // ---------------------------------------------------------------- skincare
  'SHL-SKN-01': { productType: 'SKINCARE_CREAM', virtualTryOnType: 'SKINCARE', texture: 'CREAM' }, // "day cream"
  'SHL-SKN-02': { productType: 'SKINCARE_SERUM', virtualTryOnType: 'SKINCARE', texture: 'SERUM' }, // "vitamin C serum"
  'SHL-SKN-03': { productType: 'SKINCARE_GEL', virtualTryOnType: 'SKINCARE', texture: 'GEL', note: 'Described as an "oil-free gel-cream"' },
  'SHL-SKN-04': { productType: 'SKINCARE_GEL', virtualTryOnType: 'SKINCARE', texture: 'GEL' }, // "gel sunscreen"
  'SHL-SKN-05': { productType: 'SKINCARE_CREAM', virtualTryOnType: 'SKINCARE', texture: 'CREAM' }, // "rich night cream"
  'SHL-SKN-06': { productType: 'SKINCARE_FOAM', virtualTryOnType: 'SKINCARE', texture: 'FOAM' }, // "pH-balanced foam"
  'SHL-SKN-07': { productType: 'SKINCARE_CREAM', virtualTryOnType: 'SKINCARE', texture: 'CREAM' }, // "hand cream"
  'SHL-SKN-08': { productType: 'SKINCARE_CREAM', virtualTryOnType: 'SKINCARE', texture: 'CREAM' }, // "cooling eye cream"
  'SHL-SKN-09': { productType: 'SKINCARE_TONER', virtualTryOnType: 'SKINCARE', texture: 'TONER' }, // "alcohol-free toner"
  'SHL-SKN-10': { productType: 'SKINCARE_CLAY', virtualTryOnType: 'SKINCARE', texture: 'CLAY' }, // "French pink clay" mask
};

/** Try-on types that work from shade colour alone (no uploaded asset is required). */
export const SHADE_DRIVEN_TRY_ON: readonly VirtualTryOnType[] = ['NAIL', 'LIP', 'FACE'];

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** True when a product can be tried on from its shade data alone. */
export function tryOnReady(type: VirtualTryOnType, variants: { type: string; value: string; isActive?: boolean }[]): boolean {
  return SHADE_DRIVEN_TRY_ON.includes(type) && variants.some((v) => v.isActive !== false && v.type === 'COLOR' && HEX.test(v.value.trim()));
}
