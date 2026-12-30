/**
 * Multi-stage bilingual (Arabic + English) product search, normalization,
 * extensible synonym expansion, category/description matching, and relevance ranking.
 */

export type SearchStrategy = 'exact' | 'normalized' | 'synonym' | 'category' | 'hybrid' | 'none';

export interface SearchableProductInput {
  id: string;
  sku: string;
  barcode?: string | null;
  slug: string;
  nameEn: string;
  nameAr: string;
  shortDescEn?: string | null;
  shortDescAr?: string | null;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  brandName?: string | null;
  categoryNameEn?: string | null;
  categoryNameAr?: string | null;
  categorySlug?: string | null;
  subcategoryNameEn?: string | null;
  subcategoryNameAr?: string | null;
  soldCount?: number;
  inStock?: boolean;
}

export interface RankedProductMatch<T extends SearchableProductInput> {
  item: T;
  score: number;
  strategy: Exclude<SearchStrategy, 'none'>;
  matchedGroups: number;
}

export interface SearchMatchDiagnostics {
  normalizedQuery: string;
  intentTerms: string[];
  strategyUsed: SearchStrategy;
  matchesByStrategy: Record<Exclude<SearchStrategy, 'none'>, number>;
}

const STOPWORDS = new Set([
  // Arabic conversational fillers
  'ابحث',
  'أبحث',
  'عن',
  'اريد',
  'أريد',
  'ابغى',
  'أبغى',
  'احتاج',
  'أحتاج',
  'عندكم',
  'عندك',
  'لديكم',
  'يوجد',
  'متوفر',
  'متوفرة',
  'متوفره',
  'هل',
  'في',
  'من',
  'الى',
  'إلى',
  'على',
  'اعرض',
  'اعرضلي',
  'وريني',
  'عطني',
  'أعطني',
  'ممكن',
  'لو',
  'سمحت',
  'منتج',
  'منتجات',
  'بضاعة',
  'بضاعه',
  'اسعار',
  'أسعار',
  'سعر',
  'تفاصيل',
  'حاليا',
  'حالياً',
  // English conversational fillers
  'i',
  'im',
  'am',
  'looking',
  'for',
  'want',
  'need',
  'find',
  'search',
  'show',
  'me',
  'list',
  'available',
  'products',
  'product',
  'items',
  'item',
  'any',
  'some',
  'please',
  'do',
  'you',
  'have',
  'in',
  'stock',
  'the',
  'a',
  'an',
  'of',
]);

/**
 * Extensible bidirectional synonym clusters (normalized forms).
 * Add new domain clusters here without changing search logic.
 */
export const SYNONYM_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  [
    'قلم',
    'اقلام',
    'اقلام حبر',
    'اقلام جاف',
    'اقلام رصاص',
    'اقلام تخطيط',
    'حبر',
    'جاف',
    'رصاص',
    'تخطيط',
    'ماركر',
    'ماركرات',
    'pen',
    'pens',
    'ballpoint',
    'ballpoint pen',
    'ballpoint pens',
    'pencil',
    'pencils',
    'marker',
    'markers',
  ],
  [
    'دفتر',
    'دفاتر',
    'دفتر سلك',
    'دفاتر سلك',
    'كراسة',
    'كراسه',
    'كراسات',
    'مفكرة',
    'مفكره',
    'مفكرات',
    'سجل',
    'سجلات',
    'notebook',
    'notebooks',
    'spiral',
    'spiral notebook',
    'spiral notebooks',
    'exercise book',
    'exercise books',
    'notepad',
  ],
  [
    'ورق',
    'اوراق',
    'ورق تصوير',
    'ورق طباعه',
    'رزمه',
    'رزم',
    'a4',
    'paper',
    'papers',
    'copy paper',
    'a4 copy paper',
    'printing paper',
  ],
  [
    'دباسه',
    'دباسات',
    'دبوس',
    'دبابيس',
    'خرامه',
    'stapler',
    'staplers',
    'office stapler',
    'staple',
    'staples',
    '24/6',
  ],
  [
    'لاصق',
    'شريط لاصق',
    'تيب',
    'لصق',
    'تغليف',
    'tape',
    'adhesive',
    'adhesive tape',
    'transparent tape',
    'sticky tape',
  ],
  [
    'قرطاسيه',
    'مكتبيه',
    'ادوات مكتبيه',
    'مكتبه',
    'لوازم مكتبيه',
    'stationery',
    'office',
    'office supplies',
  ],
];

export function normalizeSearchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Arabic diacritics + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[,،.؛;!?؟()[\]{}"'`~@#$%^&*_+=<>|\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripArabicAffixes(token: string): string {
  let t = token;
  if (t.length > 3 && t.startsWith('ال')) t = t.slice(2);
  if (t.length > 4 && t.endsWith('ات')) t = t.slice(0, -2);
  if (t.length > 3 && t.endsWith('ه')) t = t.slice(0, -1);
  return t;
}

/**
 * Splits a multi-product query (e.g. "أبحث عن أقلام ودفاتر" or "pens and notebooks")
 * into clean intent phrases.
 */
export function extractSearchIntents(rawQuery: string): string[] {
  const preNormalized = rawQuery
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  if (!preNormalized.trim()) return [];

  // Split on explicit conjunctions and list separators first
  const segments = preNormalized
    .split(/\s+(?:و|او|and|or)\s+|\s*[/+&،,;؛]\s*/i)
    .map((seg) => normalizeSearchText(seg))
    .filter(Boolean);

  const intents: string[] = [];
  for (const seg of segments) {
    const tokens = seg.split(' ').filter(Boolean);
    const cleanedTokens: string[] = [];

    for (let i = 0; i < tokens.length; i += 1) {
      let tok = tokens[i];
      // Handle attached Arabic "و" conjunction on non-initial tokens or after filler (e.g. "أقلام ودفاتر")
      if (tok.length > 3 && tok.startsWith('و') && !STOPWORDS.has(tok)) {
        const withoutWa = tok.slice(1);
        if (cleanedTokens.length > 0 && !STOPWORDS.has(withoutWa)) {
          if (cleanedTokens.length > 0) {
            intents.push(cleanedTokens.join(' '));
            cleanedTokens.length = 0;
          }
          tok = withoutWa;
        }
      }
      if (!STOPWORDS.has(tok)) {
        cleanedTokens.push(tok);
      }
    }

    if (cleanedTokens.length > 0) {
      intents.push(cleanedTokens.join(' '));
    }
  }

  // Deduplicate while preserving order
  return Array.from(new Set(intents));
}

function findSynonymExpansions(phrase: string): string[] {
  const tokens = phrase.split(' ').filter(Boolean);
  const expansions = new Set<string>([phrase]);

  for (const group of SYNONYM_GROUPS) {
    const normalizedGroup = group.map(normalizeSearchText);
    const groupSet = new Set(normalizedGroup);
    const groupStems = new Set(normalizedGroup.map(stripArabicAffixes));

    const phraseMatches =
      groupSet.has(phrase) ||
      tokens.some((tok) => groupSet.has(tok) || groupStems.has(stripArabicAffixes(tok)));

    if (phraseMatches) {
      for (const term of normalizedGroup) {
        expansions.add(term);
      }
    }
  }

  return Array.from(expansions);
}

function bigrams(s: string): Set<string> {
  const out = new Set<string>();
  const clean = s.replace(/\s+/g, '');
  if (clean.length < 2) return out;
  for (let i = 0; i < clean.length - 1; i += 1) {
    out.add(clean.slice(i, i + 2));
  }
  return out;
}

function diceSimilarity(a: string, b: string): number {
  const ba = bigrams(a);
  const bb = bigrams(b);
  if (!ba.size || !bb.size) return 0;
  let overlap = 0;
  for (const g of ba) {
    if (bb.has(g)) overlap += 1;
  }
  return (2 * overlap) / (ba.size + bb.size);
}

function scoreSingleIntent(
  product: SearchableProductInput,
  intentPhrase: string,
  rawQueryNorm: string,
): { score: number; strategy: Exclude<SearchStrategy, 'none'> } | null {
  const skuNorm = normalizeSearchText(product.sku);
  const barcodeNorm = normalizeSearchText(product.barcode ?? '');
  const slugNorm = normalizeSearchText(product.slug);
  const nameEnNorm = normalizeSearchText(product.nameEn);
  const nameArNorm = normalizeSearchText(product.nameAr);
  const combinedNames = `${nameArNorm} ${nameEnNorm}`.trim();

  const catNorm = normalizeSearchText(
    `${product.categoryNameAr ?? ''} ${product.categoryNameEn ?? ''} ${product.categorySlug ?? ''} ${product.subcategoryNameAr ?? ''} ${product.subcategoryNameEn ?? ''}`,
  );
  const descNorm = normalizeSearchText(
    `${product.shortDescAr ?? ''} ${product.shortDescEn ?? ''} ${product.descriptionAr ?? ''} ${product.descriptionEn ?? ''} ${product.brandName ?? ''}`,
  );

  // Stage A — Exact SKU / barcode / slug / exact product name
  if (
    skuNorm === rawQueryNorm ||
    skuNorm === intentPhrase ||
    (barcodeNorm && (barcodeNorm === rawQueryNorm || barcodeNorm === intentPhrase)) ||
    slugNorm === rawQueryNorm ||
    nameArNorm === rawQueryNorm ||
    nameEnNorm === rawQueryNorm ||
    nameArNorm === intentPhrase ||
    nameEnNorm === intentPhrase
  ) {
    return { score: 1000, strategy: 'exact' };
  }

  // Stage B — Normalized name match (phrase or all tokens in product name)
  const intentTokens = intentPhrase.split(' ').filter(Boolean);
  if (
    nameArNorm.includes(intentPhrase) ||
    nameEnNorm.includes(intentPhrase) ||
    skuNorm.includes(intentPhrase) ||
    (intentTokens.length > 0 && intentTokens.every((t) => combinedNames.includes(t)))
  ) {
    return { score: 650, strategy: 'normalized' };
  }

  // Also check stemmed token match in product name
  const nameTokens = combinedNames.split(' ').filter(Boolean);
  const nameStems = new Set(nameTokens.map(stripArabicAffixes));
  if (
    intentTokens.length > 0 &&
    intentTokens.every((t) => {
      const stem = stripArabicAffixes(t);
      return nameStems.has(stem) || nameTokens.some((nt) => nt.includes(stem) && stem.length >= 3);
    })
  ) {
    return { score: 580, strategy: 'normalized' };
  }

  // Stage C — Synonym & bilingual expansion against product names
  const synonyms = findSynonymExpansions(intentPhrase);
  let bestSynonymBonus = -1;
  for (const syn of synonyms) {
    if (syn === intentPhrase) continue;
    if (nameArNorm.includes(syn) || nameEnNorm.includes(syn)) {
      const tokenMatches = intentTokens.filter((t) => {
        const stem = stripArabicAffixes(t);
        return combinedNames.includes(t) || (stem.length >= 2 && combinedNames.includes(stem));
      }).length;
      const bonus = tokenMatches * 35 + (syn.includes(' ') && intentPhrase.includes(' ') ? 25 : 0);
      if (bonus > bestSynonymBonus) bestSynonymBonus = bonus;
    }
  }
  if (bestSynonymBonus >= 0) {
    return { score: 420 + bestSynonymBonus, strategy: 'synonym' };
  }

  // Stage D — Category & subcategory match (direct or via synonyms)
  if (
    catNorm.includes(intentPhrase) ||
    synonyms.some((syn) => syn.length >= 3 && catNorm.includes(syn))
  ) {
    return { score: 260, strategy: 'category' };
  }

  // Stage E — Lightweight hybrid (description + fuzzy similarity)
  if (
    descNorm.includes(intentPhrase) ||
    synonyms.some((syn) => syn.length >= 3 && descNorm.includes(syn))
  ) {
    return { score: 170, strategy: 'hybrid' };
  }

  // Fuzzy bigram check against individual name words for minor typos
  let bestSim = 0;
  for (const it of intentTokens) {
    if (it.length < 3) continue;
    for (const nt of nameTokens) {
      if (nt.length < 3) continue;
      const sim = diceSimilarity(it, nt);
      if (sim > bestSim) bestSim = sim;
    }
  }
  if (bestSim >= 0.62) {
    return { score: Math.round(100 + bestSim * 80), strategy: 'hybrid' };
  }

  return null;
}

export function rankProductsForQuery<T extends SearchableProductInput>(
  products: T[],
  rawQuery: string,
  limit: number,
): { matches: Array<RankedProductMatch<T>>; diagnostics: SearchMatchDiagnostics } {
  const normalizedQuery = normalizeSearchText(rawQuery);
  const intentTerms = extractSearchIntents(rawQuery);
  const matchesByStrategy: Record<Exclude<SearchStrategy, 'none'>, number> = {
    exact: 0,
    normalized: 0,
    synonym: 0,
    category: 0,
    hybrid: 0,
  };

  if (!intentTerms.length) {
    return {
      matches: [],
      diagnostics: {
        normalizedQuery,
        intentTerms: [],
        strategyUsed: 'none',
        matchesByStrategy,
      },
    };
  }

  // Score each intent separately so multi-product queries ("أقلام ودفاتر") surface top items from EACH group.
  const perIntentTop: Array<Array<RankedProductMatch<T>>> = intentTerms.map((term) => {
    const scored: Array<RankedProductMatch<T>> = [];
    for (const item of products) {
      const hit = scoreSingleIntent(item, term, normalizedQuery);
      if (hit) {
        scored.push({
          item,
          score: hit.score + (item.inStock ? 20 : 0),
          strategy: hit.strategy,
          matchedGroups: 1,
        });
      }
    }
    scored.sort((a, b) => b.score - a.score || (b.item.soldCount ?? 0) - (a.item.soldCount ?? 0));
    return scored;
  });

  // Interleave top matches across intent groups so every requested product type is represented.
  const merged = new Map<string, RankedProductMatch<T>>();
  const maxPerGroup = Math.max(...perIntentTop.map((g) => g.length), 0);
  for (let rankIdx = 0; rankIdx < maxPerGroup; rankIdx += 1) {
    for (const group of perIntentTop) {
      const candidate = group[rankIdx];
      if (!candidate) continue;
      const existing = merged.get(candidate.item.id);
      if (existing) {
        existing.score += candidate.score;
        existing.matchedGroups += 1;
      } else {
        merged.set(candidate.item.id, { ...candidate });
      }
    }
  }

  const finalMatches = Array.from(merged.values()).slice(0, limit);
  for (const m of finalMatches) {
    matchesByStrategy[m.strategy] += 1;
  }

  const strategyPriority: Array<Exclude<SearchStrategy, 'none'>> = [
    'exact',
    'normalized',
    'synonym',
    'category',
    'hybrid',
  ];
  const strategyUsed: SearchStrategy =
    strategyPriority.find((s) => matchesByStrategy[s] > 0) ?? 'none';

  return {
    matches: finalMatches,
    diagnostics: {
      normalizedQuery,
      intentTerms,
      strategyUsed,
      matchesByStrategy,
    },
  };
}
