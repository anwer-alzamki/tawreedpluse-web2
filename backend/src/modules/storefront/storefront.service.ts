import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { CacheService } from '../../common/cache/cache.service';
import type { Lang } from '../../common/decorators';
import type { AppConfig } from '../../config/configuration';
import { defangTags, scrubPersonalData } from '../ai-assistant/ai-assistant.text';
import type { ChatCompletionMessage } from '../ai-assistant/cloudflare-ai.client';
import { GeminiAiClient } from '../ai-assistant/gemini-ai.client';
import { CartService } from '../cart/cart.service';
import { OrdersService } from '../orders/orders.service';
import { ProductsPublicService } from '../products/products-public.service';
import {
  COMMERCE_SYSTEM_PROMPT,
  detectMessageLanguage,
  inferLastKnownLanguage,
  isExplicitConfirmationMessage,
} from '../whatsapp/gemini-commerce.service';
import {
  STOREFRONT_READ_ONLY_TOOLS,
  STOREFRONT_TOOL_DEFINITIONS,
  StorefrontToolsService,
  type StorefrontDraftCheckout,
  type StorefrontOrderSummaryView,
  type StorefrontProductCard,
  type WebsiteToolContext,
} from './storefront-tools.service';
import type {
  StorefrontCartAddDto,
  StorefrontCartUpdateDto,
  StorefrontChatDto,
  StorefrontOrderConfirmDto,
  StorefrontOrderQuoteDto,
} from './storefront.dto';

export interface StorefrontTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  language: Lang;
  productCards?: StorefrontProductCard[];
  orderSummary?: StorefrontOrderSummaryView | null;
  createdOrder?: { id: string; orderNumber: string; status: string; totalAmount: string; currency: string } | null;
  authRequired?: boolean;
  createdAt: string;
}

export interface StorefrontConversationState {
  id: string;
  ownerKey: string;
  language: Lang;
  draftCheckout: StorefrontDraftCheckout;
  recentProducts: StorefrontProductCard[];
  turns: StorefrontTurn[];
  updatedAt: string;
}

const CONV_TTL_SECONDS = 60 * 60 * 24;
const MAX_STORED_TURNS = 30;
const convCacheKey = (ownerKey: string, conversationId: string) => `storefront:conv:${ownerKey}:${conversationId}`;

const WEBSITE_ADDENDUM = `
WEBSITE CONVERSATIONAL STOREFRONT CONTEXT:
- You are chatting directly with a customer on the Tawreed Plus (tawreedpluse.ye) website storefront.
- Keep replies concise, warm, and natural in the customer's language (Adeni-touched Yemeni white Arabic by default, or professional English).
- When the customer asks about products, call \`search_products\` or \`get_product_details\` and list matching \`productIdsToShow\` so rich product cards render inline.
- If an order tool returns \`errorCode: "AUTH_REQUIRED"\`, politely invite the customer to sign in or create an account in the storefront so you can save their order.
- Never claim an order is confirmed unless \`confirm_order\` returned \`ok: true\` with a real \`orderNumber\`.`;

@Injectable()
export class StorefrontService {
  private readonly logger = new Logger(StorefrontService.name);

  constructor(
    private readonly cache: CacheService,
    private readonly config: ConfigService,
    private readonly gemini: GeminiAiClient,
    private readonly tools: StorefrontToolsService,
    private readonly productsPublic: ProductsPublicService,
    @Optional() private readonly cart?: CartService,
    @Optional() private readonly orders?: OrdersService,
  ) {}

  resolveOwnerKey(customerId: string | null, guestSessionId?: string): { ownerKey: string; guestSessionId?: string } {
    if (customerId) return { ownerKey: `cust:${customerId}` };
    const sid = guestSessionId?.trim() || randomUUID();
    return { ownerKey: `guest:${sid}`, guestSessionId: sid };
  }

  private async loadOrCreateConversation(
    ownerKey: string,
    conversationId?: string,
    defaultLang: Lang = 'ar',
  ): Promise<StorefrontConversationState> {
    if (conversationId) {
      const existing = await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId));
      if (!existing) throw new NotFoundException('Conversation not found');
      return existing;
    }
    return {
      id: randomUUID(),
      ownerKey,
      language: defaultLang,
      draftCheckout: {},
      recentProducts: [],
      turns: [],
      updatedAt: new Date().toISOString(),
    };
  }

  private async saveConversation(conv: StorefrontConversationState): Promise<void> {
    conv.turns = conv.turns.slice(-MAX_STORED_TURNS);
    conv.recentProducts = conv.recentProducts.slice(0, 8);
    conv.updatedAt = new Date().toISOString();
    await this.cache.set(convCacheKey(conv.ownerKey, conv.id), conv, CONV_TTL_SECONDS);
  }

  async getConversation(ownerKey: string, conversationId: string, customerId: string | null) {
    const conv = await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId));
    if (!conv) throw new NotFoundException('Conversation not found');
    let orderSummary: StorefrontOrderSummaryView | null = null;
    if (customerId) {
      const ctx: WebsiteToolContext = {
        conversationId: conv.id,
        customerId,
        lang: conv.language,
        allowOrderConfirmation: false,
        discoveredProducts: new Map(),
        draftCheckout: conv.draftCheckout,
      };
      const res = await this.tools.buildAuthoritativeSummary(ctx);
      if (res.ok === true && res.summary) orderSummary = res.summary as StorefrontOrderSummaryView;
    }
    return { ...conv, orderSummary };
  }

  async chat(customerId: string | null, customerName: string | null, dto: StorefrontChatDto) {
    const { ownerKey, guestSessionId } = this.resolveOwnerKey(customerId, dto.guestSessionId);
    const conv = await this.loadOrCreateConversation(ownerKey, dto.conversationId, dto.language ?? 'ar');

    const lastKnownLang = inferLastKnownLanguage(
      conv.turns.map((t) => ({ direction: t.role === 'user' ? 'INBOUND' : 'OUTBOUND', textBody: t.text })),
      conv.language,
    );
    const lang: Lang = dto.language ?? detectMessageLanguage(dto.message, lastKnownLang);
    conv.language = lang;

    const allowOrderConfirmation = Boolean(conv.draftCheckout.confirmationHash) && isExplicitConfirmationMessage(dto.message);

    const ctx: WebsiteToolContext = {
      conversationId: conv.id,
      customerId,
      lang,
      allowOrderConfirmation,
      discoveredProducts: new Map(conv.recentProducts.map((p) => [p.productId, p])),
      draftCheckout: { ...(conv.draftCheckout ?? {}) },
    };

    const userTurn: StorefrontTurn = {
      id: randomUUID(),
      role: 'user',
      text: dto.message.trim(),
      language: lang,
      createdAt: new Date().toISOString(),
    };

    const waCfg = this.config.get<AppConfig['whatsapp']>('whatsapp');
    const model = waCfg?.geminiModel || this.gemini.model || 'gemini-flash-lite-latest';
    const timeoutMs = waCfg?.geminiTimeoutMs ?? 18_000;
    const maxTokens = waCfg?.geminiMaxTokens ?? 1400;

    let replyText = '';
    let productIdsToShow: string[] = [];
    let usedFallback = false;
    let authRequired = false;

    if (!this.gemini.enabled) {
      const fb = await this.deterministicFallback(dto.message, ctx);
      replyText = fb.replyText;
      productIdsToShow = fb.cards.map((c) => c.productId);
      usedFallback = true;
    } else {
      const history: ChatCompletionMessage[] = conv.turns.slice(-10).map((t) => ({
        role: t.role,
        content: t.text.slice(0, 1000),
      }));

      const stateSummary = JSON.stringify({
        authenticated: Boolean(customerId),
        customerName: customerName || undefined,
        preferredLanguage: lang,
        hasPendingConfirmation: Boolean(ctx.draftCheckout.confirmationHash),
        draftCheckout: ctx.draftCheckout,
      });

      const activeTools = customerId
        ? STOREFRONT_TOOL_DEFINITIONS
        : STOREFRONT_TOOL_DEFINITIONS.filter((t) => STOREFRONT_READ_ONLY_TOOLS.has(t.name));

      const messages: ChatCompletionMessage[] = [
        { role: 'system', content: `${COMMERCE_SYSTEM_PROMPT}\n${WEBSITE_ADDENDUM}\n\nCURRENT_SESSION_STATE:\n${stateSummary}` },
        ...history,
        { role: 'user', content: defangTags(dto.message) },
      ];

      try {
        const completion = await this.gemini.chat(messages, {
          model,
          timeoutMs,
          maxTokens,
          temperature: 0.25,
          tools: activeTools,
          maxToolRounds: 5,
          executeTool: async (name, args) => {
            const res = await this.tools.executeTool(name, args, ctx);
            if (res.errorCode === 'AUTH_REQUIRED') authRequired = true;
            return res;
          },
        });
        const parsed = parseStorefrontOutput(completion.content);
        replyText = scrubPersonalData(parsed.replyText).slice(0, 3500);
        productIdsToShow = parsed.productIdsToShow;
      } catch (err) {
        this.logger.warn(`Storefront Gemini failed (${(err as Error).message}); using catalog fallback.`);
        const fb = await this.deterministicFallback(dto.message, ctx);
        replyText = fb.replyText;
        productIdsToShow = fb.cards.map((c) => c.productId);
        usedFallback = true;
      }
    }

    const cards: StorefrontProductCard[] = [];
    const seen = new Set<string>();
    for (const pid of productIdsToShow) {
      if (cards.length >= 4 || seen.has(pid)) continue;
      const found = ctx.discoveredProducts.get(pid);
      if (found) {
        seen.add(pid);
        cards.push(found);
      }
    }
    if (!cards.length && ctx.discoveredProducts.size > 0 && usedFallback) {
      for (const card of ctx.discoveredProducts.values()) {
        if (cards.length >= 4) break;
        cards.push(card);
      }
    }

    if (customerId && !ctx.latestOrderSummary && !ctx.createdOrder) {
      const summaryRes = await this.tools.buildAuthoritativeSummary(ctx);
      if (summaryRes.ok === true && summaryRes.summary) {
        ctx.latestOrderSummary = summaryRes.summary as StorefrontOrderSummaryView;
      }
    }

    conv.draftCheckout = ctx.draftCheckout;
    for (const c of [...cards].reverse()) {
      conv.recentProducts = [c, ...conv.recentProducts.filter((p) => p.productId !== c.productId)].slice(0, 8);
    }

    const assistantTurn: StorefrontTurn = {
      id: randomUUID(),
      role: 'assistant',
      text: replyText,
      language: lang,
      productCards: cards.length ? cards : undefined,
      orderSummary: ctx.latestOrderSummary ?? null,
      createdOrder: ctx.createdOrder ?? null,
      authRequired: authRequired || undefined,
      createdAt: new Date().toISOString(),
    };

    conv.turns.push(userTurn, assistantTurn);
    await this.saveConversation(conv);

    return {
      conversationId: conv.id,
      guestSessionId,
      language: lang,
      usedFallback,
      turn: assistantTurn,
      recentProducts: conv.recentProducts,
      orderSummary: ctx.latestOrderSummary ?? null,
      createdOrder: ctx.createdOrder ?? null,
    };
  }

  async getProductDetail(idOrSlug: string, lang: Lang) {
    return this.productsPublic.get(idOrSlug, lang, true);
  }

  async getCartSummary(customerId: string, lang: Lang, conversationId?: string) {
    const ownerKey = `cust:${customerId}`;
    const conv = conversationId ? await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId)) : null;
    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      allowOrderConfirmation: false,
      discoveredProducts: new Map(),
      draftCheckout: conv?.draftCheckout ?? {},
    };
    return this.tools.buildAuthoritativeSummary(ctx);
  }

  async addToCart(customerId: string, dto: StorefrontCartAddDto, lang: Lang) {
    if (!this.cart) throw new BadRequestException('Cart service unavailable');
    await this.cart.add(customerId, dto.productId, dto.variantId, dto.quantity, lang);
    return this.refreshSummaryForCustomer(customerId, lang, dto.conversationId, true);
  }

  async updateCartItem(customerId: string, itemId: string, dto: StorefrontCartUpdateDto, lang: Lang) {
    if (!this.cart) throw new BadRequestException('Cart service unavailable');
    await this.cart.update(customerId, itemId, dto.quantity, lang);
    return this.refreshSummaryForCustomer(customerId, lang, dto.conversationId, true);
  }

  async removeCartItem(customerId: string, itemId: string, lang: Lang, conversationId?: string) {
    if (!this.cart) throw new BadRequestException('Cart service unavailable');
    await this.cart.remove(customerId, itemId, lang);
    return this.refreshSummaryForCustomer(customerId, lang, conversationId, true);
  }

  async quoteOrder(customerId: string, dto: StorefrontOrderQuoteDto, lang: Lang) {
    const ownerKey = `cust:${customerId}`;
    const conv = dto.conversationId
      ? await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, dto.conversationId))
      : null;
    if (dto.conversationId && !conv) throw new NotFoundException('Conversation not found');

    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      allowOrderConfirmation: false,
      discoveredProducts: new Map(),
      draftCheckout: conv?.draftCheckout ?? {},
    };
    const res = await this.tools.calculateCart(dto as unknown as Record<string, unknown>, ctx);
    if (conv) {
      conv.draftCheckout = ctx.draftCheckout;
      await this.saveConversation(conv);
    }
    return res;
  }

  async confirmOrder(customerId: string, dto: StorefrontOrderConfirmDto, lang: Lang) {
    if (!dto.confirmed) {
      throw new BadRequestException(lang === 'ar' ? 'يجب تأكيد الطلب صراحةً قبل الإنشاء' : 'Explicit confirmation is required');
    }
    const ownerKey = `cust:${customerId}`;
    const conv = dto.conversationId
      ? await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, dto.conversationId))
      : null;
    if (dto.conversationId && !conv) throw new NotFoundException('Conversation not found');

    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      allowOrderConfirmation: true,
      discoveredProducts: new Map(),
      draftCheckout: { ...(conv?.draftCheckout ?? {}), confirmationHash: dto.quoteHash },
    };
    const res = await this.tools.confirmOrder({ confirmed: true, notes: dto.notes }, ctx);
    if (conv) {
      conv.draftCheckout = ctx.draftCheckout;
      await this.saveConversation(conv);
    }
    return res;
  }

  async listOrders(customerId: string) {
    if (!this.orders) return { data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 1 } };
    return this.orders.customerOrders(customerId, 1, 10);
  }

  async getOrder(customerId: string, orderId: string) {
    if (!this.orders) throw new NotFoundException('Order not found');
    return this.orders.customerOrder(customerId, orderId);
  }

  private async refreshSummaryForCustomer(
    customerId: string,
    lang: Lang,
    conversationId?: string,
    invalidateQuote = false,
  ) {
    const ownerKey = `cust:${customerId}`;
    const conv = conversationId
      ? await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId))
      : null;
    const draft = { ...(conv?.draftCheckout ?? {}) };
    if (invalidateQuote) {
      draft.confirmationHash = undefined;
      draft.quoteHash = undefined;
    }
    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      allowOrderConfirmation: false,
      discoveredProducts: new Map(),
      draftCheckout: draft,
    };
    const res = await this.tools.buildAuthoritativeSummary(ctx);
    if (conv) {
      conv.draftCheckout = ctx.draftCheckout;
      await this.saveConversation(conv);
    }
    return res;
  }

  private async deterministicFallback(
    message: string,
    ctx: WebsiteToolContext,
  ): Promise<{ replyText: string; cards: StorefrontProductCard[] }> {
    const searchRes = await this.tools.searchProducts({ query: message.trim(), limit: 4 }, ctx);
    const found = Array.isArray(searchRes.products) ? (searchRes.products as StorefrontProductCard[]) : [];
    const isAr = ctx.lang === 'ar';

    if (found.length > 0) {
      return {
        replyText: isAr
          ? 'حياك الله! هذه المنتجات المتوفرة حالياً والمطابقة لطلبك. اضغط على صورة أي منتج لعرض التفاصيل أو إضافته لطلبك:'
          : 'Welcome to Tawreed Plus! Here are available products matching your request. Tap any product image for details or to add it to your order:',
        cards: found,
      };
    }

    const popular = await this.tools.searchProducts({ query: '', limit: 4 }, ctx);
    const popularCards = Array.isArray(popular.products) ? (popular.products as StorefrontProductCard[]) : [];
    return {
      replyText: isAr
        ? 'يا مرحبا بك في توريد بلس 🌹 اكتب لي اسم المنتج الذي تبحث عنه أو ميزانيتك بالريال اليمني وسأعرض لك المتوفر فوراً.'
        : 'Welcome to Tawreed Plus! Tell me the product you are looking for or your budget in YER and I will help you right away.',
      cards: popularCards,
    };
  }
}

function parseStorefrontOutput(raw: string): { replyText: string; productIdsToShow: string[] } {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const obj = JSON.parse(stripped) as { replyText?: unknown; productIdsToShow?: unknown };
    const replyText = typeof obj.replyText === 'string' && obj.replyText.trim() ? obj.replyText.trim() : stripped;
    const productIdsToShow = Array.isArray(obj.productIdsToShow)
      ? obj.productIdsToShow.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    return { replyText, productIdsToShow };
  } catch {
    return { replyText: stripped || '...', productIdsToShow: [] };
  }
}
