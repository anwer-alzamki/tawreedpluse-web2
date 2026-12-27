import { BEAUTY_STUDIO_CATALOG, tryOnReady } from '../../../prisma/seed/beauty-studio-data';
import { planBeautyUpdate, type BeautyCurrent } from '../../../prisma/seed/beauty-studio';
import { SEED_PRODUCTS } from '../../../prisma/seed/catalog-data';
import { assertWritableDatabase, describeDatabaseTarget, looksLikeProduction } from '../../../prisma/seed/db-guard';

const HEX = /^#[0-9A-F]{6}$/i;
const byCategory = (key: string) => SEED_PRODUCTS.filter((p) => p.category === key);
const colourShades = (key: string) => byCategory(key).flatMap((p) => (p.variants ?? []).filter((v) => v.type === 'COLOR'));

describe('Beauty Studio catalog mapping', () => {
  it('maps every seeded product (by SKU) and nothing else', () => {
    expect(Object.keys(BEAUTY_STUDIO_CATALOG).sort()).toEqual(SEED_PRODUCTS.map((p) => p.sku).sort());
  });

  it('assigns the try-on experience by category', () => {
    const expected = { 'nail-polish': 'NAIL', lipstick: 'LIP', 'face-powder': 'FACE', skincare: 'SKINCARE' } as const;
    for (const p of SEED_PRODUCTS) expect(BEAUTY_STUDIO_CATALOG[p.sku].virtualTryOnType).toBe(expected[p.category]);
  });

  it('assigns a texture to every skincare product and skincare product types only to skincare', () => {
    for (const p of SEED_PRODUCTS) {
      const meta = BEAUTY_STUDIO_CATALOG[p.sku];
      expect(meta.productType.startsWith('SKINCARE_')).toBe(p.category === 'skincare');
      if (p.category === 'skincare') expect(meta.texture).toBeDefined();
    }
  });

  it('matches the shade inventory in the brief and every shade has a valid hex', () => {
    const withVariants = (key: string) => byCategory(key).filter((p) => p.variants?.length).length;
    expect([withVariants('nail-polish'), colourShades('nail-polish').length]).toEqual([7, 20]);
    expect([withVariants('lipstick'), colourShades('lipstick').length]).toEqual([10, 26]);
    // Face powder: 12 skin-tone + 3 blush + 2 highlighter shades (6 products with variants in the seed).
    const powderShades = (type: string) =>
      byCategory('face-powder')
        .filter((p) => BEAUTY_STUDIO_CATALOG[p.sku].productType === type)
        .flatMap((p) => p.variants ?? []).length;
    expect(powderShades('FACE_POWDER') + powderShades('FOUNDATION')).toBe(12);
    expect(powderShades('BLUSH')).toBe(3);
    expect(powderShades('HIGHLIGHTER')).toBe(2);
    for (const v of ['nail-polish', 'lipstick', 'face-powder'].flatMap(colourShades)) expect(v.value).toMatch(HEX);
  });

  it('enables try-on only where shade colours exist', () => {
    expect(tryOnReady('LIP', [{ type: 'COLOR', value: '#C97B84' }])).toBe(true);
    expect(tryOnReady('LIP', [{ type: 'COLOR', value: '#C97B84', isActive: false }])).toBe(false);
    expect(tryOnReady('NAIL', [])).toBe(false);
    expect(tryOnReady('SKINCARE', [{ type: 'COLOR', value: '#C97B84' }])).toBe(false);
    expect(tryOnReady('FACE', [{ type: 'VOLUME', value: '50ml' }])).toBe(false);
  });
});

describe('planBeautyUpdate (fill blanks only)', () => {
  const blank: BeautyCurrent = { productType: null, texture: null, finish: null, virtualTryOnType: null, isVirtualTryOnEnabled: false, variants: [] };

  it('fills empty fields and enables try-on for shade products', () => {
    const data = planBeautyUpdate({ ...blank, variants: [{ type: 'COLOR', value: '#C97B84', isActive: true }] }, BEAUTY_STUDIO_CATALOG['SHL-LIP-03']);
    expect(data).toEqual({ productType: 'LIPSTICK', finish: 'MATTE', texture: 'LIQUID', virtualTryOnType: 'LIP', isVirtualTryOnEnabled: true });
  });

  it('never overwrites values set by an admin', () => {
    const edited: BeautyCurrent = { productType: 'OTHER', texture: 'BALM', finish: 'SATIN', virtualTryOnType: 'LIP', isVirtualTryOnEnabled: false, variants: [{ type: 'COLOR', value: '#C97B84', isActive: true }] };
    expect(planBeautyUpdate(edited, BEAUTY_STUDIO_CATALOG['SHL-LIP-03'])).toEqual({});
  });

  it('leaves try-on disabled for products without shades (skincare, base coat)', () => {
    expect(planBeautyUpdate(blank, BEAUTY_STUDIO_CATALOG['SHL-SKN-01']).isVirtualTryOnEnabled).toBeUndefined();
    expect(planBeautyUpdate(blank, BEAUTY_STUDIO_CATALOG['SHL-NAIL-09']).isVirtualTryOnEnabled).toBeUndefined();
  });
});

describe('database write guard', () => {
  beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('describes the target without credentials', () => {
    expect(describeDatabaseTarget('postgresql://user:secret@ep-x.neon.tech/neondb?sslmode=require')).toBe('ep-x.neon.tech/neondb');
  });

  it('refuses production-looking targets unless explicitly allowed', () => {
    const env = { DATABASE_URL: 'postgresql://u:p@host/db', NEON_BRANCH: 'production' } as NodeJS.ProcessEnv;
    expect(looksLikeProduction(env)).toBe(true);
    expect(() => assertWritableDatabase('seed', env)).toThrow(/looks like production/);
    expect(() => assertWritableDatabase('seed', { ...env, NODE_ENV: 'development', NEON_BRANCH: '' })).not.toThrow();
    expect(() => assertWritableDatabase('seed', { ...env, NEON_BRANCH: 'main', NODE_ENV: 'production' })).toThrow();
    expect(() => assertWritableDatabase('seed', { ...env, ALLOW_PRODUCTION_DB_WRITE: 'true' })).not.toThrow();
  });
});
