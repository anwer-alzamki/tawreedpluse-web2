import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProductType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { CacheService } from '../../common/cache/cache.service';
import { CartService } from '../cart/cart.service';
import { AiAssistantProductService, type Candidate, type CandidateSet } from './ai-assistant-product.service';
import type { AiChatDto, AiRecommendationsDto } from './ai-assistant.dto';
import { aiError, secondsUntilUtcMidnight } from './ai-assistant.errors';
import { buildMessages, historyTurn, InvalidModelReplyError, parseModelReply, PROMPT_VERSION } from './ai-assistant.prompt';
import {
  cleanText,
  containsMedicalClaim,
  criteriaFromText,
  detectLanguage,
  isCartAnalysisQuery,
  isComparisonQuery,
  isMedicalTopic,
  looksLikePromptInjection,
  SAFE_MEDICAL_ANSWER,
  SAFETY_NOTICE,
  scrubPersonalData,
  stripLinks,
  stripPiiMarkers,
  toLatinDigits,
  truncate,
} from './ai-assistant.text';
import {
  AI_LIMITS,
  AI_PRODUCT_TYPE_FILTERS,
  COMPLEMENTARY_TYPES,
  MAKEUP_TYPES,
  SKINCARE_TYPES,
  type AiErrorCode,
  type AiLang,
  type AiProductTypeFilter,
  type CandidateCriteria,
  type ConversationState,
  type ModelReply,
  type PromptCartContext,
} from './ai-assistant.types';
import { AiProviderError, CloudflareAiClient, type AiProviderErrorKind, type ChatCompletionMessage } from './cloudflare-ai.client';
import { GeminiAiClient, type AiToolDefinition, type AiToolExecutor } from './gemini-ai.client';

export const QUOTA_FLAG_KEY = 'ai:quota-exhausted';
export const GEMINI_QUOTA_FLAG_KEY = 'ai:quota-exhausted:gemini';
const ALLOWED_TYPE_FILTER_SET = new Set<string>(AI_PRODUCT_TYPE_FILTERS);

export const AI_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    name: 'get_anonymized_cart_details',
    description:
      'Returns the authenticated customer shopping cart items, quantities, unit/line prices, and financial totals (subtotal, shippingFee, taxAmount, total) with zero PII.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'search_store_products',
    description:
      'Searches visible SHELY store products by keywords, category/type, finish, or maxPrice and returns grounded product refs, prices, stock, and shade options.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Optional beauty search text, brand, shade, or product goal (never include PII).' },
        productTypes: {
          type: 'ARRAY',
          description: 'Optional ProductType or group filters such as LIPSTICK, BLUSH, FOUNDATION, MAKEUP, SKINCARE, ACCESSORIES.',
          items: { type: 'STRING' },
        },
        maxPrice: { type: 'NUMBER', description: 'Optional maximum budget ceiling in the store currency.' },
        includeUnavailable: { type: 'BOOLEAN', description: 'Include out-of-stock products only for availability checks or comparisons.' },
        excludeInCart: { type: 'BOOLEAN', description: 'Exclude products already in the cart (true when cross-selling).' },
      },
    },
  },
];
const conversationKey = (customerId: string, conversationId: string) => `ai:conv:${customerId}:${conversationId}`;

const PROVIDER_ERROR: Record<AiProviderErrorKind, AiErrorCode> = {
  timeout: 'AI_TIMEOUT',
  quota: 'AI_QUOTA_EXHAUSTED',
  rate_limited: 'AI_UNAVAILABLE',
  auth: 'AI_UNAVAILABLE',
  unavailable: 'AI_UNAVAILABLE',
  bad_response: 'AI_INVALID_RESPONSE',
};

const DEFAULT_REASON: Record<AiLang, string> = { en: 'Matches what you asked for.', ar: 'يناسب طلبكِ.' };
const PRICE_IN_APP: Record<AiLang, string> = { en: '(see the price in the app)', ar: '(السعر موضّح في التطبيق)' };
const NO_MATCH: Record<AiLang, { answer: string; followUp: string }> = {
  en: {
    answer: "I couldn't find available SHELY products that match this request right now.",
    followUp: 'Would you like to try a different product type, finish or goal?',
  },
  ar: {
    answer: 'لم أجد حالياً منتجات متوفرة في SHELY تناسب هذا الطلب.',
    followUp: 'هل تودّين تجربة نوع منتج أو لمسة نهائية أو هدف مختلف؟',
  },
};
const EMPTY_CART: Record<AiLang, { answer: string; followUp: string }> = {
  en: {
    answer: 'Your shopping cart is currently empty, so there are no items to analyze yet.',
    followUp: 'What makeup or skincare products are you looking for today?',
  },
  ar: {
    answer: 'سلة التسوق فارغة حالياً، لذا لا توجد منتجات لتحليلها بعد.',
    followUp: 'ما منتجات المكياج أو العناية بالبشرة التي تبحثين عنها اليوم؟',
  },
};

export interface AiRecommendationView {
  productId: string;
  variantId: string | null;
  reason: string;
  product: ReturnType<AiAssistantProductService['toCard']>;
  variant: ReturnType<AiAssistantProductService['toCard']>['variants'][number] | null;
}

export interface AiAssistantReply {
  conversationId: string | null;
  language: AiLang;
  answer: string;
  recommendations: AiRecommendationView[];
  followUpQuestion: string | null;
  safetyNotice: string | null;
}

interface LoadedCartContext {
  productIds: Set<string>;
  productTypes: ProductType[];
  prices: Set<string>;
  prompt: PromptCartContext | null;
}

interface ReplyOptions {
  maxRecommendations: number;
  excludedProductIds: Set<string>;
  knownCartPrices: Set<string>;
  isCartAnalysis: boolean;
  isComparison: boolean;
  isFallbackAlternative?: boolean;
  maxBudget?: number;
  cartPrompt?: PromptCartContext | null;
}

@Injectable()
export class AiAssistantService {
  private readonly logger = new Logger('AiAssistant');

  constructor(
    private readonly client: CloudflareAiClient,
    private readonly products: AiAssistantProductService,
    private readonly cache: CacheService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly cart?: CartService,
    @Optional() private readonly gemini?: GeminiAiClient,
  ) {}

  async chat(customerId: string, dto: AiChatDto, appLang: AiLang): Promise<AiAssistantReply> {
    const started = Date.now();
    const message = scrubPersonalData(cleanText(dto.message, AI_LIMITS.messageMaxChars));
    if (!message) throw new BadRequestException('Message is empty');
    const lang = detectLanguage(message, dto.language ?? appLang);
    if (!this.isFallbackAllowed) {
      await this.ensureAvailable(lang);
    }

    const [{ id: conversationId, state }, cartCtx] = await Promise.all([
      this.loadConversation(customerId, dto.conversationId ?? null),
      this.loadCartContext(customerId, lang),
    ]);

    const cartIntent = isCartAnalysisQuery(message);
    const compareIntent = isComparisonQuery(message);
    const criteria = this.buildChatCriteria(message, state, cartCtx, cartIntent, compareIntent);
    const medical = isMedicalTopic(message);
    let candidates = await this.products.findCandidates(criteria);
    let broadenedToAlternatives = false;

    const hasSearchConstraint = criteria.productTypes.length > 0 || criteria.accessories || criteria.maxPrice !== undefined;
    if (candidates.isEmpty && !cartIntent && !criteria.includeUnavailable && hasSearchConstraint) {
      candidates = await this.products.findFallbackCandidates(criteria);
      broadenedToAlternatives = !candidates.isEmpty;
    }

    const promptCandidates = candidates.toPromptData(lang, cartCtx.productIds, criteria.maxPrice);
    const anyWithinBudget = criteria.maxPrice !== undefined ? promptCandidates.some((c) => c.withinBudget === true) : true;
    const isFallbackAlternative =
      !candidates.isEmpty &&
      (broadenedToAlternatives || (criteria.maxPrice !== undefined && !anyWithinBudget));

    const opts: ReplyOptions = {
      maxRecommendations: cartIntent && !compareIntent ? AI_LIMITS.crossSellRecommendations : AI_LIMITS.maxRecommendations,
      excludedProductIds: cartCtx.productIds,
      knownCartPrices: cartCtx.prices,
      isCartAnalysis: cartIntent,
      isComparison: compareIntent,
      isFallbackAlternative,
      maxBudget: criteria.maxPrice,
      cartPrompt: cartCtx.prompt,
    };

    const result = await this.executeCompletion(
      () =>
        buildMessages({
          lang,
          candidates: promptCandidates,
          customerMessage: message,
          history: state.turns,
          medicalTopic: medical,
          cart: cartCtx.prompt,
          isCartAnalysis: cartIntent,
          isComparison: compareIntent,
          maxBudget: criteria.maxPrice ?? null,
          currency: candidates.currency,
          isFallbackAlternative,
        }),
      candidates,
      lang,
      medical,
      opts,
      this.createToolExecutor(customerId, lang, candidates, opts),
    );

    const turns = [...state.turns, { role: 'user' as const, content: message }, historyTurn(result.reply.answer, result.reply.followUpQuestion)];
    await this.cache.set(
      conversationKey(customerId, conversationId),
      {
        turns: turns.slice(-AI_LIMITS.historyMaxMessages),
        productTypes: criteria.productTypes,
        accessories: criteria.accessories,
        keywords: criteria.keywords,
      } satisfies ConversationState,
      AI_LIMITS.historyTtlSeconds,
    );

    this.logEvent(
      'chat',
      customerId,
      started,
      {
        lang,
        candidates: candidates.items.length,
        cartItems: cartCtx.productIds.size,
        medical,
        injection: looksLikePromptInjection(message),
        ...result.stats,
      },
      result.model,
    );
    return { conversationId, ...result.reply };
  }

  async recommend(customerId: string, dto: AiRecommendationsDto, appLang: AiLang): Promise<AiAssistantReply> {
    const started = Date.now();
    const goal = scrubPersonalData(cleanText(dto.goal, AI_LIMITS.goalMaxChars));
    if (!goal) throw new BadRequestException('Goal is empty');
    const lang = dto.language ?? detectLanguage(goal, appLang);
    if (!this.isFallbackAllowed) {
      await this.ensureAvailable(lang);
    }

    const cartCtx = await this.loadCartContext(customerId, lang);
    const cartIntent = isCartAnalysisQuery(goal);
    const compareIntent = isComparisonQuery(goal);
    const fromGoal = criteriaFromText(goal);
    const requested = expandProductTypes(dto.productTypes ?? []);

    let productTypes = requested.types.length || requested.accessories ? requested.types : fromGoal.productTypes;
    let accessories = requested.types.length || requested.accessories ? requested.accessories : fromGoal.accessories;

    if (cartIntent && !compareIntent && !productTypes.length && !accessories) {
      if (!cartCtx.productIds.size) {
        this.logEvent('recommendations', customerId, started, { lang, candidates: 0, cartItems: 0, returned: 0, dropped: 0, medical: isMedicalTopic(goal) });
        return {
          conversationId: null,
          language: lang,
          answer: EMPTY_CART[lang].answer,
          recommendations: [],
          followUpQuestion: EMPTY_CART[lang].followUp,
          safetyNotice: null,
        };
      }
      ({ productTypes, accessories } = complementaryCriteria(cartCtx.productTypes));
    }

    const criteria: CandidateCriteria = {
      productTypes,
      accessories,
      finishes: fromGoal.finishes,
      keywords: fromGoal.keywords,
      includeUnavailable: dto.includeUnavailable ?? false,
      ...(fromGoal.maxPrice !== undefined ? { maxPrice: fromGoal.maxPrice } : {}),
      excludeProductIds: cartCtx.productIds.size ? [...cartCtx.productIds] : undefined,
      widenWithKeywords: compareIntent && fromGoal.keywords.length > 0,
    };
    const medical = isMedicalTopic(goal);
    const candidates = await this.products.findCandidates(criteria);

    if (candidates.isEmpty) {
      // Nothing real to recommend: answer without spending model quota.
      this.logEvent('recommendations', customerId, started, { lang, candidates: 0, cartItems: cartCtx.productIds.size, returned: 0, dropped: 0, medical });
      return {
        conversationId: null,
        language: lang,
        answer: NO_MATCH[lang].answer,
        recommendations: [],
        followUpQuestion: NO_MATCH[lang].followUp,
        safetyNotice: medical ? SAFETY_NOTICE[lang] : null,
      };
    }

    const opts: ReplyOptions = {
      maxRecommendations: cartIntent && !compareIntent ? AI_LIMITS.crossSellRecommendations : AI_LIMITS.maxRecommendations,
      excludedProductIds: cartCtx.productIds,
      knownCartPrices: cartCtx.prices,
      isCartAnalysis: cartIntent,
      isComparison: compareIntent,
      maxBudget: criteria.maxPrice,
      cartPrompt: cartCtx.prompt,
    };

    const result = await this.executeCompletion(
      () => {
        const typeList = [...criteria.productTypes, ...(criteria.accessories ? ['ACCESSORIES'] : [])].join(', ');
        const customerMessage =
          lang === 'ar'
            ? `أريد توصيات منتجات لهذا الهدف: ${goal}${typeList ? `\nأنواع المنتجات المطلوبة: ${typeList}` : ''}`
            : `Please recommend products for this goal: ${goal}${typeList ? `\nRequested product types: ${typeList}` : ''}`;
        return buildMessages({
          lang,
          candidates: candidates.toPromptData(lang, cartCtx.productIds, criteria.maxPrice),
          customerMessage,
          skinTone: dto.skinTone ?? null,
          medicalTopic: medical,
          cart: cartCtx.prompt,
          isCartAnalysis: cartIntent,
          isComparison: compareIntent,
          maxBudget: criteria.maxPrice ?? null,
          currency: candidates.currency,
        });
      },
      candidates,
      lang,
      medical,
      opts,
      this.createToolExecutor(customerId, lang, candidates, opts),
    );

    this.logEvent(
      'recommendations',
      customerId,
      started,
      {
        lang,
        candidates: candidates.items.length,
        cartItems: cartCtx.productIds.size,
        medical,
        injection: looksLikePromptInjection(goal),
        ...result.stats,
      },
      result.model,
    );
    return { conversationId: null, ...result.reply };
  }

  // ---------------------------------------------------------------------------

  private buildChatCriteria(
    message: string,
    state: ConversationState,
    cartCtx: LoadedCartContext,
    cartIntent: boolean,
    compareIntent: boolean,
  ): CandidateCriteria {
    const criteria = criteriaFromText(message);
    const hasTypeIntent = criteria.productTypes.length > 0 || criteria.accessories;

    if (cartIntent && !compareIntent && !hasTypeIntent) {
      if (cartCtx.productIds.size > 0) {
        ({ productTypes: criteria.productTypes, accessories: criteria.accessories } = complementaryCriteria(cartCtx.productTypes));
      } else {
        criteria.keywords = [];
      }
    } else if (!hasTypeIntent && !criteria.keywords.length) {
      if (compareIntent && cartCtx.productTypes.length > 0 && !state.productTypes.length && !(state.keywords?.length ?? 0)) {
        criteria.productTypes = cartCtx.productTypes;
      } else {
        // Follow-ups such as "and in matte?" or "compare them" keep the products of the previous turn.
        criteria.productTypes = state.productTypes;
        criteria.accessories = state.accessories;
        criteria.keywords = state.keywords ?? [];
      }
    }

    if (cartIntent && !compareIntent && cartCtx.productIds.size > 0) {
      criteria.excludeProductIds = [...cartCtx.productIds];
    }
    if (cartIntent && compareIntent && cartCtx.productTypes.length > 0) {
      criteria.productTypes = [...new Set([...criteria.productTypes, ...cartCtx.productTypes])];
    }
    if (compareIntent && criteria.keywords.length > 0) {
      criteria.widenWithKeywords = true;
    }
    return criteria;
  }

  private async loadCartContext(customerId: string, lang: AiLang): Promise<LoadedCartContext> {
    if (!this.cart) {
      return { productIds: new Set(), productTypes: [], prices: new Set(), prompt: null };
    }
    const cart = await this.cart.get(customerId, lang);
    const productIds = new Set<string>();
    const productTypes = new Set<ProductType>();
    const prices = new Set<string>();

    const addPrice = (v: string | null | undefined) => {
      if (!v) return;
      const n = Number(v);
      if (Number.isFinite(n)) prices.add(n.toFixed(2));
    };

    addPrice(cart.summary.subtotal);
    addPrice(cart.summary.shippingFee);
    addPrice(cart.summary.taxAmount);
    addPrice(cart.summary.total);
    if (cart.summary.freeShippingThreshold) addPrice(cart.summary.freeShippingThreshold);

    const promptItems = cart.items.slice(0, AI_LIMITS.cartMaxItems).map((item) => ({
      name: item.product.name ?? item.product.nameEn,
      brand: item.product.brand?.name ?? undefined,
      category: item.product.category.name ?? '',
      type: item.product.productType ?? undefined,
      finish: item.product.finish ?? undefined,
      texture: item.product.texture ?? undefined,
      variant: item.variant?.title ?? undefined,
      quantity: item.quantity,
      price: `${item.unitPrice} ${cart.summary.currency}`,
      lineTotal: `${item.lineTotal} ${cart.summary.currency}`,
      inStock: item.available > 0 && item.issue !== 'UNAVAILABLE' && item.issue !== 'OUT_OF_STOCK',
    }));

    for (const item of cart.items) {
      productIds.add(item.product.id);
      if (item.product.productType) productTypes.add(item.product.productType);
      addPrice(item.unitPrice);
      addPrice(item.lineTotal);
      addPrice(item.product.price);
      addPrice(item.product.discountPrice);
      addPrice(item.product.finalPrice);
    }

    return {
      productIds,
      productTypes: [...productTypes],
      prices,
      prompt: cart.items.length
        ? {
            itemCount: cart.summary.itemCount,
            subtotal: `${cart.summary.subtotal} ${cart.summary.currency}`,
            shippingFee: `${cart.summary.shippingFee} ${cart.summary.currency}`,
            taxAmount: `${cart.summary.taxAmount} ${cart.summary.currency}`,
            total: `${cart.summary.total} ${cart.summary.currency}`,
            freeShippingThreshold: cart.summary.freeShippingThreshold ? `${cart.summary.freeShippingThreshold} ${cart.summary.currency}` : null,
            hasIssues: cart.summary.hasIssues,
            currency: cart.summary.currency,
            items: promptItems,
          }
        : null,
    };
  }

  private get isFallbackAllowed(): boolean {
    const configured = this.config?.get<boolean>('ai.fallback');
    if (configured !== undefined) return configured;
    if (process.env.CLOUDFLARE_AI_FALLBACK === 'true') return true;
    if (process.env.CLOUDFLARE_AI_FALLBACK === 'false') return false;
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID !== undefined) {
      return false;
    }
    return true;
  }

  private fallbackReply(candidates: CandidateSet, lang: AiLang, medical: boolean, opts: ReplyOptions) {
    const available = candidates.items.filter((c) => !opts.excludedProductIds.has(c.row.id));

    if (!available.length) {
      const empty = opts.isCartAnalysis && !opts.excludedProductIds.size ? EMPTY_CART[lang] : NO_MATCH[lang];
      return {
        reply: {
          language: lang,
          answer: empty.answer,
          recommendations: [],
          followUpQuestion: empty.followUp,
          safetyNotice: medical ? SAFETY_NOTICE[lang] : null,
        },
        stats: { returned: 0, dropped: 0, claim: false },
      };
    }

    const topCandidates = available.slice(0, Math.min(4, opts.maxRecommendations));
    const recommendations: AiRecommendationView[] = topCandidates.map((c) => this.buildFallbackRecommendation(c, lang, opts.isCartAnalysis));

    const answer = this.buildFallbackAnswer(candidates.items, topCandidates, lang, opts);
    const followUpQuestion = opts.isCartAnalysis
      ? lang === 'ar'
        ? 'هل تودّين إضافة أحد هذه المنتجات المكمّلة إلى سلتكِ؟'
        : 'Would you like to add any of these complementary items to your cart?'
      : lang === 'ar'
        ? 'هل ترغبين في معرفة تفاصيل أكثر عن درجات الألوان أو طريقة الاستخدام؟'
        : 'Would you like more details on shades or application tips?';

    return {
      reply: {
        language: lang,
        answer,
        recommendations,
        followUpQuestion,
        safetyNotice: medical ? SAFETY_NOTICE[lang] : null,
      },
      stats: { returned: recommendations.length, dropped: 0, claim: false },
    };
  }

  private buildFallbackRecommendation(c: Candidate, lang: AiLang, isCartAnalysis: boolean): AiRecommendationView {
    const product = this.products.toCard(c, lang);
    const inStockVariant = c.variants.find((v) => v.inStock) ?? c.variants[0];
    const variantId = inStockVariant?.row.id ?? null;
    const variant = variantId ? (product.variants.find((v) => v.id === variantId) ?? null) : null;

    let reason: string;
    if (isCartAnalysis) {
      reason = lang === 'ar'
        ? `يكمّل روتينكِ مع المنتجات الموجودة في سلتكِ (${product.category.name}).`
        : `Complements the items in your cart from our ${product.category.name} range.`;
    } else {
      reason = lang === 'ar'
        ? variant?.title
          ? `درجة ${variant.title} مناسبة تماماً وبتركيبة فاخرة وثبات عالٍ.`
          : `من أكثر منتجات SHELY طلباً بجودة وتغطية ممتازة.`
        : variant?.title
          ? `Shade ${variant.title} is an ideal pick with a long-lasting, premium finish.`
          : `A SHELY bestseller with exceptional quality and finish.`;
    }

    return { productId: c.row.id, variantId, reason, product, variant };
  }

  private buildFallbackAnswer(allCandidates: Candidate[], picked: Candidate[], lang: AiLang, opts: ReplyOptions): string {
    if (opts.isComparison && allCandidates.length >= 2) {
      const lines = allCandidates.slice(0, 3).map((c) => {
        const card = this.products.toCard(c, lang);
        const details = [card.finalPrice + ' ' + card.currency, card.finish, card.texture].filter(Boolean).join(' • ');
        return `• ${card.name}: ${details}`;
      });
      const header = lang === 'ar' ? 'إليكِ مقارنة سريعة بين المنتجات المتوفرة:' : 'Here is a quick side-by-side comparison:';
      return `${header}\n${lines.join('\n')}`;
    }
    if (opts.isCartAnalysis && picked.length) {
      if (opts.cartPrompt) {
        const totalText = opts.cartPrompt.total ?? opts.cartPrompt.subtotal;
        return lang === 'ar'
          ? `تحتوي سلتكِ حالياً على ${opts.cartPrompt.itemCount} منتج بإجمالي ${totalText}. إليكِ أفضل الخيارات المكمّلة غير الموجودة فيها:`
          : `Your cart currently has ${opts.cartPrompt.itemCount} item(s) with a total of ${totalText}. Here are great complementary items not in your cart:`;
      }
      return lang === 'ar'
        ? 'بناءً على المنتجات في سلتكِ، إليكِ أفضل الخيارات المكمّلة غير الموجودة فيها:'
        : 'Based on your cart, here are great complementary items you have not added yet:';
    }
    if (opts.isFallbackAlternative) {
      if (opts.maxBudget !== undefined) {
        return lang === 'ar'
          ? `لم نجد منتجات مطابقة تماماً ضمن ميزانية ${opts.maxBudget}، وإليكِ أقرب البدائل المتوفرة في كتالوج SHELY:`
          : `No exact matches were found within ${opts.maxBudget}, so here are the closest available alternatives from the SHELY catalog:`;
      }
      return lang === 'ar'
        ? 'لم نجد تطابقاً تاماً لطلبكِ حالياً، وإليكِ أقرب البدائل المتوفرة في كتالوج SHELY:'
        : 'We could not find an exact match for your request right now, so here are the closest available alternatives from the SHELY catalog:';
    }
    return lang === 'ar'
      ? 'أهلاً بكِ في SHELY! إليكِ أفضل المنتجات المتوفرة في الكتالوج التي تناسب طلبكِ:'
      : 'Welcome to SHELY! Here are the best matches from our catalog for your request:';
  }

  private get activeModel(): string {
    return this.gemini?.enabled ? this.gemini.model : this.client.model;
  }

  private async canCallGemini(): Promise<boolean> {
    return !!this.gemini?.enabled && !(await this.cache.get<boolean>(GEMINI_QUOTA_FLAG_KEY));
  }

  private async canCallCloudflare(): Promise<boolean> {
    return this.client.enabled && !(await this.cache.get<boolean>(QUOTA_FLAG_KEY));
  }

  private async canCallAnyModel(): Promise<boolean> {
    return (await this.canCallGemini()) || (await this.canCallCloudflare());
  }

  private async ensureAvailable(lang: AiLang): Promise<void> {
    if (!this.gemini?.enabled && !this.client.enabled) throw aiError('AI_DISABLED', lang);
    if (!(await this.canCallAnyModel())) throw aiError('AI_QUOTA_EXHAUSTED', lang);
  }

  private createToolExecutor(
    customerId: string,
    lang: AiLang,
    candidates: CandidateSet,
    opts: ReplyOptions,
  ): AiToolExecutor {
    return async (name, args) => {
      if (name === 'get_anonymized_cart_details') {
        const latest = await this.loadCartContext(customerId, lang);
        for (const p of latest.prices) opts.knownCartPrices.add(p);
        for (const id of latest.productIds) opts.excludedProductIds.add(id);
        return {
          isEmpty: !latest.prompt,
          itemCount: latest.prompt?.itemCount ?? 0,
          subtotal: latest.prompt?.subtotal ?? `0.00 ${candidates.currency}`,
          shippingFee: latest.prompt?.shippingFee ?? `0.00 ${candidates.currency}`,
          taxAmount: latest.prompt?.taxAmount ?? `0.00 ${candidates.currency}`,
          total: latest.prompt?.total ?? `0.00 ${candidates.currency}`,
          freeShippingThreshold: latest.prompt?.freeShippingThreshold ?? null,
          hasIssues: latest.prompt?.hasIssues ?? false,
          currency: latest.prompt?.currency ?? candidates.currency,
          items: latest.prompt?.items ?? [],
        };
      }

      if (name === 'search_store_products') {
        const rawQuery = typeof args.query === 'string' ? scrubPersonalData(cleanText(args.query, 200)) : '';
        const parsed = criteriaFromText(rawQuery);
        const requestedFilters = Array.isArray(args.productTypes)
          ? args.productTypes.filter((v): v is AiProductTypeFilter => typeof v === 'string' && ALLOWED_TYPE_FILTER_SET.has(v))
          : [];
        const expanded = expandProductTypes(requestedFilters);
        const maxPrice =
          typeof args.maxPrice === 'number' && Number.isFinite(args.maxPrice) && args.maxPrice > 0
            ? args.maxPrice
            : parsed.maxPrice;
        if (maxPrice !== undefined) opts.knownCartPrices.add(maxPrice.toFixed(2));
        const includeUnavailable = args.includeUnavailable === true ? true : candidates.includeUnavailable || parsed.includeUnavailable;
        const excludeInCart = args.excludeInCart === true || (opts.isCartAnalysis && !opts.isComparison && args.excludeInCart !== false);

        const toolCriteria: CandidateCriteria = {
          productTypes: expanded.types.length ? expanded.types : parsed.productTypes,
          accessories: expanded.accessories || parsed.accessories,
          finishes: parsed.finishes,
          keywords: parsed.keywords,
          includeUnavailable,
          ...(maxPrice !== undefined ? { maxPrice } : {}),
          ...(excludeInCart && opts.excludedProductIds.size ? { excludeProductIds: [...opts.excludedProductIds] } : {}),
          widenWithKeywords: parsed.keywords.length > 0 && opts.isComparison,
        };

        let exactMatch = true;
        let found = await this.products.findCandidates(toolCriteria);
        if (found.isEmpty && !toolCriteria.includeUnavailable) {
          found = await this.products.findFallbackCandidates(toolCriteria);
          exactMatch = false;
        }
        const registered = candidates.merge(found.items);
        return {
          exactMatch,
          currency: candidates.currency,
          products: registered.map((c) => candidates.toPromptItem(c, lang, opts.excludedProductIds, maxPrice)),
        };
      }

      return { error: `Unknown tool: ${name}` };
    };
  }

  private async executeCompletion(
    buildPromptMessages: () => ChatCompletionMessage[],
    candidates: CandidateSet,
    lang: AiLang,
    medical: boolean,
    opts: ReplyOptions,
    executeTool?: AiToolExecutor,
  ): Promise<{ reply: Omit<AiAssistantReply, 'conversationId'>; stats: { returned: number; dropped: number; claim: boolean }; model: string }> {
    if (await this.canCallAnyModel()) {
      try {
        const { reply, model } = await this.complete(buildPromptMessages(), lang, executeTool);
        return { ...this.finalize(reply, candidates, lang, medical, opts), model };
      } catch (e) {
        if (this.isFallbackAllowed) {
          this.logger.warn(`AI providers unavailable (${e instanceof Error ? e.message : e}), using catalogue assistant fallback`);
          return { ...this.fallbackReply(candidates, lang, medical, opts), model: 'catalogue-fallback' };
        }
        throw e;
      }
    }
    return { ...this.fallbackReply(candidates, lang, medical, opts), model: 'catalogue-fallback' };
  }

  private async complete(
    messages: ChatCompletionMessage[],
    lang: AiLang,
    executeTool?: AiToolExecutor,
  ): Promise<{ reply: ModelReply; model: string }> {
    if (await this.canCallGemini()) {
      try {
        const { content } = await this.gemini!.chat(
          messages,
          executeTool ? { tools: AI_TOOL_DEFINITIONS, executeTool } : {},
        );
        return { reply: parseModelReply(content), model: this.gemini!.model };
      } catch (e) {
        await this.recordProviderError('gemini', e);
        if (await this.canCallCloudflare()) {
          this.logger.warn(`Google Gemini unavailable (${e instanceof Error ? e.message : e}), failing over to Cloudflare Workers AI`);
          return this.completeCloudflare(messages, lang);
        }
        throw this.mapCompletionError('gemini', e, lang);
      }
    }
    return this.completeCloudflare(messages, lang);
  }

  private async completeCloudflare(messages: ChatCompletionMessage[], lang: AiLang): Promise<{ reply: ModelReply; model: string }> {
    try {
      const { content } = await this.client.chat(messages);
      return { reply: parseModelReply(content), model: this.client.model };
    } catch (e) {
      await this.recordProviderError('cloudflare', e);
      throw this.mapCompletionError('cloudflare', e, lang);
    }
  }

  private async recordProviderError(provider: 'gemini' | 'cloudflare', e: unknown): Promise<void> {
    if (!(e instanceof AiProviderError)) return;
    if (e.kind === 'quota') {
      const flagKey = provider === 'gemini' ? GEMINI_QUOTA_FLAG_KEY : QUOTA_FLAG_KEY;
      // Stop calling the exhausted provider until the daily allocation resets (00:00 UTC).
      await this.cache.set(flagKey, true, secondsUntilUtcMidnight());
      this.logger.error(`${provider === 'gemini' ? 'Google Gemini' : 'Cloudflare Workers AI'} daily quota exhausted; provider paused until 00:00 UTC`);
    } else if (e.kind === 'auth') {
      this.logger.error(
        provider === 'gemini'
          ? 'Google Gemini rejected the API key: verify GEMINI_API_KEY and project access to the Generative Language API'
          : 'Cloudflare Workers AI rejected the API token: check CLOUDFLARE_API_TOKEN permissions (Workers AI) and the token\'s Client IP Address Filtering (must allow this server\'s IPv4 and IPv6 egress addresses)',
      );
    }
  }

  private mapCompletionError(provider: 'gemini' | 'cloudflare', e: unknown, lang: AiLang) {
    const model = provider === 'gemini' ? (this.gemini?.model ?? 'gemini') : this.client.model;
    if (e instanceof InvalidModelReplyError) {
      this.logger.warn(`${e.message} (model=${model}, prompt=${PROMPT_VERSION})`);
      return aiError('AI_INVALID_RESPONSE', lang);
    }
    if (e instanceof AiProviderError) {
      return aiError(PROVIDER_ERROR[e.kind], lang);
    }
    this.logger.error(`Unexpected assistant failure (${provider}): ${(e as Error).name}`);
    return aiError('AI_UNAVAILABLE', lang);
  }

  /**
   * Turns the model reply into the customer response. Every recommendation is resolved against
   * the candidate set (unknown, foreign, unavailable, or already-in-cart products/shades are
   * dropped); price, link, PII and medical-claim guards run on all model text.
   */
  private finalize(reply: ModelReply, candidates: CandidateSet, lang: AiLang, medicalTopic: boolean, opts: ReplyOptions) {
    const prices = new Set([
      ...candidates.knownPrices(),
      ...opts.knownCartPrices,
      ...(opts.maxBudget !== undefined && Number.isFinite(opts.maxBudget) ? [opts.maxBudget.toFixed(2)] : []),
    ]);
    const clean = (text: string, max: number) => truncate(guardPrices(stripPiiMarkers(stripLinks(text)), prices, candidates.currency, lang), max);

    let answer = clean(reply.answer, AI_LIMITS.answerMaxChars) || NO_MATCH[lang].answer;
    let followUpQuestion = reply.followUpQuestion ? clean(reply.followUpQuestion, AI_LIMITS.followUpMaxChars) || null : null;
    let claim = containsMedicalClaim(answer);

    const seen = new Set<string>();
    let recommendations: AiRecommendationView[] = [];
    let dropped = 0;
    for (const r of reply.recommendations) {
      const hit = candidates.resolve(r.ref, r.variantRef);
      if (!hit) {
        dropped++;
        continue;
      }
      const productId = hit.candidate.row.id;
      if (opts.excludedProductIds.has(productId)) {
        dropped++;
        continue;
      }
      const variantId = hit.variant?.row.id ?? null;
      if (seen.has(productId) || recommendations.length >= opts.maxRecommendations) continue;
      seen.add(productId);
      let reason = clean(r.reason, AI_LIMITS.reasonMaxChars);
      if (!reason || containsMedicalClaim(reason)) {
        claim ||= !!reason;
        reason = DEFAULT_REASON[lang];
      }
      const product = this.products.toCard(hit.candidate, lang);
      recommendations.push({ productId, variantId, reason, product, variant: product.variants.find((v) => v.id === variantId) ?? null });
    }

    if (claim && medicalTopic) {
      answer = SAFE_MEDICAL_ANSWER[lang];
      recommendations = [];
      followUpQuestion = null;
    }
    return {
      reply: { language: lang, answer, recommendations, followUpQuestion, safetyNotice: medicalTopic || claim ? SAFETY_NOTICE[lang] : null },
      stats: { returned: recommendations.length, dropped, claim },
    };
  }

  private async loadConversation(customerId: string, requestedId: string | null): Promise<{ id: string; state: ConversationState }> {
    const empty: ConversationState = { turns: [], productTypes: [], accessories: false, keywords: [] };
    if (!requestedId) return { id: randomUUID(), state: empty };
    // Keyed by customer: one customer can never read another's conversation. Expired ids continue as new.
    const state = await this.cache.get<ConversationState>(conversationKey(customerId, requestedId));
    return { id: requestedId, state: state ?? empty };
  }

  /** Structured log line without message text, product text or credentials. */
  private logEvent(kind: string, customerId: string, started: number, data: Record<string, unknown>, model = this.activeModel) {
    const fields = Object.entries(data)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ');
    this.logger.log(`${kind} customer=${customerId} ${fields} model=${model} prompt=${PROMPT_VERSION} ${Date.now() - started}ms`);
  }
}

/** Expands MAKEUP / SKINCARE / ACCESSORIES groups into catalogue criteria. */
export function expandProductTypes(filters: AiProductTypeFilter[]): { types: ProductType[]; accessories: boolean } {
  const types = new Set<ProductType>();
  let accessories = false;
  for (const f of filters) {
    if (f === 'MAKEUP') MAKEUP_TYPES.forEach((t) => types.add(t));
    else if (f === 'SKINCARE') SKINCARE_TYPES.forEach((t) => types.add(t));
    else if (f === 'ACCESSORIES') accessories = true;
    else types.add(f);
  }
  return { types: [...types], accessories };
}

/** Derives complementary product types + beauty accessories from types currently in the customer's cart. */
export function complementaryCriteria(cartTypes: ProductType[]): { productTypes: ProductType[]; accessories: boolean } {
  const out = new Set<ProductType>();
  for (const t of cartTypes) {
    for (const c of COMPLEMENTARY_TYPES[t] ?? []) out.add(c);
  }
  if (!out.size) {
    for (const fallback of [ProductType.BLUSH, ProductType.FACE_POWDER, ProductType.FOUNDATION, ProductType.SKINCARE_CREAM]) {
      out.add(fallback);
    }
  }
  // Prefer types not already duplicated in the cart when other complementary options exist.
  const inCart = new Set(cartTypes);
  const filtered = [...out].filter((t) => !inCart.has(t));
  return { productTypes: filtered.length ? filtered : [...out], accessories: true };
}

/**
 * Replaces any amount written next to a currency that is not one of the real candidate prices,
 * so the model cannot state an invented price or discount.
 */
export function guardPrices(text: string, known: Set<string>, currency: string, lang: AiLang): string {
  const cur = `(?:${currency.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|YER|SAR|USD|AED|ر\\.?\\s?ي\\.?|ر\\.?\\s?س\\.?|ريال|ريالات|﷼|\\$)`;
  // Whole numbers only (no match from the middle of "1,200"); "," and "٬" are thousands separators.
  const num = '((?<![0-9٠-٩.,٫٬])[0-9٠-٩][0-9٠-٩,٬]{0,9}(?:[.٫][0-9٠-٩]{1,2})?)';
  const re = new RegExp(`${cur}\\s?${num}|${num}\\s?${cur}`, 'gi');
  return text.replace(re, (match, a?: string, b?: string) => {
    const value = Number(toLatinDigits(a ?? b ?? '').replace(/[,٬]/g, ''));
    return Number.isFinite(value) && known.has(value.toFixed(2)) ? match : PRICE_IN_APP[lang];
  });
}
