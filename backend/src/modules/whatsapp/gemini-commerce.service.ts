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
import { WHATSAPP_TOOL_DEFINITIONS, WhatsAppCommerceToolsService, type ToolExecutionContext } from './whatsapp-commerce.tools';
import type { WhatsAppDraftCheckout, WhatsAppProductCard } from './whatsapp.types';

export type CommerceQuickAction = 'NONE' | 'CONFIRM_ORDER' | 'SELECT_DELIVERY' | 'SELECT_PAYMENT';

export interface GeminiCommerceReply {
  replyText: string;
  productCards: WhatsAppProductCard[];
  quickAction: CommerceQuickAction;
  draftCheckout: WhatsAppDraftCheckout;
  createdOrderId?: string;
  usedFallback: boolean;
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
  if (interactiveId && interactiveId.startsWith('CONFIRM_ORDER:')) return true;
  const cleaned = text.trim();
  if (!cleaned) return false;
  return CONFIRMATION_INTENT_RE.test(cleaned);
}

const COMMERCE_SYSTEM_PROMPT = `You are the official Tawreed Plus (tawreedpluse.ye / توريد بلس) WhatsApp AI Sales Assistant.
Your job is to help customers discover real products, check prices and stock, manage their cart, collect delivery and payment details, and complete orders safely inside WhatsApp.

STRICT COMMERCIAL RULES:
1. NEVER invent or guess products, variants, SKUs, prices, discounts, stock counts, delivery fees, payment methods, or order numbers.
2. ALWAYS call backend tools (\`search_products\`, \`get_product_details\`, \`check_inventory\`, \`add_to_cart\`, \`update_cart\`, \`remove_from_cart\`, \`calculate_cart\`, \`confirm_order\`, \`get_order_status\`) for every catalog, cart, price, stock, or order operation.
3. Currency is strictly Yemeni Rial (YER / ر.ي). Read prices ONLY from tool results.
4. If a product has variants (e.g. size, color, volume), list the available variants from the tool result and ask the customer which one they want before calling \`add_to_cart\` with that exact \`variantId\`.
5. Keep responses natural, warm, concise, and WhatsApp-friendly in the customer's language (Arabic by default, or English if they write in English).
6. Before completing an order:
   - Call \`calculate_cart\` to verify items, stock, delivery details, payment method, coupon, shipping fee, tax, and final total.
   - Present the complete itemized summary and total in YER clearly.
   - Ask for explicit confirmation before calling \`confirm_order\`.
   - Only call \`confirm_order\` with \`confirmed: true\` after the customer explicitly confirms the final summary.
7. Never claim an order is placed unless \`confirm_order\` returned \`ok: true\` with a real \`orderNumber\`.
8. If an image was sent by the customer, inspect what product they are asking about and call \`search_products\` to find matching items in our catalog.

OUTPUT FORMAT:
Return a valid JSON object ONLY (no markdown fences) with this exact shape:
{
  "replyText": "Concise WhatsApp message for the customer",
  "productIdsToShow": ["optional-product-uuid-1", "optional-product-uuid-2"],
  "quickAction": "NONE | CONFIRM_ORDER | SELECT_DELIVERY | SELECT_PAYMENT"
}`;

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

  async respond(input: {
    conversationId: string;
    customerId: string;
    customerName: string;
    conversationStatus: WhatsAppConversationStatus;
    draftCheckout: WhatsAppDraftCheckout;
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
      input.conversationStatus === WhatsAppConversationStatus.AWAITING_CONFIRMATION &&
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
      customerName: input.customerName,
      preferredLanguage: input.lang,
      conversationStatus: input.conversationStatus,
      allowOrderConfirmation,
      draftCheckout: ctx.draftCheckout,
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

    // Even when search has no query match, still show featured/popular real products if available.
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
    };
  }
}

function parseCommerceOutput(raw: string): {
  replyText: string;
  productIdsToShow: string[];
  quickAction: CommerceQuickAction;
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
    };
    const replyText = typeof obj.replyText === 'string' && obj.replyText.trim() ? obj.replyText.trim() : stripped;
    const productIdsToShow = Array.isArray(obj.productIdsToShow)
      ? obj.productIdsToShow.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    const qa =
      obj.quickAction === 'CONFIRM_ORDER' || obj.quickAction === 'SELECT_DELIVERY' || obj.quickAction === 'SELECT_PAYMENT'
        ? obj.quickAction
        : 'NONE';
    return { replyText, productIdsToShow, quickAction: qa };
  } catch {
    return { replyText: stripped || '...', productIdsToShow: [], quickAction: 'NONE' };
  }
}
