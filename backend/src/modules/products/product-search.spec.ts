import { extractSearchIntents, normalizeSearchText, rankProductsForQuery, type SearchableProductInput } from './product-search';

const SAMPLE_CATALOG: SearchableProductInput[] = [
  {
    id: 'p-1',
    sku: 'OFF-001',
    slug: 'a4-copy-paper',
    nameAr: 'ورق تصوير A4 80 جرام',
    nameEn: 'A4 Copy Paper 80gsm',
    categoryNameAr: 'أدوات مكتبية',
    categoryNameEn: 'Office Supplies',
    inStock: true,
    soldCount: 10,
  },
  {
    id: 'p-2',
    sku: 'OFF-002',
    slug: 'blue-ballpoint-pens',
    nameAr: 'أقلام حبر جاف أزرق',
    nameEn: 'Blue Ballpoint Pens',
    categoryNameAr: 'أدوات مكتبية',
    categoryNameEn: 'Office Supplies',
    inStock: true,
    soldCount: 15,
  },
  {
    id: 'p-4',
    sku: 'OFF-004',
    slug: 'spiral-notebooks-a5',
    nameAr: 'دفاتر سلك A5',
    nameEn: 'Spiral Notebooks A5',
    categoryNameAr: 'أدوات مكتبية',
    categoryNameEn: 'Office Supplies',
    inStock: true,
    soldCount: 12,
  },
  {
    id: 'p-5',
    sku: 'OFF-005',
    slug: 'spiral-notebooks-a4',
    nameAr: 'دفاتر سلك A4',
    nameEn: 'Spiral Notebooks A4',
    categoryNameAr: 'أدوات مكتبية',
    categoryNameEn: 'Office Supplies',
    inStock: true,
    soldCount: 8,
  },
  {
    id: 'p-7',
    sku: 'OFF-007',
    slug: 'office-stapler',
    nameAr: 'دباسة مكتبية',
    nameEn: 'Office Stapler',
    categoryNameAr: 'أدوات مكتبية',
    categoryNameEn: 'Office Supplies',
    inStock: true,
    soldCount: 5,
  },
  {
    id: 'p-10',
    sku: 'OFF-010',
    slug: 'transparent-adhesive-tape',
    nameAr: 'شريط لاصق شفاف',
    nameEn: 'Transparent Adhesive Tape',
    categoryNameAr: 'أدوات مكتبية',
    categoryNameEn: 'Office Supplies',
    inStock: true,
    soldCount: 4,
  },
];

describe('product-search (multi-stage bilingual search & ranking)', () => {
  it('normalizes Arabic alef, taa marbuta, alef maqsura, diacritics, and punctuation', () => {
    expect(normalizeSearchText('أَبْحَثُ عَنْ أَقْلَامٍ، وَدَفَاتِرَ!')).toBe('ابحث عن اقلام ودفاتر');
    expect(normalizeSearchText('دَبَّاسَةٌ مَكْتَبِيَّةٌ')).toBe('دباسه مكتبيه');
  });

  it('splits multi-product Arabic and English queries into separate intents', () => {
    expect(extractSearchIntents('أبحث عن أقلام ودفاتر')).toEqual(['اقلام', 'دفاتر']);
    expect(extractSearchIntents('I am looking for pens and notebooks')).toEqual(['pens', 'notebooks']);
  });

  it('finds BOTH pens and notebooks for "أبحث عن أقلام ودفاتر"', () => {
    const res = rankProductsForQuery(SAMPLE_CATALOG, 'أبحث عن أقلام ودفاتر', 4);
    const skus = res.matches.map((m) => m.item.sku);
    expect(skus).toContain('OFF-002');
    expect(skus.some((s) => s === 'OFF-004' || s === 'OFF-005')).toBe(true);
    expect(res.diagnostics.intentTerms).toEqual(['اقلام', 'دفاتر']);
  });

  it('matches Arabic queries against English-only product names via synonyms', () => {
    const englishOnly: SearchableProductInput[] = [
      { id: 'en-pen', sku: 'EN-1', slug: 'en-pen', nameAr: '', nameEn: 'Blue Ballpoint Pens', inStock: true },
      { id: 'en-nb', sku: 'EN-2', slug: 'en-nb', nameAr: '', nameEn: 'Spiral Notebooks A5', inStock: true },
      { id: 'en-tape', sku: 'EN-3', slug: 'en-tape', nameAr: '', nameEn: 'Transparent Adhesive Tape', inStock: true },
    ];

    expect(rankProductsForQuery(englishOnly, 'أقلام', 4).matches.map((m) => m.item.id)).toContain('en-pen');
    expect(rankProductsForQuery(englishOnly, 'دفاتر', 4).matches.map((m) => m.item.id)).toContain('en-nb');
    expect(rankProductsForQuery(englishOnly, 'تيب', 4).matches.map((m) => m.item.id)).toContain('en-tape');
  });

  it('matches English queries against Arabic-only product names via synonyms', () => {
    const arabicOnly: SearchableProductInput[] = [
      { id: 'ar-pen', sku: 'AR-1', slug: 'ar-pen', nameAr: 'أقلام حبر جاف أزرق', nameEn: '', inStock: true },
      { id: 'ar-nb', sku: 'AR-2', slug: 'ar-nb', nameAr: 'دفاتر سلك A5', nameEn: '', inStock: true },
      { id: 'ar-stap', sku: 'AR-3', slug: 'ar-stap', nameAr: 'دباسة مكتبية', nameEn: '', inStock: true },
    ];

    expect(rankProductsForQuery(arabicOnly, 'pens', 4).matches.map((m) => m.item.id)).toContain('ar-pen');
    expect(rankProductsForQuery(arabicOnly, 'exercise books', 4).matches.map((m) => m.item.id)).toContain('ar-nb');
    expect(rankProductsForQuery(arabicOnly, 'stapler', 4).matches.map((m) => m.item.id)).toContain('ar-stap');
  });

  it('handles Arabic typing variations and ranks exact SKU above normalized/synonym matches', () => {
    expect(rankProductsForQuery(SAMPLE_CATALOG, 'اقلام', 4).matches[0]?.item.sku).toBe('OFF-002');
    expect(rankProductsForQuery(SAMPLE_CATALOG, 'دباسه', 4).matches[0]?.item.sku).toBe('OFF-007');
    expect(rankProductsForQuery(SAMPLE_CATALOG, 'كراسة', 4).matches.some((m) => m.item.sku === 'OFF-004')).toBe(true);

    const exactSku = rankProductsForQuery(SAMPLE_CATALOG, 'OFF-002', 4);
    expect(exactSku.matches[0]?.item.sku).toBe('OFF-002');
    expect(exactSku.matches[0]?.strategy).toBe('exact');
  });
});
