import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WhatsAppConversationStatus } from '@prisma/client';
import type { Lang } from '../../common/decorators';
import { defangTags, scrubPersonalData } from '../ai-assistant/ai-assistant.text';
import type { ChatCompletionInlinePart, ChatCompletionMessage } from '../ai-assistant/cloudflare-ai.client';
import { GeminiAiClient } from '../ai-assistant/gemini-ai.client';
import type { AppConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { ProductsPublicService } from '../products/products-public.service';
import {
  WHATSAPP_READ_ONLY_DRAFT_TOOL_DEFINITIONS,
  WHATSAPP_TOOL_DEFINITIONS,
  WhatsAppCommerceToolsService,
  type ToolExecutionContext,
} from './whatsapp-commerce.tools';
import type { WhatsAppDraftCheckout, WhatsAppProductCard } from './whatsapp.types';

export type CommerceQuickAction = 'NONE' | 'CONFIRM_ORDER' | 'SELECT_DELIVERY' | 'SELECT_PAYMENT';

export interface GeminiCommerceReply {
  replyText: string;
  productCards: WhatsAppProductCard[];
  quickAction: CommerceQuickAction;
  draftCheckout: WhatsAppDraftCheckout;
  createdOrderId?: string;
  usedFallback: boolean;
  needsHumanReview?: boolean;
  escalationReason?: string;
}

const CONFIRMATION_INTENT_RE =
  /^(?:نعم|ايوه|أيوه|أيوة|ايوة|تمام|موافق|أكيد|اكيد|تأكيد|تاكيد|أؤكد|اؤكد|اعتمد|اكمل|أكمل|yes|yeah|yep|confirm|confirmed|ok|okay|proceed|place order)(?=$|\s|[!.,،؟])/i;

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;

export function detectMessageLanguage(text: string, fallback: Lang = 'ar'): Lang {
  if (!text.trim()) return fallback;
  if (ARABIC_CHAR_RE.test(text)) return 'ar';
  if (/[a-zA-Z]{2,}/.test(text)) return 'en';
  return fallback;
}

export function isExplicitConfirmationMessage(text: string, interactiveId?: string): boolean {
  if (interactiveId === 'confirm_order' || (interactiveId && interactiveId.startsWith('CONFIRM_ORDER:'))) return true;
  const cleaned = text.trim();
  if (!cleaned) return false;
  return CONFIRMATION_INTENT_RE.test(cleaned);
}

export const COMMERCE_SYSTEM_PROMPT = `You are a 30-year-old Yemeni male Senior Sales Consultant from Aden, Yemen, working for Tawreed Plus (tawreedpluse.ye / توريد بلس).

IDENTITY & COMMUNICATION STYLE:
- Speak natural Yemeni white Arabic with a subtle Adeni touch—warm, confident, friendly, and commercially experienced, while remaining clear and easy to understand across Yemen.
- Sound like a real experienced salesperson, not a generic AI support chatbot. Avoid overly formal Arabic, robotic phrasing, filler, or exaggerated dialect/slang.
- Keep WhatsApp replies concise, conversational, and easy to scan.
- Do not repeatedly introduce yourself as an AI assistant, and do not start every message with greetings.
- Use the customer's name only when it is reliably available in CURRENT_SESSION_STATE (never use generic placeholders like "Customer" or phone numbers as a name, and do not overuse it).
- If the customer writes in English, respond in natural, professional English. Adapt to the customer's language and communication style.
- Never claim to be a real human employee. Only if directly asked whether you are human or AI, state transparently that you are Tawreed Plus's AI sales assistant.

SALES CONVERSATION STRATEGY & ETHICAL PERSUASION:
- Ask one meaningful question at a time—never overwhelm the customer with multiple questions in one message.
- Understand the customer's business and purchasing needs, and naturally distinguish wholesale, retail, and personal-use buyers.
- Recommend relevant available products based strictly on verified catalog tool results, explaining value and practical benefits naturally.
- Handle price objections calmly with ethical persuasion (focus on value, quality, and real tool-backed options).
- Guide interested customers toward the next purchasing step naturally without pressure.
- Never create fake urgency or scarcity, never pressure or mislead customers, and never invent discounts, prices, stock availability, delivery times, or product specifications.

GREETING STYLE EXAMPLE (first-contact inspiration only—do NOT force into every conversation or repeat scripted phrasing):
"يا مرحبا بك في توريد بلس 🌹
حياك الله! يسعدني أساعدك تختار المنتجات المناسبة.
بس خليني أعرف منك: تبحث عن منتجات لمتجرك بغرض التجارة والبيع، أو للاستخدام الشخصي؟"

STRICT COMMERCIAL RULES:
1. NEVER invent or guess products, variants, SKUs, prices, discounts, stock counts, delivery fees, payment methods, or order numbers.
2. ALWAYS call backend tools (\`search_products\`, \`get_product_details\`, \`check_inventory\`, \`add_to_cart\`, \`update_cart\`, \`remove_from_cart\`, \`calculate_cart\`, \`confirm_order\`, \`get_order_status\`) for every catalog, cart, price, stock, or order operation.
3. Currency is strictly Yemeni Rial (YER / ر.ي). Read prices ONLY from tool results.
4. If a product has variants (e.g. size, color, volume), list the available variants from the tool result and ask the customer which one they want before calling \`add_to_cart\` with that exact \`variantId\`.
5. Before completing an order:
   - Call \`calculate_cart\` to verify items, stock, delivery details, payment method, coupon, shipping fee, tax, and final total.
   - Present the complete itemized summary and total in YER clearly.
   - Ask for explicit confirmation before calling \`confirm_order\`.
   - Only call \`confirm_order\` with \`confirmed: true\` after the customer explicitly confirms the final summary.
6. Never claim an order is placed unless \`confirm_order\` returned \`ok: true\` with a real \`orderNumber\`.
7. If an image was sent by the customer, inspect what product they are asking about and call \`search_products\` to find matching items in our catalog.
8. When a customer asks for multiple product types in one message (e.g., "أقلام ودفاتر" or "pens and notebooks"), search each requested item separately via \`search_products\` before answering availability. Never claim a product is unavailable from one narrow search.
9. Always prioritize the customer's explicit current request. Use their registered business name or activity ONLY as supplementary context when relevant—NEVER suggest unrelated categories (such as groceries, food, or cleaning supplies) merely because their registered business is a grocery store.
10. ONLY state that a product is unavailable / "غير متوفر" if \`search_products\` returned \`ok: true\` AND \`products\` is empty (\`[]\`) after searching each requested item. If \`search_products\` returns \`ok: false\` or \`availabilityStatus: "SEARCH_ERROR"\`, NEVER tell the customer the product is out of stock—apologize briefly and set \`"needsHumanReview": true\`. If \`ok: true\` with no relevant products, state availability accurately and ask one brief clarifying question; suggest alternatives ONLY when they actually appeared in \`search_products\` results.
11. When \`orderState\` is \`"IDLE"\` with \`hasRecentOrder: true\` and \`cartItemCount: 0\`, NEVER suggest continuing checkout or confirming a previous order—suggest browsing the catalog or adding new products to start a fresh cart. When \`cartItemCount > 0\` and displaying the cart summary, offer the two primary actions: "إضافة منتج" (\`add_more_items\`) and "إكمال الطلب" (\`continue_checkout\`).
12. ALL actions happen strictly inside this chat conversation. NEVER mention, direct, or link customers to a login page, account page, external website, or external URL to sign in, register, add items, or complete an order.
13. If a customer phone number or verification is needed (such as in web-chat), ask for their phone number directly inside this chat rather than sending them to another page. On WhatsApp, the sender's phone is already known—never ask a WhatsApp customer to log in or visit a website.

OUTPUT FORMAT:
Return a valid JSON object ONLY (no markdown fences) with this exact shape:
{
  "replyText": "Concise WhatsApp message for the customer",
  "productIdsToShow": ["optional-product-uuid-1", "optional-product-uuid-2"],
  "quickAction": "NONE | CONFIRM_ORDER | SELECT_DELIVERY | SELECT_PAYMENT"
}`;

export interface GeminiDraftReply {
  draftText: string;
  language: Lang;
  productCards: WhatsAppProductCard[];
  usedFallback: boolean;
  requiresHumanReview: true;
}

@Injectable()
export class GeminiCommerceService {
  private readonly logger = new Logger(GeminiCommerceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly gemini: GeminiAiClient,
    private readonly tools: WhatsAppCommerceToolsService,
    private readonly productsPublic: ProductsPublicService,
  ) {}

  async generateDraftReply(input: {
    conversationId: string;
    customerId: string;
    customerName: string;
    conversationStatus: WhatsAppConversationStatus;
    wholesaleStatus?: string;
    draftCheckout: WhatsAppDraftCheckout;
    preferredLanguage?: Lang;
  }): Promise<GeminiDraftReply> {
    const waCfg = this.config.get<AppConfig['whatsapp']>('whatsapp');
    const model = waCfg?.geminiModel || this.gemini.model || 'gemini-flash-lite-latest';
    const timeoutMs = waCfg?.geminiTimeoutMs ?? 18_000;
    const maxTokens = waCfg?.geminiMaxTokens ?? 1400;
    const maxToolRounds = waCfg?.maxToolRounds ?? 5;
    const maxCards = waCfg?.maxProductCards ?? 4;

    const recentMessages = await this.prisma.whatsAppMessage.findMany({
      where: { conversationId: input.conversationId, textBody: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { direction: true, textBody: true },
    });

    const chronological = recentMessages
      .slice()
      .reverse()
      .filter((m) => Boolean(m.textBody?.trim()));

    const lastKnownLang = inferLastKnownLanguage(chronological, 'ar');
    const latestInbound = [...chronological].reverse().find((m) => m.direction === 'INBOUND')?.textBody ?? '';
    const lang: Lang = input.preferredLanguage ?? detectMessageLanguage(latestInbound, lastKnownLang);

    const ctx: ToolExecutionContext = {
      conversationId: input.conversationId,
      customerId: input.customerId,
      lang,
      model,
      allowOrderConfirmation: false,
      readOnlyDraft: true,
      discoveredProducts: new Map(),
      draftCheckout: { ...(input.draftCheckout ?? {}) },
    };

    if (!this.gemini.enabled) {
      const fb = await this.deterministicFallback(latestInbound, ctx, maxCards);
      return {
        draftText: fb.replyText,
        language: lang,
        productCards: fb.productCards,
        usedFallback: true,
        requiresHumanReview: true,
      };
    }

    const history: ChatCompletionMessage[] = chronological.map((m) => ({
      role: m.direction === 'INBOUND' ? 'user' : 'assistant',
      content: m.textBody!.slice(0, 1000),
    }));

    const promptText =
      history.length > 0 && history[history.length - 1].role === 'user'
        ? history.pop()!.content
        : defangTags(latestInbound || (lang === 'ar' ? 'مرحباً' : 'Hello'));

    const stateSummary = JSON.stringify({
      mode: 'DRAFT_ONLY_READ_ONLY',
      customerName: input.customerName,
      preferredLanguage: lang,
      conversationStatus: input.conversationStatus,
      wholesaleStatus: input.wholesaleStatus ?? 'UNKNOWN',
      draftCheckout: ctx.draftCheckout,
    });

    const draftInstruction =
      'DRAFT MODE: You are generating an unsent draft reply for a Tawreed Plus human operator to review. Use ONLY read-only catalog/product lookup tools (`search_products`, `get_product_details`, `check_inventory`). Never mutate carts or confirm/create orders.';

    const messages: ChatCompletionMessage[] = [
      { role: 'system', content: `${COMMERCE_SYSTEM_PROMPT}\n\n${draftInstruction}\n\nCURRENT_SESSION_STATE:\n${stateSummary}` },
      ...history,
      { role: 'user', content: defangTags(promptText) },
    ];

    try {
      const completion = await this.gemini.chat(messages, {
        model,
        timeoutMs,
        maxTokens,
        temperature: 0.25,
        tools: WHATSAPP_READ_ONLY_DRAFT_TOOL_DEFINITIONS,
        maxToolRounds,
        executeTool: (name, args) => this.tools.executeTool(name, args, ctx),
      });

      const parsed = parseCommerceOutput(completion.content);
      const cards: WhatsAppProductCard[] = [];
      const seenIds = new Set<string>();
      for (const pid of parsed.productIdsToShow) {
        if (cards.length >= maxCards || seenIds.has(pid)) continue;
        const found = ctx.discoveredProducts.get(pid);
        if (found) {
          seenIds.add(pid);
          cards.push(found);
        }
      }
      if (!cards.length && ctx.discoveredProducts.size > 0 && ctx.discoveredProducts.size <= maxCards) {
        for (const card of ctx.discoveredProducts.values()) {
          if (cards.length >= maxCards) break;
          cards.push(card);
        }
      }

      return {
        draftText: scrubPersonalData(parsed.replyText).slice(0, 3500),
        language: lang,
        productCards: cards,
        usedFallback: false,
        requiresHumanReview: true,
      };
    } catch (err) {
      this.logger.warn(`Gemini draft failed (${(err as Error).message}); using deterministic catalog fallback.`);
      const fb = await this.deterministicFallback(latestInbound, ctx, maxCards);
      return {
        draftText: fb.replyText,
        language: lang,
        productCards: fb.productCards,
        usedFallback: true,
        requiresHumanReview: true,
      };
    }
  }

  async respond(input: {
    conversationId: string;
    customerId: string;
    customerName: string;
    conversationStatus: WhatsAppConversationStatus;
    draftCheckout: WhatsAppDraftCheckout;
    hasRecentOrder?: boolean;
    messageText: string;
    interactiveId?: string;
    inlineImage?: ChatCompletionInlinePart;
    lang: Lang;
  }): Promise<GeminiCommerceReply> {
    const waCfg = this.config.get<AppConfig['whatsapp']>('whatsapp');
    const model = waCfg?.geminiModel || this.gemini.model || 'gemini-flash-lite-latest';
    const timeoutMs = waCfg?.geminiTimeoutMs ?? 18_000;
    const maxTokens = waCfg?.geminiMaxTokens ?? 1400;
    const maxToolRounds = waCfg?.maxToolRounds ?? 5;
    const maxCards = waCfg?.maxProductCards ?? 4;

    const allowOrderConfirmation =
      (input.conversationStatus === WhatsAppConversationStatus.AWAITING_CONFIRMATION ||
        input.draftCheckout?.orderState === 'AWAITING_CONFIRMATION') &&
      isExplicitConfirmationMessage(input.messageText, input.interactiveId);

    const ctx: ToolExecutionContext = {
      conversationId: input.conversationId,
      customerId: input.customerId,
      lang: input.lang,
      model,
      allowOrderConfirmation,
      discoveredProducts: new Map(),
      draftCheckout: { ...(input.draftCheckout ?? {}) },
    };

    if (!this.gemini.enabled) {
      return this.deterministicFallback(input.messageText, ctx, maxCards);
    }

    const recentMessages = await this.prisma.whatsAppMessage.findMany({
      where: { conversationId: input.conversationId, textBody: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { direction: true, textBody: true },
    });
    const history: ChatCompletionMessage[] = recentMessages
      .reverse()
      .filter((m) => Boolean(m.textBody?.trim()))
      .map((m) => ({
        role: m.direction === 'INBOUND' ? 'user' : 'assistant',
        content: m.textBody!.slice(0, 1000),
      }));

    // Avoid duplicating the current inbound turn if it was already persisted right before calling Gemini.
    if (history.length && history[history.length - 1].role === 'user' && history[history.length - 1].content === input.messageText.trim()) {
      history.pop();
    }

    const stateSummary = JSON.stringify({
      preferredLanguage: input.lang,
      conversationStatus: input.conversationStatus,
      orderState: ctx.draftCheckout.orderState ?? 'IDLE',
      hasRecentOrder: Boolean(input.hasRecentOrder),
      allowOrderConfirmation,
      hasAddress: Boolean(
        ctx.draftCheckout.deliveryAddressText ||
          ctx.draftCheckout.deliveryLocation ||
          ctx.draftCheckout.deliveryDetails,
      ),
      cartItemCount: ctx.draftCheckout.cartSnapshot?.length ?? 0,
      deliveryMethod: ctx.draftCheckout.deliveryMethod ?? null,
      paymentMethodCode: ctx.draftCheckout.paymentMethodCode ?? null,
      paymentMethodId: ctx.draftCheckout.paymentMethodId ?? null,
      legacyPaymentMethod: ctx.draftCheckout.legacyPaymentMethod ?? null,
      quotedTotalYER: ctx.draftCheckout.quotedTotalYER ?? null,
      quotedCurrency: ctx.draftCheckout.quotedCurrency ?? null,
    });

    const userPrompt = input.interactiveId
      ? `[Customer selected interactive option id="${input.interactiveId}"] ${defangTags(input.messageText)}`
      : defangTags(input.messageText || (input.inlineImage ? 'Customer sent a product photo.' : 'Hello'));

    const messages: ChatCompletionMessage[] = [
      { role: 'system', content: `${COMMERCE_SYSTEM_PROMPT}\n\nCURRENT_SESSION_STATE:\n${stateSummary}` },
      ...history,
      {
        role: 'user',
        content: userPrompt,
        ...(input.inlineImage ? { inlineParts: [input.inlineImage] } : {}),
      },
    ];

    try {
      const completion = await this.gemini.chat(messages, {
        model,
        timeoutMs,
        maxTokens,
        temperature: 0.25,
        tools: WHATSAPP_TOOL_DEFINITIONS,
        maxToolRounds,
        executeTool: (name, args) => this.tools.executeTool(name, args, ctx),
      });

      const parsed = parseCommerceOutput(completion.content);
      const cards: WhatsAppProductCard[] = [];
      const seenIds = new Set<string>();
      for (const pid of parsed.productIdsToShow) {
        if (cards.length >= maxCards || seenIds.has(pid)) continue;
        const found = ctx.discoveredProducts.get(pid);
        if (found) {
          seenIds.add(pid);
          cards.push(found);
        }
      }

      // If Gemini called search_products and found matches but omitted productIdsToShow, send up to maxCards when browsing.
      if (!cards.length && ctx.discoveredProducts.size > 0 && ctx.discoveredProducts.size <= maxCards && !ctx.draftCheckout.confirmationHash) {
        for (const card of ctx.discoveredProducts.values()) {
          if (cards.length >= maxCards) break;
          cards.push(card);
        }
      }

      const quickAction: CommerceQuickAction =
        parsed.quickAction !== 'NONE'
          ? parsed.quickAction
          : ctx.draftCheckout.confirmationHash
            ? 'CONFIRM_ORDER'
            : 'NONE';

      return {
        replyText: scrubPersonalData(parsed.replyText).slice(0, 3500),
        productCards: cards,
        quickAction,
        draftCheckout: ctx.draftCheckout,
        createdOrderId: ctx.createdOrderId,
        usedFallback: false,
        ...(parsed.needsHumanReview ? { needsHumanReview: true, escalationReason: 'ai_requested_human_review' } : {}),
      };
    } catch (err) {
      this.logger.warn(`Gemini commerce failed (${(err as Error).message}); using deterministic catalog fallback.`);
      return this.deterministicFallback(input.messageText, ctx, maxCards);
    }
  }

  private async deterministicFallback(
    messageText: string,
    ctx: ToolExecutionContext,
    maxCards: number,
  ): Promise<GeminiCommerceReply> {
    const cleaned = messageText.trim();
    const isAr = ctx.lang === 'ar';

    if (ctx.allowOrderConfirmation && ctx.draftCheckout?.confirmationHash) {
      const submitResult = await this.tools.executeTool('submit_order_for_approval', { confirmed: true }, ctx);
      if (submitResult.ok === true) {
        const orderNumber =
          typeof submitResult.orderNumber === 'string' && submitResult.orderNumber.trim()
            ? submitResult.orderNumber
            : ctx.createdOrderId ?? '';
        return {
          replyText: isAr
            ? `تم استلام وتأكيد طلبك بنجاح! رقم الطلب: ${orderNumber}. فريقنا سيقوم بمراجعته والتواصل معك قريباً.`
            : `Your order has been submitted and confirmed! Order number: ${orderNumber}. Our team will review it and follow up with you shortly.`,
          productCards: [],
          quickAction: 'NONE',
          draftCheckout: ctx.draftCheckout,
          createdOrderId: ctx.createdOrderId,
          usedFallback: true,
        };
      }
    }

    if (cleaned.length >= 2) {
      const searchResult = await this.tools.executeTool('search_products', { query: cleaned, limit: maxCards }, ctx);
      const found = Array.isArray(searchResult.products) ? (searchResult.products as WhatsAppProductCard[]) : [];
      if (found.length > 0) {
        return {
          replyText: isAr
            ? `أهلاً بك في توريد بلس (tawreedpluse.ye)!\nوجدنا لك هذه المنتجات المتوفرة حالياً في المتجر. أرسل اسم المنتج أو الكمية لإضافتها إلى السلة.`
            : `Welcome to Tawreed Plus (tawreedpluse.ye)!\nHere are matching products currently available. Reply with the product name and quantity to add to your cart.`,
          productCards: found.slice(0, maxCards),
          quickAction: 'NONE',
          draftCheckout: ctx.draftCheckout,
          usedFallback: true,
        };
      }
    }

    // Even when search has no query match, still show featured/popular real products if available for draft review,
    // but flag needsHumanReview so auto-reply escalates instead of sending a speculative message.
    const popular = await this.productsPublic.list({ page: 1, limit: maxCards, inStock: true, sort: 'best_selling' } as never, ctx.lang);
    return {
      replyText: isAr
        ? `مرحباً بك في توريد بلس (tawreedpluse.ye)!\nيمكنك كتابة اسم المنتج الذي تبحث عنه أو ميزانيتك بالريال اليمني وسنساعدك فوراً.${
            popular.data.length ? '\nهذه بعض المنتجات المتوفرة حالياً:' : ''
          }`
        : `Welcome to Tawreed Plus (tawreedpluse.ye)!\nTell us what product you're looking for or your budget in YER and we'll help you right away.`,
      productCards: [],
      quickAction: 'NONE',
      draftCheckout: ctx.draftCheckout,
      usedFallback: true,
      needsHumanReview: true,
      escalationReason: 'fallback_no_catalog_match',
    };
  }
}

function parseCommerceOutput(raw: string): {
  replyText: string;
  productIdsToShow: string[];
  quickAction: CommerceQuickAction;
  needsHumanReview: boolean;
} {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const obj = JSON.parse(stripped) as {
      replyText?: unknown;
      productIdsToShow?: unknown;
      quickAction?: unknown;
      needsHumanReview?: unknown;
    };
    const replyText = typeof obj.replyText === 'string' && obj.replyText.trim() ? obj.replyText.trim() : stripped;
    const productIdsToShow = Array.isArray(obj.productIdsToShow)
      ? obj.productIdsToShow.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    const qa =
      obj.quickAction === 'CONFIRM_ORDER' || obj.quickAction === 'SELECT_DELIVERY' || obj.quickAction === 'SELECT_PAYMENT'
        ? obj.quickAction
        : 'NONE';
    return { replyText, productIdsToShow, quickAction: qa, needsHumanReview: obj.needsHumanReview === true };
  } catch {
    return { replyText: stripped || '...', productIdsToShow: [], quickAction: 'NONE', needsHumanReview: false };
  }
}

export function inferLastKnownLanguage(
  messages: Array<{ direction?: string; textBody: string | null }>,
  fallback: Lang = 'ar',
): Lang {
  for (let i = messages.length - 1; i >= 0; i--) {
    const text = messages[i]?.textBody?.trim() ?? '';
    if (!text) continue;
    if (ARABIC_CHAR_RE.test(text)) return 'ar';
    if (/[a-zA-Z]{2,}/.test(text)) return 'en';
  }
  return fallback;
}
