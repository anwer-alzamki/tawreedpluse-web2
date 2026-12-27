import { Injectable } from '@nestjs/common';
import { Prisma, ProductType } from '@prisma/client';
import { pick } from '../../common/decorators';
import { money } from '../../common/utils/money';
import { PrismaService } from '../../database/prisma.service';
import { hexColorOf, shadeNameOf } from '../products/beauty-studio';
import { listPrice, unitPrice } from '../products/pricing';
import { PUBLIC_CARD_SELECT, ProductsPublicService, VISIBLE } from '../products/products-public.service';
import { productText } from './ai-assistant.text';
import { AI_LIMITS, MAKEUP_TYPES, SKINCARE_TYPES, type AiLang, type CandidateCriteria } from './ai-assistant.types';

/** Public card fields plus the verified texts the assistant may quote. Never cost or supplier fields. */
export const CANDIDATE_SELECT = {
  ...PUBLIC_CARD_SELECT,
  soldCount: true,
  howToUseEn: true,
  howToUseAr: true,
  applicationInstructionsEn: true,
  applicationInstructionsAr: true,
  ingredientsEn: true,
  ingredientsAr: true,
} satisfies Prisma.ProductSelect;

export type CandidateRow = Prisma.ProductGetPayload<{ select: typeof CANDIDATE_SELECT }>;
type VariantRow = CandidateRow['variants'][number];

const available = (q: { stockQuantity: number; reservedQuantity: number }) => Math.max(0, q.stockQuantity - q.reservedQuantity);

export interface CandidateVariant {
  ref: string;
  row: VariantRow;
  inStock: boolean;
}

export interface Candidate {
  ref: string;
  row: CandidateRow;
  inStock: boolean;
  variants: CandidateVariant[];
}

/**
 * The closed set of products the model may recommend in one request. Products and shades are
 * addressed by short references (P1, P1V2) so the model never handles, or invents, database ids;
 * every reference it returns is resolved through `resolve`.
 */
export class CandidateSet {
  private readonly byRef = new Map<string, Candidate>();
  private readonly variantByRef = new Map<string, { candidate: Candidate; variant: CandidateVariant }>();

  constructor(
    readonly items: Candidate[],
    readonly currency: string,
    readonly includeUnavailable: boolean,
  ) {
    for (const c of items) {
      this.byRef.set(c.ref, c);
      for (const v of c.variants) this.variantByRef.set(v.ref, { candidate: c, variant: v });
    }
  }

  get isEmpty() {
    return this.items.length === 0;
  }

  /** Validated lookup: unknown refs, a shade of another product, or unavailable items resolve to null. */
  resolve(ref: string, variantRef: string | null): { candidate: Candidate; variant: CandidateVariant | null } | null {
    const candidate = this.byRef.get(ref.trim().toUpperCase());
    if (!candidate) return null;
    if (!this.includeUnavailable && !candidate.inStock) return null;
    if (!variantRef) return { candidate, variant: null };
    const hit = this.variantByRef.get(variantRef.trim().toUpperCase());
    if (!hit || hit.candidate !== candidate) return null;
    if (!this.includeUnavailable && !hit.variant.inStock) return null;
    return { candidate, variant: hit.variant };
  }

  /** Every customer price (finalPrice, list price, discount) that the model was shown, as "0.00" strings. */
  knownPrices(): Set<string> {
    const prices = new Set<string>();
    for (const c of this.items) {
      prices.add(money(listPrice(c.row)));
      if (c.row.discountPriceYER) prices.add(money(c.row.discountPriceYER));
      prices.add(money(unitPrice(c.row)));
      for (const v of c.variants) prices.add(money(unitPrice(c.row, v.row)));
    }
    return prices;
  }

  /** Serializes a single grounded candidate for prompts or tool responses. */
  toPromptItem(c: Candidate, lang: AiLang, inCartIds?: ReadonlySet<string>, maxPrice?: number) {
    const p = c.row;
    const price = money(unitPrice(p));
    const lowestNum = lowestPriceOf(c);
    return {
      ref: c.ref,
      name: pick(lang, p.nameEn, p.nameAr),
      brand: p.brand?.name ?? undefined,
      category: pick(lang, p.category.nameEn, p.category.nameAr),
      type: p.productType ?? undefined,
      finish: p.finish ?? undefined,
      texture: p.texture ?? undefined,
      price: `${price} ${this.currency}`,
      ...(p.discountPriceYER ? { regularPrice: `${money(listPrice(p))} ${this.currency}`, onSale: true } : {}),
      ...(maxPrice !== undefined ? { withinBudget: lowestNum <= maxPrice } : {}),
      inStock: c.inStock,
      ...(inCartIds?.has(p.id) ? { inCart: true } : {}),
      summary: productText(pick(lang, p.shortDescEn, p.shortDescAr)),
      howToUse: productText(pick(lang, p.howToUseEn, p.howToUseAr) ?? pick(lang, p.applicationInstructionsEn, p.applicationInstructionsAr)),
      ingredients: productText(pick(lang, p.ingredientsEn, p.ingredientsAr)),
      ...(c.variants.length
        ? {
            options: c.variants.map((v) => {
              const vPrice = money(unitPrice(p, v.row));
              return {
                ref: v.ref,
                name: shadeNameOf(v.row, lang) ?? pick(lang, v.row.titleEn, v.row.titleAr),
                kind: v.row.type,
                hex: hexColorOf(v.row) ?? undefined,
                finish: v.row.finish ?? undefined,
                ...(vPrice !== price ? { price: `${vPrice} ${this.currency}` } : {}),
                inStock: v.inStock,
              };
            }),
          }
        : {}),
    };
  }

  /** Compact, language-specific catalogue context for the prompt. */
  toPromptData(lang: AiLang, inCartIds?: ReadonlySet<string>, maxPrice?: number) {
    return this.items.map((c) => this.toPromptItem(c, lang, inCartIds, maxPrice));
  }

  /** Registers additional tool-discovered candidates with unique refs so they validate cleanly in finalize(). */
  merge(extra: Candidate[]): Candidate[] {
    const byId = new Map(this.items.map((item) => [item.row.id, item]));
    const resolved: Candidate[] = [];
    for (const c of extra) {
      const existing = byId.get(c.row.id);
      if (existing) {
        resolved.push(existing);
        continue;
      }
      const index = this.items.length + 1;
      const added: Candidate = {
        ...c,
        ref: `P${index}`,
        variants: c.variants.map((v, j) => ({ ...v, ref: `P${index}V${j + 1}` })),
      };
      this.items.push(added);
      this.byRef.set(added.ref, added);
      for (const v of added.variants) this.variantByRef.set(v.ref, { candidate: added, variant: v });
      byId.set(added.row.id, added);
      resolved.push(added);
    }
    return resolved;
  }
}

@Injectable()
export class AiAssistantProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsPublicService,
  ) {}

  /**
   * Reads visible products (ACTIVE, not deleted, active category) that match the criteria and ranks
   * them. Nothing is returned when the criteria are empty: unrelated popular products are never
   * offered as a substitute for relevance.
   */
  async findCandidates(criteria: CandidateCriteria, limit: number = AI_LIMITS.candidateLimit): Promise<CandidateSet> {
    const currency = await this.products.currency();
    const scope = this.scope(criteria);
    if (!scope) return new CandidateSet([], currency, criteria.includeUnavailable);
    return this.queryCandidates(scope, criteria, limit, currency);
  }

  /** Widens search to the broader category group (makeup/skincare) or top-selling catalog items when exact search returns nothing. */
  async findFallbackCandidates(criteria: CandidateCriteria, limit: number = AI_LIMITS.candidateLimit): Promise<CandidateSet> {
    const currency = await this.products.currency();
    const groupScope = this.groupScope(criteria);
    if (groupScope) {
      const groupSet = await this.queryCandidates(groupScope, criteria, limit, currency);
      if (!groupSet.isEmpty) return groupSet;
    }
    const allTypesScope: Prisma.ProductWhereInput = {
      OR: [{ productType: { in: Object.values(ProductType) } }, { productType: null }],
    };
    return this.queryCandidates(allTypesScope, criteria, limit, currency);
  }

  private async queryCandidates(
    scope: Prisma.ProductWhereInput,
    criteria: CandidateCriteria,
    limit: number,
    currency: string,
  ): Promise<CandidateSet> {
    const excluded = new Set(criteria.excludeProductIds ?? []);
    const where: Prisma.ProductWhereInput = excluded.size ? { AND: [VISIBLE, scope, { id: { notIn: [...excluded] } }] } : { AND: [VISIBLE, scope] };
    const rows = await this.prisma.product.findMany({
      where,
      select: CANDIDATE_SELECT,
      orderBy: [{ soldCount: 'desc' }, { createdAt: 'desc' }],
      take: AI_LIMITS.candidateScan,
    });

    const scored = rows
      .filter((row) => !excluded.has(row.id))
      .map((row) => this.toCandidate(row, criteria))
      .filter((c) => criteria.includeUnavailable || c.inStock)
      .map((c) => ({ c, score: this.score(c, criteria) }))
      .sort((a, b) => b.score - a.score || b.c.row.soldCount - a.c.row.soldCount);

    const picked = diversify(scored.map((s) => s.c), limit);
    picked.forEach((c, i) => {
      c.ref = `P${i + 1}`;
      c.variants.forEach((v, j) => (v.ref = `P${i + 1}V${j + 1}`));
    });
    return new CandidateSet(picked, currency, criteria.includeUnavailable);
  }

  private groupScope(c: CandidateCriteria): Prisma.ProductWhereInput | null {
    const hasMakeup = c.productTypes.some((t) => MAKEUP_TYPES.includes(t));
    const hasSkincare = c.productTypes.some((t) => SKINCARE_TYPES.includes(t));
    const types = hasMakeup && hasSkincare ? [...MAKEUP_TYPES, ...SKINCARE_TYPES] : hasMakeup ? MAKEUP_TYPES : hasSkincare ? SKINCARE_TYPES : [];
    return types.length ? { productType: { in: types } } : null;
  }

  /** Customer-facing product card (same shape as GET /products) with the actual price, currency and images. */
  toCard(candidate: Candidate, lang: AiLang) {
    return this.products.toCard(candidate.row, lang);
  }

  private scope(c: CandidateCriteria): Prisma.ProductWhereInput | null {
    const or: Prisma.ProductWhereInput[] = [];
    if (c.productTypes.length) or.push({ productType: { in: c.productTypes } });
    if (c.accessories) {
      or.push({ productType: ProductType.OTHER });
      for (const word of ['accessor', 'tool', 'brush', 'اكسسوار', 'أدوات', 'فرش']) {
        or.push({ category: { nameEn: { contains: word, mode: 'insensitive' } } }, { category: { nameAr: { contains: word } } });
      }
    }
    // Free-text words widen the search when nothing more specific was asked for, or when comparing items by name.
    if (!or.length || c.widenWithKeywords) {
      for (const k of c.keywords) {
        or.push(
          { nameEn: { contains: k, mode: 'insensitive' } },
          { nameAr: { contains: k } },
          { brand: { name: { contains: k, mode: 'insensitive' } } },
          { category: { nameEn: { contains: k, mode: 'insensitive' } } },
          { category: { nameAr: { contains: k } } },
        );
      }
    }
    if (!or.length && c.maxPrice !== undefined) {
      or.push({ productType: { in: Object.values(ProductType) } }, { productType: null });
    }
    return or.length ? { OR: or } : null;
  }

  private toCandidate(row: CandidateRow, c: CandidateCriteria): Candidate {
    const variants = row.variants
      .map((v) => ({ ref: '', row: v, inStock: available(v) > 0 }))
      .filter((v) => c.includeUnavailable || v.inStock)
      // Shades in the preferred finish first, then in-stock, then catalogue order.
      .sort((a, b) => Number(isPreferred(b.row.finish, c)) - Number(isPreferred(a.row.finish, c)) || Number(b.inStock) - Number(a.inStock))
      .slice(0, AI_LIMITS.variantsPerProduct);
    const inStock = row.variants.length ? row.variants.some((v) => available(v) > 0) : available(row) > 0;
    return { ref: '', row, inStock, variants };
  }

  private score(cand: Candidate, c: CandidateCriteria): number {
    const p = cand.row;
    let score = 0;
    if (p.productType && c.productTypes.includes(p.productType)) score += 10;
    if (isPreferred(p.finish, c) || cand.variants.some((v) => isPreferred(v.row.finish, c))) score += 3;
    const haystack = `${p.nameEn} ${p.nameAr} ${p.shortDescEn ?? ''} ${p.shortDescAr ?? ''} ${p.brand?.name ?? ''}`.toLowerCase();
    score += c.keywords.filter((k) => haystack.includes(k.toLowerCase())).length * 2;
    if (c.maxPrice !== undefined && c.maxPrice > 0) {
      const price = lowestPriceOf(cand);
      if (price <= c.maxPrice) {
        score += 12;
      } else {
        // Rank closer over-budget alternatives ahead of significantly more expensive ones.
        const overRatio = (price - c.maxPrice) / c.maxPrice;
        score -= Math.min(8, Math.round(overRatio * 6 * 10) / 10);
      }
    }
    if (cand.inStock) score += 1;
    if (p.isBestSeller) score += 0.5;
    return score;
  }
}

const isPreferred = (finish: string | null, c: CandidateCriteria) => !!finish && c.finishes.includes(finish as never);

function lowestPriceOf(cand: Candidate): number {
  const base = unitPrice(cand.row).toNumber();
  if (!cand.variants.length) return base;
  return Math.min(...cand.variants.map((v) => unitPrice(cand.row, v.row).toNumber()));
}

/**
 * Keeps the ranking but interleaves product types, so a "full makeup look" request gets
 * foundation, blush and lipstick candidates instead of ten lipsticks.
 */
export function diversify(ranked: Candidate[], limit: number): Candidate[] {
  const queues = new Map<string, Candidate[]>();
  for (const c of ranked) {
    const key = c.row.productType ?? 'NONE';
    if (!queues.has(key)) queues.set(key, []);
    queues.get(key)!.push(c);
  }
  const out: Candidate[] = [];
  while (out.length < limit && [...queues.values()].some((q) => q.length)) {
    for (const q of queues.values()) {
      const next = q.shift();
      if (next) out.push(next);
      if (out.length >= limit) break;
    }
  }
  return out;
}
