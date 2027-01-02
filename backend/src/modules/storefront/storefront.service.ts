import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { DeliveryMethod, PaymentMethod, WholesaleQualificationStatus } from '@prisma/client';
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
import { PrismaService } from '../../database/prisma.service';
import {
  COMMERCE_SYSTEM_PROMPT,
  detectMessageLanguage,
  inferLastKnownLanguage,
  isExplicitConfirmationMessage,
} from '../whatsapp/gemini-commerce.service';
import {
  buildInitialOnboardingState,
  buildStepChoices,
  buildStepPrompt,
  computeBusinessQualified,
  nextMissingOnboardingStage,
  processOnboardingTurn,
  type StorefrontChoice,
  type StorefrontOnboardingState,
} from './storefront-onboarding';
import { deriveSmartActions, type SlotGuards } from './storefront-actions';
import { looksLikePhoneInput, normalizeStorefrontPhone } from './storefront-phone';
import { WhatsAppOtpService } from './whatsapp-otp.service';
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

export interface StorefrontAction {
  id: string;
  label: string;
  value: string;
}

export interface StorefrontTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  language: Lang;
  clientMessageId?: string;
  choices?: StorefrontChoice[];
  actions?: StorefrontAction[];
  orderState?: StorefrontDraftCheckout['orderState'];
  productCards?: StorefrontProductCard[];
  orderSummary?: StorefrontOrderSummaryView | null;
  createdOrder?: { id: string; orderNumber: string; status: string; totalAmount: string; currency: string } | null;
  authRequired?: boolean;
  phoneRequired?: boolean;
  addressFormRequired?: boolean;
  transferRefRequired?: boolean;
  verificationUrl?: string;
  waUrl?: string;
  verificationPhoneDisplay?: string;
  createdAt: string;
}

export interface StorefrontConversationState {
  id: string;
  ownerKey: string;
  language: Lang;
  persistedCustomerId?: string;
  onboarding?: StorefrontOnboardingState;
  draftCheckout: StorefrontDraftCheckout;
  recentProducts: StorefrontProductCard[];
  turns: StorefrontTurn[];
  updatedAt: string;
}

export interface StorefrontChatResult {
  conversationId: string;
  guestSessionId?: string;
  language: Lang;
  usedFallback: boolean;
  pricesUnlocked: boolean;
  onboarding: StorefrontOnboardingState;
  turn: StorefrontTurn;
  recentProducts: StorefrontProductCard[];
  orderSummary: StorefrontOrderSummaryView | null;
  createdOrder: { id: string; orderNumber: string; status: string; totalAmount: string; currency: string } | null;
}

const CONV_TTL_SECONDS = 60 * 60 * 24;
const IDEM_TTL_SECONDS = 60 * 10;
const MAX_STORED_TURNS = 30;
const convCacheKey = (ownerKey: string, conversationId: string) => `storefront:conv:${ownerKey}:${conversationId}`;
const idemCacheKey = (ownerKey: string, clientMessageId: string) => `storefront:idem:${ownerKey}:${clientMessageId}`;

const GENERIC_NAMES = new Set(['customer', 'guest', 'user', 'عميل', 'زائر', 'مستخدم']);
function sanitizeCustomerDisplayName(raw?: string | null): string | undefined {
  const name = raw?.trim();
  if (!name) return undefined;
  if (GENERIC_NAMES.has(name.toLowerCase())) return undefined;
  if (/^\+?\d[\d\s-]{5,}$/.test(name)) return undefined;
  return name;
}

const WEBSITE_ADDENDUM = `
WEBSITE CONVERSATIONAL STOREFRONT CONTEXT:
- You are chatting directly with a customer on the Tawreed Plus (tawreedpluse.ye) website storefront.
- Keep replies concise, warm, and natural in the customer's language (Adeni-touched Yemeni white Arabic by default, or professional English).
- Onboarding is already completed. Do not re-ask for the customer's name, business name, or city; address them naturally when helpful.
- When the customer asks about products or offers, ALWAYS call \`search_products\` (or \`get_product_details\`) first and list matching \`productIdsToShow\` so rich product cards render inline.
- If the customer asks for multiple product types in one message (e.g., "أقلام ودفاتر" or "pens and notebooks"), search each requested product type separately (or with \`limit: 6\`) before concluding anything is unavailable. If one category has results and another does not, show the available ones and report the other accurately.
- Never claim a product is unavailable based on a single narrow query. Inspect \`availabilityStatus\` (\`AVAILABLE\`, \`OUT_OF_STOCK\`, \`UNPUBLISHED\`, \`NOT_FOUND\`): distinguish out-of-stock or unpublished items from nonexistent ones without exposing unpublished product details.
- Always prioritize the customer's explicit current request. Use \`businessName\` / \`businessActivity\` ONLY as supplementary context when relevant; NEVER suggest unrelated categories (like groceries, food, or detergents) merely because the customer's registered business is a grocery store.
- If no relevant products are found or the request is ambiguous, ask one brief clarifying question. Only suggest alternatives that actually appeared in \`search_products\` results.
- Never use a phone number or generic placeholder as the customer's name; if \`customerName\` is omitted in \`CURRENT_SESSION_STATE\`, omit the name naturally.
- Never invent products, prices, stock, discounts, or offers that were not returned by a catalog tool, and respect backend price-gating (\`pricesHidden: true\`).
- Never claim an order is confirmed unless \`confirm_order\` returned \`ok: true\` with a real \`orderNumber\`.
- ALL actions happen strictly inside this chat: never direct or link the customer to a login page, account page, or external website. If a phone number or verification is required, ask for it directly inside this chat.
- When the customer selects a product or confirms adding it (e.g., "أريد طلب..." or "نعم"), call \`add_to_cart\` immediately—do NOT ask again before calling \`add_to_cart\`, and do NOT repeat the same product in \`productIdsToShow\`.
- After adding an item to the cart, ask concisely: "هل تريد إضافة منتج آخر أو الانتقال إلى السلة والفاتورة؟" (or English equivalent).
- If \`customerPhoneRegistered\` or \`authenticated\` is \`true\` in \`CURRENT_SESSION_STATE\`, the customer's phone number is ALREADY registered—NEVER ask for their phone number again.
- When presenting the ready cart ("سلتك جاهزة..."), let the customer choose fulfillment ("توصيل للمنزل" / "نقطة استلام") or "إضافة منتج". When presenting the final invoice (AWAITING_CONFIRMATION), compute and display ONE deterministic total (subtotal + deliveryFee = total) and NEVER emit a second conflicting or estimated total sentence.`;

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
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly whatsAppOtp?: WhatsAppOtpService,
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
    customerId: string | null = null,
  ): Promise<StorefrontConversationState> {
    if (conversationId) {
      const existing = await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId));
      if (!existing) throw new NotFoundException('Conversation not found');
      if (!existing.onboarding) {
        existing.onboarding = {
          stage: existing.turns.length > 0 ? 'onboarding_completed' : 'awaiting_customer_name',
          businessQualified: false,
        };
      }
      return existing;
    }

    let onboarding: StorefrontOnboardingState = buildInitialOnboardingState();
    if (customerId && this.prisma) {
      try {
        const profile = await this.prisma.customer.findUnique({
          where: { id: customerId },
          select: { fullName: true, phone: true, businessName: true, city: true, isWholesaleBuyer: true },
        });
        if (profile) onboarding = buildInitialOnboardingState(profile);
      } catch {
        // Ignore profile lookup errors and fall back to default onboarding
      }
    }

    return {
      id: randomUUID(),
      ownerKey,
      language: defaultLang,
      onboarding,
      draftCheckout: {},
      recentProducts: [],
      turns: [],
      updatedAt: new Date().toISOString(),
    };
  }

  private isReadyForCustomerPersistence(onboarding: StorefrontOnboardingState): boolean {
    if (!onboarding.customerName?.trim()) return false;
    if (!onboarding.customerPhone?.trim()) return false;
    if (onboarding.stage !== 'awaiting_offers_permission' && onboarding.stage !== 'onboarding_completed') {
      return false;
    }
    return onboarding.customerType === 'individual' || computeBusinessQualified(onboarding);
  }

  private async persistOnboardingProfile(
    customerId: string | null,
    guestSessionId: string | undefined,
    conv: StorefrontConversationState,
  ): Promise<void> {
    const onboarding = conv.onboarding;
    if (!onboarding || !this.prisma) return;
    const isComplete = this.isReadyForCustomerPersistence(onboarding);
    const existingTargetId = customerId ?? conv.persistedCustomerId;
    if (!isComplete && !existingTargetId) return;

    try {
      const qualified = computeBusinessQualified(onboarding);
      const notes = JSON.stringify({
        source: 'storefront_chat',
        conversationId: conv.id,
        customerType: onboarding.customerType ?? null,
        businessActivity: onboarding.businessActivity ?? null,
        purchasingType: onboarding.purchasingType ?? null,
        preferredLanguage: conv.language,
        phoneVerified: Boolean(onboarding.phoneVerified),
      });

      const sharedData = {
        ...(onboarding.customerName ? { fullName: onboarding.customerName } : {}),
        ...(onboarding.customerType === 'individual'
          ? { isWholesaleBuyer: false, businessName: null, qualificationStatus: WholesaleQualificationStatus.NEW }
          : onboarding.customerType === 'business'
            ? {
                isWholesaleBuyer: true,
                ...(onboarding.businessName ? { businessName: onboarding.businessName } : {}),
                qualificationStatus: qualified
                  ? WholesaleQualificationStatus.ELIGIBLE
                  : WholesaleQualificationStatus.NEW,
              }
            : {}),
        ...(onboarding.businessLocation ? { city: onboarding.businessLocation } : {}),
        qualificationNotes: notes,
      };

      if (existingTargetId) {
        await this.prisma.customer.update({
          where: { id: existingTargetId },
          data: sharedData,
        });
        return;
      }

      if (guestSessionId && onboarding.customerName && onboarding.customerPhone) {
        const row = await this.prisma.customer.upsert({
          where: { guestSessionId },
          create: {
            fullName: onboarding.customerName,
            phone: onboarding.customerPhone,
            guestSessionId,
            passwordHash: `!guest-unusable-${randomUUID()}`,
            city: onboarding.businessLocation ?? null,
            businessName: onboarding.customerType === 'business' ? (onboarding.businessName ?? null) : null,
            isWholesaleBuyer: onboarding.customerType === 'business',
            qualificationStatus: qualified
              ? WholesaleQualificationStatus.ELIGIBLE
              : WholesaleQualificationStatus.NEW,
            qualificationNotes: notes,
          },
          update: sharedData,
          select: { id: true },
        });
        conv.persistedCustomerId = row.id;
      }
    } catch {
      // Do not fail chat turn if optional customer persistence or unique phone conflict occurs
    }
  }

  private async saveConversation(conv: StorefrontConversationState): Promise<void> {
    conv.turns = conv.turns.slice(-MAX_STORED_TURNS);
    conv.recentProducts = conv.recentProducts.slice(0, 8);
    conv.updatedAt = new Date().toISOString();
    await this.cache.set(convCacheKey(conv.ownerKey, conv.id), conv, CONV_TTL_SECONDS);
  }

  private async isBusinessQualified(
    customerId: string | null,
    conversationId?: string,
    guestSessionId?: string,
  ): Promise<boolean> {
    if (conversationId) {
      const { ownerKey } = this.resolveOwnerKey(customerId, guestSessionId);
      const conv = await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId));
      if (!conv) return false;
      if (computeBusinessQualified(conv.onboarding ?? {})) return true;
    }
    if (customerId && this.prisma) {
      try {
        const customer = await this.prisma.customer.findUnique({
          where: { id: customerId },
          select: { qualificationStatus: true },
        });
        if (customer?.qualificationStatus === WholesaleQualificationStatus.ELIGIBLE) return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  private async rehydrateRecentProductsIfUnlocked(
    conv: StorefrontConversationState,
    pricesUnlocked: boolean,
  ): Promise<void> {
    if (!pricesUnlocked || !conv.recentProducts?.length) return;
    const needsRefresh = conv.recentProducts.some((p) => p.priceHidden || p.finalPrice === null);
    if (!needsRefresh) return;

    const updated: StorefrontProductCard[] = [];
    for (const card of conv.recentProducts) {
      if (!card.priceHidden && card.finalPrice !== null) {
        updated.push(card);
        continue;
      }
      try {
        const fresh = await this.productsPublic.get(card.slug || card.productId, conv.language, true);
        if (fresh && typeof fresh === 'object') {
          const f = fresh as Record<string, unknown>;
          updated.push({
            ...card,
            priceHidden: false,
            price: f.price != null ? String(f.price) : card.price,
            discountPrice: f.discountPrice != null ? String(f.discountPrice) : card.discountPrice,
            finalPrice: f.finalPrice != null ? String(f.finalPrice) : f.price != null ? String(f.price) : card.finalPrice,
            currency: typeof f.currency === 'string' ? f.currency : card.currency,
          });
          continue;
        }
      } catch {
        // Keep existing card if lookup fails
      }
      updated.push(card);
    }
    conv.recentProducts = updated;

    const byKey = new Map<string, StorefrontProductCard>();
    for (const item of updated) {
      if (item.productId) byKey.set(item.productId, item);
      if (item.sku) byKey.set(item.sku, item);
    }
    for (const turn of conv.turns) {
      if (turn.productCards?.length) {
        turn.productCards = turn.productCards.map((pc) => byKey.get(pc.productId) ?? byKey.get(pc.sku) ?? pc);
      }
    }
  }

  async getConversation(ownerKey: string, conversationId: string, customerId: string | null) {
    const conv = await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId));
    if (!conv) throw new NotFoundException('Conversation not found');
    const pricesUnlocked = computeBusinessQualified(conv.onboarding ?? {});
    if (pricesUnlocked) {
      await this.rehydrateRecentProductsIfUnlocked(conv, true);
    }
    const effectiveCustomerId = customerId ?? conv.persistedCustomerId ?? null;
    let orderSummary: StorefrontOrderSummaryView | null = null;
    if (effectiveCustomerId && pricesUnlocked) {
      const ctx: WebsiteToolContext = {
        conversationId: conv.id,
        customerId: effectiveCustomerId,
        lang: conv.language,
        pricesUnlocked,
        allowOrderConfirmation: false,
        discoveredProducts: new Map(),
        draftCheckout: conv.draftCheckout,
      };
      const res = await this.tools.buildAuthoritativeSummary(ctx);
      if (res.ok === true && res.summary) orderSummary = res.summary as StorefrontOrderSummaryView;
    }
    return { ...conv, pricesUnlocked, orderSummary };
  }

  async chat(customerId: string | null, customerName: string | null, dto: StorefrontChatDto): Promise<StorefrontChatResult> {
    const { ownerKey, guestSessionId } = this.resolveOwnerKey(customerId, dto.guestSessionId);
    const clientMessageId = dto.clientMessageId?.trim() || undefined;
    if (clientMessageId) {
      const cachedReply = await this.cache.get<StorefrontChatResult>(idemCacheKey(ownerKey, clientMessageId));
      if (cachedReply) return cachedReply;
    }

    const conv = await this.loadOrCreateConversation(ownerKey, dto.conversationId, dto.language ?? 'ar', customerId);
    if (clientMessageId) {
      const dupIdx = conv.turns.findIndex((t) => t.role === 'user' && t.clientMessageId === clientMessageId);
      if (dupIdx !== -1 && conv.turns[dupIdx + 1]?.role === 'assistant') {
        const existingTurn = conv.turns[dupIdx + 1];
        return {
          conversationId: conv.id,
          guestSessionId,
          language: conv.language,
          usedFallback: false,
          pricesUnlocked: computeBusinessQualified(conv.onboarding ?? {}),
          onboarding: conv.onboarding ?? buildInitialOnboardingState(),
          turn: existingTurn,
          recentProducts: conv.recentProducts,
          orderSummary: existingTurn.orderSummary ?? null,
          createdOrder: existingTurn.createdOrder ?? null,
        };
      }
    }

    const lastKnownLang = inferLastKnownLanguage(
      conv.turns.map((t) => ({ direction: t.role === 'user' ? 'INBOUND' : 'OUTBOUND', textBody: t.text })),
      conv.language,
    );
    const lang: Lang = dto.language ?? detectMessageLanguage(dto.message, lastKnownLang);
    conv.language = lang;

    const currentOnboarding = conv.onboarding ?? buildInitialOnboardingState({ fullName: customerName });
    const hasActiveQuoteOrConfirmation =
      conv.draftCheckout?.orderState === 'AWAITING_CONFIRMATION' || Boolean(conv.draftCheckout?.confirmationHash);
    const skipOnboardingForOrderAction =
      (hasActiveQuoteOrConfirmation && isExplicitConfirmationMessage(dto.message)) ||
      (Boolean(customerId ?? conv.persistedCustomerId) &&
        /^(?:التأكد\s+من\s+طلبي|طلباتي|حالة\s+طلبي|حالة\s+طلباتي|check\s+my\s+order|my\s+orders|order\s+status)$/i.test(
          dto.message.trim(),
        ));
    const onboardingOutcome = skipOnboardingForOrderAction
      ? {
          nextState: currentOnboarding,
          handled: false,
          profileUpdated: false,
          shouldStartDiscovery: false,
        }
      : processOnboardingTurn({
          message: dto.message,
          lang,
          state: currentOnboarding,
          isFirstTurn: conv.turns.length === 0,
        });
    conv.onboarding = onboardingOutcome.nextState;
    let pricesUnlocked =
      computeBusinessQualified(conv.onboarding) ||
      (Boolean(customerId) && (await this.isBusinessQualified(customerId, conv.id)));

    const userTurn: StorefrontTurn = {
      id: randomUUID(),
      role: 'user',
      text: dto.message.trim(),
      language: lang,
      ...(clientMessageId ? { clientMessageId } : {}),
      createdAt: new Date().toISOString(),
    };

    const returningAction: {
      replyText: string;
      pricesUnlocked: boolean;
      choices?: StorefrontChoice[];
      verificationUrl?: string;
      verificationPhoneDisplay?: string;
    } | null = onboardingOutcome.checkNewCustomerPhone
      ? await this.handleNewCustomerPhoneCheck(conv, lang, onboardingOutcome.checkNewCustomerPhone.normalizedPhone)
      : onboardingOutcome.lookupReturningCustomer
        ? await this.handleReturningCustomerLookup(conv, lang, onboardingOutcome.lookupReturningCustomer)
        : onboardingOutcome.checkInboundVerification
          ? await this.handleInboundVerificationCheck(conv, lang)
          : onboardingOutcome.verifyReturningOtp
            ? await this.handleReturningOtpVerify(conv, lang, onboardingOutcome.verifyReturningOtp.otpCode)
            : onboardingOutcome.resendReturningOtp
              ? await this.handleReturningOtpResend(conv, lang)
              : null;

    if (returningAction) {
      pricesUnlocked = returningAction.pricesUnlocked;
      if (pricesUnlocked) {
        await this.rehydrateRecentProductsIfUnlocked(conv, true);
      }
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: returningAction.replyText,
        language: lang,
        ...(returningAction.choices?.length ? { choices: returningAction.choices } : {}),
        ...(returningAction.verificationUrl
          ? { verificationUrl: returningAction.verificationUrl, waUrl: returningAction.verificationUrl }
          : {}),
        ...(returningAction.verificationPhoneDisplay
          ? { verificationPhoneDisplay: returningAction.verificationPhoneDisplay }
          : {}),
        orderSummary: null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);

      return {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: null,
        createdOrder: null,
      };
    }

    if (onboardingOutcome.profileUpdated || this.isReadyForCustomerPersistence(conv.onboarding)) {
      await this.persistOnboardingProfile(customerId, guestSessionId, conv);
    }

    if (onboardingOutcome.handled && onboardingOutcome.replyText) {
      const choices = onboardingOutcome.choices ?? buildStepChoices(conv.onboarding.stage, lang);
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: onboardingOutcome.replyText,
        language: lang,
        ...(choices?.length ? { choices } : {}),
        orderSummary: null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);

      return {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: null,
        createdOrder: null,
      };
    }

    const effectiveCustomerId = customerId ?? conv.persistedCustomerId ?? null;
    const allowOrderConfirmation =
      pricesUnlocked && Boolean(conv.draftCheckout.confirmationHash) && isExplicitConfirmationMessage(dto.message);

    const ctx: WebsiteToolContext = {
      conversationId: conv.id,
      customerId: effectiveCustomerId,
      lang,
      pricesUnlocked,
      allowOrderConfirmation,
      discoveredProducts: new Map(conv.recentProducts.map((p) => [p.productId, p])),
      draftCheckout: { ...(conv.draftCheckout ?? {}) },
    };

    const effectiveMessage = onboardingOutcome.shouldStartDiscovery
      ? pricesUnlocked
        ? lang === 'ar'
          ? 'تمام، اكتملت بيانات نشاطكم. اعرض لي الآن المنتجات المتوفرة وأسعارها في الكتالوج'
          : 'Great, business details are complete. Show me the available products and their prices in the catalog'
        : lang === 'ar'
          ? 'اعرض لي المنتجات المتوفرة حالياً بدون أسعار لأنني عميل فردي'
          : 'Show me available products without prices since business details are not registered'
      : dto.message;

    const trimmedEffective = effectiveMessage.trim();
    let hasCapturedPhone = Boolean(effectiveCustomerId || conv.onboarding?.customerPhone);
    if (
      !onboardingOutcome.shouldStartDiscovery &&
      ctx.draftCheckout.orderState !== 'AWAITING_TRANSFER_REF' &&
      looksLikePhoneInput(trimmedEffective)
    ) {
      if (hasCapturedPhone) {
        if (effectiveCustomerId && pricesUnlocked) {
          const summaryRes = await this.tools.buildAuthoritativeSummary(ctx);
          if (summaryRes.ok === true && summaryRes.summary) {
            ctx.latestOrderSummary = summaryRes.summary as StorefrontOrderSummaryView;
          }
        }
        const alreadySavedText =
          lang === 'ar'
            ? 'رقم هاتفك مسجل لدينا بالفعل ✅ يمكنك متابعة طلبك أو إضافة المنتجات إلى السلة مباشرة.'
            : 'Your phone number is already saved ✅ You can continue your order or add products to your cart directly.';
        const assistantTurn: StorefrontTurn = {
          id: randomUUID(),
          role: 'assistant',
          text: alreadySavedText,
          language: lang,
          orderSummary: ctx.latestOrderSummary ?? null,
          createdOrder: null,
          createdAt: new Date().toISOString(),
        };
        conv.turns.push(userTurn, assistantTurn);
        await this.saveConversation(conv);
        const response: StorefrontChatResult = {
          conversationId: conv.id,
          guestSessionId,
          language: lang,
          usedFallback: false,
          pricesUnlocked,
          onboarding: conv.onboarding,
          turn: assistantTurn,
          recentProducts: conv.recentProducts,
          orderSummary: ctx.latestOrderSummary ?? null,
          createdOrder: null,
        };
        if (clientMessageId) {
          await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
        }
        return response;
      }

      const normalizedPhone = normalizeStorefrontPhone(trimmedEffective);
      if (!normalizedPhone) {
        const invalidMsg =
          lang === 'ar'
            ? 'يرجى كتابة رقم هاتف صحيح مع رمز الدولة (مثال: +967771234567 أو 00967771234567).'
            : 'Please enter a valid mobile number with country code (e.g. +967771234567 or 00967771234567).';
        const assistantTurn: StorefrontTurn = {
          id: randomUUID(),
          role: 'assistant',
          text: invalidMsg,
          language: lang,
          phoneRequired: true,
          orderSummary: null,
          createdOrder: null,
          createdAt: new Date().toISOString(),
        };
        conv.turns.push(userTurn, assistantTurn);
        await this.saveConversation(conv);
        return {
          conversationId: conv.id,
          guestSessionId,
          language: lang,
          usedFallback: false,
          pricesUnlocked,
          onboarding: conv.onboarding,
          turn: assistantTurn,
          recentProducts: conv.recentProducts,
          orderSummary: null,
          createdOrder: null,
        };
      }

      const existingMatch = await this.handleNewCustomerPhoneCheck(conv, lang, normalizedPhone);
      if (existingMatch) {
        pricesUnlocked = existingMatch.pricesUnlocked;
        const assistantTurn: StorefrontTurn = {
          id: randomUUID(),
          role: 'assistant',
          text: existingMatch.replyText,
          language: lang,
          ...(existingMatch.choices?.length === 2 ? { choices: existingMatch.choices } : {}),
          orderSummary: null,
          createdOrder: null,
          createdAt: new Date().toISOString(),
        };
        conv.turns.push(userTurn, assistantTurn);
        await this.saveConversation(conv);
        return {
          conversationId: conv.id,
          guestSessionId,
          language: lang,
          usedFallback: false,
          pricesUnlocked,
          onboarding: conv.onboarding,
          turn: assistantTurn,
          recentProducts: conv.recentProducts,
          orderSummary: null,
          createdOrder: null,
        };
      }

      conv.onboarding = {
        ...(conv.onboarding ?? buildInitialOnboardingState()),
        customerPhone: normalizedPhone,
      };
      await this.persistOnboardingProfile(customerId, guestSessionId, conv);
      hasCapturedPhone = Boolean(customerId ?? conv.persistedCustomerId ?? conv.onboarding.customerPhone);
      const nextCustomerId = customerId ?? conv.persistedCustomerId ?? null;
      if (nextCustomerId && pricesUnlocked) {
        ctx.customerId = nextCustomerId;
        const summaryRes = await this.tools.buildAuthoritativeSummary(ctx);
        if (summaryRes.ok === true && summaryRes.summary) {
          ctx.latestOrderSummary = summaryRes.summary as StorefrontOrderSummaryView;
        }
      }
      const savedMsg =
        lang === 'ar'
          ? 'تم تسجيل رقم هاتفك بنجاح ✅ يمكنك الآن إضافة المنتجات أو متابعة طلبك مباشرة.'
          : 'Your phone number has been saved ✅ You can now add products or continue your order directly.';
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: savedMsg,
        language: lang,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      const response: StorefrontChatResult = {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
      if (clientMessageId) {
        await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
      }
      return response;
    }

    const isEditAddressWebIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:تعديل\s+العنوان|تغيير\s+العنوان|edit\s+address|change\s+address)$/i.test(trimmedEffective);
    const isChangePaymentWebIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:تغيير\s+طريقة\s+الدفع|تعديل\s+طريقة\s+الدفع|change\s+payment|edit\s+payment)$/i.test(trimmedEffective);

    if (isEditAddressWebIntent || isChangePaymentWebIntent) {
      ctx.draftCheckout.confirmationHash = undefined;
      ctx.draftCheckout.quoteHash = undefined;
      ctx.draftCheckout.orderState = isEditAddressWebIntent ? 'AWAITING_ADDRESS' : 'AWAITING_PAYMENT_METHOD';
      conv.draftCheckout = ctx.draftCheckout;
      const msg = isEditAddressWebIntent
        ? lang === 'ar'
          ? 'حسناً، اكتب عنوان التوصيل الجديد (المدينة، الحي، أقرب معلم) وسأحدّث ملخص الطلب فوراً.'
          : 'Sure, send your updated delivery address (city, area, landmark) and I will update your order summary right away.'
        : lang === 'ar'
          ? 'اختر طريقة الدفع المناسبة (الدفع عند الاستلام، الكريمي، أو تحويل بنكي):'
          : 'Choose your preferred payment method (Cash on Delivery, Kuraimi, or Bank Transfer):';
      const payChoices: StorefrontChoice[] | undefined = isChangePaymentWebIntent
        ? lang === 'ar'
          ? [
              { label: 'الدفع عند الاستلام', value: 'الدفع عند الاستلام' },
              { label: 'الكريمي', value: 'الكريمي' },
              { label: 'تحويل بنكي', value: 'تحويل بنكي' },
            ]
          : [
              { label: 'Cash on Delivery', value: 'Cash on Delivery' },
              { label: 'Kuraimi', value: 'Kuraimi' },
              { label: 'Bank Transfer', value: 'Bank Transfer' },
            ]
        : undefined;
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: msg,
        language: lang,
        orderState: ctx.draftCheckout.orderState,
        ...(payChoices ? { choices: payChoices } : {}),
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      return {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
    }

    const isCheckMyOrderIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:التأكد\s+من\s+طلبي|طلباتي|حالة\s+طلبي|حالة\s+طلباتي|check\s+my\s+order|my\s+orders|order\s+status)$/i.test(
        trimmedEffective,
      );

    if (isCheckMyOrderIntent) {
      let statusText = '';
      if (!effectiveCustomerId) {
        statusText =
          lang === 'ar'
            ? 'يرجى تزويدي برقم هاتفك المسجل هنا في المحادثة للتحقق من طلباتك.'
            : 'Please share your registered phone number here in the chat so I can check your orders.';
      } else {
        const statusRes = await this.tools.executeTool('get_order_status', {}, ctx);
        let recent = Array.isArray(statusRes.recentOrders)
          ? (statusRes.recentOrders as Array<{ orderNumber: string; status: string; totalAmount: string | number; currency: string }>)
          : [];
        if (!recent.length && conv.onboarding?.customerPhone && typeof this.prisma?.order?.findMany === 'function') {
          const phoneVariants = this.buildPhoneLookupVariants(conv.onboarding.customerPhone);
          if (phoneVariants.length) {
            const byPhone = await this.prisma.order.findMany({
              where: { customer: { phone: { in: phoneVariants } } },
              orderBy: { placedAt: 'desc' },
              take: 5,
              select: { orderNumber: true, status: true, totalAmount: true, currency: true },
            });
            recent = byPhone.map((o) => ({
              orderNumber: o.orderNumber,
              status: o.status,
              totalAmount: String(o.totalAmount),
              currency: o.currency,
            }));
          }
        }
        if (!recent.length) {
          statusText =
            lang === 'ar'
              ? 'لا توجد طلبات مسجلة لديك حالياً. يمكنك تصفح العروض وإضافة منتجات لبدء طلب جديد!'
              : 'You have no orders recorded yet. You can browse offers and add products to start a new order!';
        } else {
          const lines = recent.map(
            (o, idx) => `${idx + 1}. ${o.orderNumber} — ${o.status} (${String(o.totalAmount)} ${o.currency})`,
          );
          statusText = lang === 'ar' ? `طلباتك الأخيرة:\n${lines.join('\n')}` : `Your recent orders:\n${lines.join('\n')}`;
        }
      }
      const choices: StorefrontChoice[] =
        lang === 'ar'
          ? [{ label: 'إضافة طلب جديد', value: 'إضافة طلب جديد' }]
          : [{ label: 'New Order', value: 'New Order' }];
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: statusText,
        language: lang,
        choices,
        orderSummary: null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      const response: StorefrontChatResult = {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: null,
        createdOrder: null,
      };
      if (clientMessageId) {
        await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
      }
      return response;
    }

    const isConfirmOrderWebIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      pricesUnlocked &&
      isExplicitConfirmationMessage(trimmedEffective) &&
      (ctx.draftCheckout.orderState === 'AWAITING_CONFIRMATION' || Boolean(ctx.draftCheckout.confirmationHash));

    if (isConfirmOrderWebIntent) {
      if (!ctx.draftCheckout.confirmationHash && effectiveCustomerId) {
        await this.tools.buildAuthoritativeSummary(ctx);
      }
      if (ctx.draftCheckout.confirmationHash && effectiveCustomerId) {
        ctx.customerId = effectiveCustomerId;
        ctx.allowOrderConfirmation = true;
        const confirmRes = await this.tools.confirmOrder({ confirmed: true }, ctx);
        if (confirmRes.ok === true && ctx.createdOrder) {
          ctx.draftCheckout = { orderState: 'IDLE' };
          conv.draftCheckout = { orderState: 'IDLE' };
          ctx.latestOrderSummary = undefined;
          const okText =
            lang === 'ar'
              ? `تم اعتماد طلبك بنجاح! رقم الطلب: ${ctx.createdOrder.orderNumber}\nالإجمالي: ${ctx.createdOrder.totalAmount} ${ctx.createdOrder.currency}`
              : `Your order has been confirmed! Order number: ${ctx.createdOrder.orderNumber}\nTotal: ${ctx.createdOrder.totalAmount} ${ctx.createdOrder.currency}`;
          const choices: StorefrontChoice[] =
            lang === 'ar'
              ? [
                  { label: 'التأكد من طلبي', value: 'التأكد من طلبي' },
                  { label: 'إضافة طلب جديد', value: 'إضافة طلب جديد' },
                ]
              : [
                  { label: 'Check My Order', value: 'Check My Order' },
                  { label: 'New Order', value: 'New Order' },
                ];
          const assistantTurn: StorefrontTurn = {
            id: randomUUID(),
            role: 'assistant',
            text: okText,
            language: lang,
            orderState: 'IDLE',
            choices,
            orderSummary: null,
            createdOrder: ctx.createdOrder,
            createdAt: new Date().toISOString(),
          };
          conv.turns.push(userTurn, assistantTurn);
          await this.saveConversation(conv);
          const response: StorefrontChatResult = {
            conversationId: conv.id,
            guestSessionId,
            language: lang,
            usedFallback: false,
            pricesUnlocked,
            onboarding: conv.onboarding,
            turn: assistantTurn,
            recentProducts: conv.recentProducts,
            orderSummary: null,
            createdOrder: ctx.createdOrder,
          };
          if (clientMessageId) {
            await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
          }
          return response;
        }

        conv.draftCheckout = ctx.draftCheckout;
        const failText =
          typeof confirmRes.message === 'string' && confirmRes.message.trim()
            ? confirmRes.message
            : lang === 'ar'
              ? 'تعذر اعتماد الطلب حالياً. يرجى مراجعة ملخص الطلب وتفاصيل التوصيل والدفع ثم المحاولة مرة أخرى.'
              : 'Could not confirm the order right now. Please review your order summary, delivery, and payment details and try again.';
        const assistantTurn: StorefrontTurn = {
          id: randomUUID(),
          role: 'assistant',
          text: failText,
          language: lang,
          ...(ctx.draftCheckout.orderState ? { orderState: ctx.draftCheckout.orderState } : {}),
          orderSummary: ctx.latestOrderSummary ?? null,
          createdOrder: null,
          createdAt: new Date().toISOString(),
        };
        conv.turns.push(userTurn, assistantTurn);
        await this.saveConversation(conv);
        const response: StorefrontChatResult = {
          conversationId: conv.id,
          guestSessionId,
          language: lang,
          usedFallback: false,
          pricesUnlocked,
          onboarding: conv.onboarding,
          turn: assistantTurn,
          recentProducts: conv.recentProducts,
          orderSummary: ctx.latestOrderSummary ?? null,
          createdOrder: null,
        };
        if (clientMessageId) {
          await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
        }
        return response;
      }

      conv.draftCheckout = ctx.draftCheckout;
      const missingText =
        lang === 'ar'
          ? 'يرجى استكمال تفاصيل التوصيل وطريقة الدفع في ملخص الطلب قبل الاعتماد.'
          : 'Please complete your delivery and payment details in the order summary before confirming.';
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: missingText,
        language: lang,
        ...(ctx.draftCheckout.orderState ? { orderState: ctx.draftCheckout.orderState } : {}),
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      const response: StorefrontChatResult = {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
      if (clientMessageId) {
        await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
      }
      return response;
    }

    const isGoToCartIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:الانتقال\s+(?:إلى|الى)\s+السلة(?:\s+والفاتورة)?|عرض\s+السلة|السلة\s+والفاتورة|سلتي|عرض\s+سلتي|go\s+to\s+cart(?:\s*(?:&|and)\s*invoice)?|view\s+cart|my\s+cart)$/i.test(
        trimmedEffective,
      );
    const isAddAnotherIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:إضافة\s+منتج(?:\s+آخر)?|اضافة\s+منتج(?:\s+اخر)?|منتج\s+آخر|add\s+(?:another(?:\s+product|\s+item)?|product|more\s+items))$/i.test(
        trimmedEffective,
      );
    const isContinueCheckoutWebIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:الاستمرار\s+في\s+إكمال\s+الطلب|إكمال\s+الطلب|اكمال\s+الطلب|continue\s+checkout)$/i.test(trimmedEffective);
    const isCheckOrdersWebIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:طلباتي|حالة\s+طلباتي|التأكد\s+من\s+طلبي|my\s+orders|order\s+status|check\s+my\s+order)$/i.test(trimmedEffective);
    const isBrowseOffersWebIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:إضافة\s+طلب\s+جديد|اضافة\s+طلب\s+جديد|تصفح\s+العروض|العروض|browse\s+offers|new\s+order)$/i.test(
        trimmedEffective,
      );

    if (isCheckOrdersWebIntent) {
      let ordersList: Array<{ orderNumber: string; status: string; totalAmount: unknown; currency: string }> = [];
      if (effectiveCustomerId && this.prisma) {
        ordersList = await this.prisma.order.findMany({
          where: { customerId: effectiveCustomerId },
          orderBy: { placedAt: 'desc' },
          take: 5,
          select: { orderNumber: true, status: true, totalAmount: true, currency: true },
        });
      }
      const ordersText = ordersList.length
        ? lang === 'ar'
          ? `طلباتك الأخيرة:\n${ordersList.map((o, i) => `${i + 1}. ${o.orderNumber} — ${o.status} (${String(o.totalAmount)} ${o.currency})`).join('\n')}`
          : `Your recent orders:\n${ordersList.map((o, i) => `${i + 1}. ${o.orderNumber} — ${o.status} (${String(o.totalAmount)} ${o.currency})`).join('\n')}`
        : lang === 'ar'
          ? 'لا توجد طلبات مسجلة لديك حالياً. يمكنك تصفح العروض وإضافة منتجات لبدء طلب جديد!'
          : 'You have no orders recorded yet. Browse our offers to start a new order!';
      const orderChoices: StorefrontChoice[] =
        lang === 'ar'
          ? [
              { label: 'إضافة طلب جديد', value: 'إضافة طلب جديد' },
              { label: 'سلتي', value: 'سلتي' },
            ]
          : [
              { label: 'New Order', value: 'New Order' },
              { label: 'My Cart', value: 'My Cart' },
            ];
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: ordersText,
        language: lang,
        choices: orderChoices,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      return {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
    }

    if (isBrowseOffersWebIntent) {
      const searchRes = await this.tools.searchProducts({ query: '', limit: 4 }, ctx);
      const offerCards = Array.isArray(searchRes.products) ? (searchRes.products as StorefrontProductCard[]) : [];
      const offerText = offerCards.length
        ? lang === 'ar'
          ? 'إليك أبرز المنتجات والعروض المتوفرة حالياً! اختر أي منتج لإضافته إلى السلة:'
          : 'Here are our current available products and offers! Tap any product to add it to your cart:'
        : lang === 'ar'
          ? 'اكتب اسم المنتج الذي تبحث عنه وسأعرضه لك فوراً.'
          : 'Type the product name you are looking for and I will show it right away.';
      for (const c of [...offerCards].reverse()) {
        conv.recentProducts = [c, ...conv.recentProducts.filter((p) => p.productId !== c.productId)].slice(0, 8);
      }
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: offerText,
        language: lang,
        productCards: offerCards.length ? offerCards : undefined,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      return {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
    }

    const isDeliveryHomeIntent =
      effectiveCustomerId &&
      pricesUnlocked &&
      /^(?:توصيل\s+للمنزل|التوصيل\s+للمنزل|delivery_home|home\s+delivery)$/i.test(trimmedEffective);
    const isPickupPointIntent =
      effectiveCustomerId &&
      pricesUnlocked &&
      /^(?:نقطة\s+استلام|الاستلام\s+من\s+نقطة|pickup_point|pickup\s+point)$/i.test(trimmedEffective);
    const isEditAddressIntent =
      effectiveCustomerId &&
      pricesUnlocked &&
      /^(?:تعديل\s+العنوان|edit_address|change\s+address)$/i.test(trimmedEffective);
    const isChangePaymentIntent =
      effectiveCustomerId &&
      pricesUnlocked &&
      /^(?:تغيير\s+طريقة\s+الدفع|change_payment|change\s+payment)$/i.test(trimmedEffective);

    if (isDeliveryHomeIntent || isEditAddressIntent) {
      const summaryRes = await this.tools.buildAuthoritativeSummary(ctx);
      if (summaryRes.ok === true && summaryRes.summary) {
        ctx.latestOrderSummary = summaryRes.summary as StorefrontOrderSummaryView;
      }
      ctx.draftCheckout.deliveryMethod = DeliveryMethod.HOME_DELIVERY;
      ctx.draftCheckout.orderState = 'AWAITING_ADDRESS';
      ctx.draftCheckout.confirmationHash = undefined;
      conv.draftCheckout = ctx.draftCheckout;
      const msg =
        lang === 'ar'
          ? 'تمام! أرسل عنوان التوصيل بالتفصيل (المدينة، الحي، الشارع، وأي ملاحظات).'
          : 'Great! Please share your detailed delivery address (city, area, street, and notes).';
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: msg,
        language: lang,
        orderState: 'AWAITING_ADDRESS',
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      return {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
    }

    if (isPickupPointIntent || isChangePaymentIntent) {
      const summaryRes = await this.tools.buildAuthoritativeSummary(ctx);
      if (summaryRes.ok === true && summaryRes.summary) {
        ctx.latestOrderSummary = summaryRes.summary as StorefrontOrderSummaryView;
      }
      if (isPickupPointIntent) {
        ctx.draftCheckout.deliveryMethod = DeliveryMethod.PICKUP_POINT;
      }
      ctx.draftCheckout.orderState = 'AWAITING_PAYMENT_METHOD';
      ctx.draftCheckout.confirmationHash = undefined;
      conv.draftCheckout = ctx.draftCheckout;
      const paymentActions: StorefrontAction[] =
        lang === 'ar'
          ? [
              { id: 'PAY_COD', label: 'الدفع عند الاستلام (COD)', value: 'الدفع عند الاستلام' },
              { id: 'PAY_KURAIMI', label: 'الكريمي (KURAIMI)', value: 'الكريمي' },
              { id: 'PAY_BANK_TRANSFER', label: 'تحويل بنكي (BANK_TRANSFER)', value: 'تحويل بنكي' },
            ]
          : [
              { id: 'PAY_COD', label: 'Cash on Delivery (COD)', value: 'Cash on Delivery' },
              { id: 'PAY_KURAIMI', label: 'Kuraimi (KURAIMI)', value: 'Kuraimi' },
              { id: 'PAY_BANK_TRANSFER', label: 'Bank Transfer (BANK_TRANSFER)', value: 'Bank Transfer' },
            ];
      const msg =
        lang === 'ar'
          ? 'اختر طريقة الدفع المناسبة لإصدار الفاتورة النهائية:'
          : 'Choose your preferred payment method to prepare your final invoice:';
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: msg,
        language: lang,
        orderState: 'AWAITING_PAYMENT_METHOD',
        actions: paymentActions,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      return {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
    }

    const isUseSavedAddressIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:اعتماد\s+العنوان(?:\s+المحفوظ)?|use\s+saved\s+address)$/i.test(trimmedEffective);
    const isAddNewAddressIntent =
      !onboardingOutcome.shouldStartDiscovery &&
      /^(?:إضافة\s+عنوان(?:\s+جديد)?|اضافة\s+عنوان(?:\s+جديد)?|add\s+(?:new\s+)?address)$/i.test(trimmedEffective);
    const isAddressSubmission =
      !onboardingOutcome.shouldStartDiscovery &&
      ctx.draftCheckout.orderState === 'AWAITING_ADDRESS' &&
      !isAddNewAddressIntent &&
      !isUseSavedAddressIntent &&
      !isAddAnotherIntent &&
      !isGoToCartIntent &&
      !isContinueCheckoutWebIntent &&
      trimmedEffective.length >= 3;

    if (isUseSavedAddressIntent || isAddNewAddressIntent || isAddressSubmission) {
      let reply = '';
      let actions: StorefrontAction[] | undefined;
      let addressFormRequired = false;

      if (isAddNewAddressIntent) {
        ctx.draftCheckout.orderState = 'AWAITING_ADDRESS';
        conv.draftCheckout = ctx.draftCheckout;
        addressFormRequired = true;
        reply =
          lang === 'ar'
            ? 'أدخل تفاصيل عنوان التوصيل (المدينة، الشارع، أقرب معلم) في النموذج أدناه:'
            : 'Please enter your delivery address details (City, Street, Landmark) below:';
        actions = [
          {
            id: 'add_new_address',
            label: lang === 'ar' ? 'إضافة عنوان' : 'Add Address',
            value: lang === 'ar' ? 'إضافة عنوان جديد' : 'Add new address',
          },
        ];
      } else if (isUseSavedAddressIntent && ctx.draftCheckout.savedAddressId) {
        ctx.draftCheckout.deliveryMethod = DeliveryMethod.HOME_DELIVERY;
        ctx.draftCheckout.addressId = ctx.draftCheckout.savedAddressId;
        ctx.draftCheckout.orderState = 'AWAITING_PAYMENT_METHOD';
        conv.draftCheckout = ctx.draftCheckout;
        reply =
          lang === 'ar'
            ? 'تم اعتماد عنوانك المحفوظ ✅ اختر طريقة الدفع المناسبة:'
            : 'Saved address confirmed ✅ Choose your payment method:';
        actions = deriveSmartActions('AWAITING_PAYMENT_METHOD', 'payment', lang, { hasItems: true });
      } else {
        const cleanedAddr = trimmedEffective.replace(/^(?:العنوان|address)\s*:\s*/i, '').trim();
        const parts = cleanedAddr
          .split(/[،,|]+/)
          .map((p) => p.trim())
          .filter(Boolean);
        const city = parts[0] || cleanedAddr;
        const street = parts[1] || cleanedAddr;
        const landmark = parts[2] || '';
        ctx.draftCheckout.deliveryMethod = DeliveryMethod.HOME_DELIVERY;
        ctx.draftCheckout.city = city;
        ctx.draftCheckout.street = street;
        ctx.draftCheckout.area = landmark || city;
        ctx.draftCheckout.addressDescription = cleanedAddr;
        if (effectiveCustomerId && typeof this.prisma?.customerAddress?.create === 'function') {
          try {
            const saved = await this.prisma.customerAddress.create({
              data: {
                customerId: effectiveCustomerId,
                recipientName: conv.onboarding?.customerName || 'Customer',
                phone: conv.onboarding?.customerPhone || '',
                city,
                street,
                district: landmark || null,
              },
              select: { id: true },
            });
            ctx.draftCheckout.addressId = saved.id;
            ctx.draftCheckout.savedAddressId = saved.id;
          } catch {
            // Optional address book save; checkout proceeds with inline deliveryDetails
          }
        }
        ctx.draftCheckout.orderState = 'AWAITING_PAYMENT_METHOD';
        conv.draftCheckout = ctx.draftCheckout;
        reply =
          lang === 'ar'
            ? 'تم حفظ عنوان التوصيل ✅ اختر طريقة الدفع المناسبة:'
            : 'Delivery address saved ✅ Choose your payment method:';
        actions = deriveSmartActions('AWAITING_PAYMENT_METHOD', 'payment', lang, { hasItems: true });
      }

      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: reply,
        language: lang,
        orderState: ctx.draftCheckout.orderState,
        ...(addressFormRequired ? { addressFormRequired: true } : {}),
        ...(actions ? { actions } : {}),
        orderSummary: null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      const response: StorefrontChatResult = {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: null,
        createdOrder: null,
      };
      if (clientMessageId) {
        await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
      }
      return response;
    }

    const parsedPayBranch = (() => {
      const t = trimmedEffective.toLowerCase();
      if (/^(?:الدفع\s+عند\s+الاستلام|كاش|نقد|cash\s+on\s+delivery|cod)$/i.test(t)) return 'COD' as const;
      if (/^(?:محفظة\s*\/\s*الكريمي|الكريمي|محفظة|kuraimi)$/i.test(t)) return 'KURAIMI' as const;
      if (/^(?:تحويل\s+بنكي|بنكي|bank\s+transfer)$/i.test(t)) return 'BANK_TRANSFER' as const;
      return null;
    })();

    if (ctx.draftCheckout.orderState === 'AWAITING_PAYMENT_METHOD' && parsedPayBranch) {
      if (parsedPayBranch === 'COD') {
        ctx.draftCheckout.paymentMethodCode = 'COD';
        ctx.draftCheckout.legacyPaymentMethod = PaymentMethod.CASH_ON_DELIVERY;
        ctx.draftCheckout.orderState = 'AWAITING_CONFIRMATION';
        if (effectiveCustomerId && pricesUnlocked) {
          ctx.customerId = effectiveCustomerId;
          await this.tools.calculateCart(
            {
              deliveryMethod: ctx.draftCheckout.deliveryMethod ?? DeliveryMethod.HOME_DELIVERY,
              addressId: ctx.draftCheckout.addressId,
              city: ctx.draftCheckout.city,
              street: ctx.draftCheckout.street,
              area: ctx.draftCheckout.area,
              addressDescription: ctx.draftCheckout.addressDescription,
              legacyPaymentMethod: PaymentMethod.CASH_ON_DELIVERY,
            },
            ctx,
          );
        }
        conv.draftCheckout = ctx.draftCheckout;
        const summary = ctx.latestOrderSummary ?? null;
        const actions = deriveSmartActions('AWAITING_CONFIRMATION', 'awaiting_confirmation', lang, {
          hasItems: Boolean(summary?.items.length),
        });
        const msg =
          lang === 'ar'
            ? 'تم اختيار الدفع عند الاستلام ✅ راجع ملخص الطلب واضغط على زر «تأكيد الطلب» لإتمام طلبك.'
            : 'Cash on Delivery selected ✅ Review your order summary and tap "Confirm Order" to place your order.';
        const assistantTurn: StorefrontTurn = {
          id: randomUUID(),
          role: 'assistant',
          text: msg,
          language: lang,
          orderState: 'AWAITING_CONFIRMATION',
          ...(actions.length ? { actions } : {}),
          orderSummary: summary,
          createdOrder: null,
          createdAt: new Date().toISOString(),
        };
        conv.turns.push(userTurn, assistantTurn);
        await this.saveConversation(conv);
        const response: StorefrontChatResult = {
          conversationId: conv.id,
          guestSessionId,
          language: lang,
          usedFallback: false,
          pricesUnlocked,
          onboarding: conv.onboarding,
          turn: assistantTurn,
          recentProducts: conv.recentProducts,
          orderSummary: summary,
          createdOrder: null,
        };
        if (clientMessageId) {
          await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
        }
        return response;
      }

      // KURAIMI or BANK_TRANSFER -> AWAITING_TRANSFER_REF
      ctx.draftCheckout.paymentMethodCode = parsedPayBranch;
      ctx.draftCheckout.legacyPaymentMethod = PaymentMethod.BANK_TRANSFER;
      ctx.draftCheckout.orderState = 'AWAITING_TRANSFER_REF';
      conv.draftCheckout = ctx.draftCheckout;
      const refPrompt =
        lang === 'ar'
          ? 'يرجى إدخال رقم الحوالة أو الإيصال للمتابعة وتأكيد الطلب:'
          : 'Please enter your transfer or receipt reference number to confirm your order:';
      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: refPrompt,
        language: lang,
        orderState: 'AWAITING_TRANSFER_REF',
        transferRefRequired: true,
        orderSummary: null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      const response: StorefrontChatResult = {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: null,
        createdOrder: null,
      };
      if (clientMessageId) {
        await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
      }
      return response;
    }

    if (ctx.draftCheckout.orderState === 'AWAITING_TRANSFER_REF') {
      const asciiRef = trimmedEffective
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[\s-]+/g, '');
      const isValidRef = /^[A-Za-z0-9]{4,40}$/.test(asciiRef);
      if (!isValidRef) {
        const invalidRefMsg =
          lang === 'ar'
            ? 'يرجى إدخال رقم حوالة أو إيصال صحيح (4 أرقام/حروف على الأقل).'
            : 'Please enter a valid transfer/receipt reference (at least 4 alphanumeric characters).';
        const assistantTurn: StorefrontTurn = {
          id: randomUUID(),
          role: 'assistant',
          text: invalidRefMsg,
          language: lang,
          orderState: 'AWAITING_TRANSFER_REF',
          transferRefRequired: true,
          orderSummary: null,
          createdOrder: null,
          createdAt: new Date().toISOString(),
        };
        conv.turns.push(userTurn, assistantTurn);
        await this.saveConversation(conv);
        const response: StorefrontChatResult = {
          conversationId: conv.id,
          guestSessionId,
          language: lang,
          usedFallback: false,
          pricesUnlocked,
          onboarding: conv.onboarding,
          turn: assistantTurn,
          recentProducts: conv.recentProducts,
          orderSummary: null,
          createdOrder: null,
        };
        if (clientMessageId) {
          await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
        }
        return response;
      }

      ctx.draftCheckout.transferRef = asciiRef;
      ctx.draftCheckout.notes = [ctx.draftCheckout.notes, `رقم الحوالة/الإيصال: ${asciiRef}`].filter(Boolean).join(' | ');
      if (effectiveCustomerId && pricesUnlocked) {
        ctx.customerId = effectiveCustomerId;
        await this.tools.calculateCart(
          {
            deliveryMethod: ctx.draftCheckout.deliveryMethod ?? DeliveryMethod.HOME_DELIVERY,
            addressId: ctx.draftCheckout.addressId,
            city: ctx.draftCheckout.city,
            street: ctx.draftCheckout.street,
            area: ctx.draftCheckout.area,
            addressDescription: ctx.draftCheckout.addressDescription,
            legacyPaymentMethod: ctx.draftCheckout.legacyPaymentMethod ?? PaymentMethod.BANK_TRANSFER,
            notes: ctx.draftCheckout.notes,
          },
          ctx,
        );
        if (ctx.draftCheckout.confirmationHash) {
          ctx.allowOrderConfirmation = true;
          const confirmRes = await this.tools.confirmOrder(
            { confirmed: true, notes: ctx.draftCheckout.notes },
            ctx,
          );
          if (confirmRes.ok === true && ctx.createdOrder) {
            ctx.draftCheckout = { orderState: 'IDLE' };
            conv.draftCheckout = { orderState: 'IDLE' };
            ctx.latestOrderSummary = undefined;
            const okText =
              lang === 'ar'
                ? `تم اعتماد طلبك بنجاح! رقم الطلب: ${ctx.createdOrder.orderNumber}\nرقم الحوالة: ${asciiRef}\nالإجمالي: ${ctx.createdOrder.totalAmount} ${ctx.createdOrder.currency}`
                : `Your order has been confirmed! Order number: ${ctx.createdOrder.orderNumber}\nTransfer Ref: ${asciiRef}\nTotal: ${ctx.createdOrder.totalAmount} ${ctx.createdOrder.currency}`;
            const choices = deriveSmartActions('IDLE', 'post_order', lang, { hasCreatedOrder: true }).map((a) => ({
              label: a.label,
              value: a.value,
            }));
            const assistantTurn: StorefrontTurn = {
              id: randomUUID(),
              role: 'assistant',
              text: okText,
              language: lang,
              orderState: 'IDLE',
              choices,
              orderSummary: null,
              createdOrder: ctx.createdOrder,
              createdAt: new Date().toISOString(),
            };
            conv.turns.push(userTurn, assistantTurn);
            await this.saveConversation(conv);
            const response: StorefrontChatResult = {
              conversationId: conv.id,
              guestSessionId,
              language: lang,
              usedFallback: false,
              pricesUnlocked,
              onboarding: conv.onboarding,
              turn: assistantTurn,
              recentProducts: conv.recentProducts,
              orderSummary: null,
              createdOrder: ctx.createdOrder,
            };
            if (clientMessageId) {
              await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
            }
            return response;
          }
        }
      }
    }

    if (isGoToCartIntent || isAddAnotherIntent || isContinueCheckoutWebIntent) {
      if ((isGoToCartIntent || isContinueCheckoutWebIntent) && effectiveCustomerId && pricesUnlocked) {
        const summaryRes = await this.tools.buildAuthoritativeSummary(ctx);
        if (summaryRes.ok === true && summaryRes.summary) {
          ctx.latestOrderSummary = summaryRes.summary as StorefrontOrderSummaryView;
        }
      }
      const hasItems = Boolean(ctx.latestOrderSummary && ctx.latestOrderSummary.items.length > 0);
      let addressFormRequired = false;
      let savedAddressActions: StorefrontAction[] | undefined;
      let savedAddressText: string | undefined;

      if (isContinueCheckoutWebIntent && hasItems) {
        if (effectiveCustomerId && typeof this.prisma?.customerAddress?.findFirst === 'function') {
          const savedAddr = await this.prisma.customerAddress.findFirst({
            where: { customerId: effectiveCustomerId, deletedAt: null },
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
            select: { id: true, city: true, street: true, district: true, notes: true },
          });
          ctx.draftCheckout.orderState = 'AWAITING_ADDRESS';
          if (savedAddr) {
            ctx.draftCheckout.savedAddressId = savedAddr.id;
            const landmark = savedAddr.district || savedAddr.notes || '';
            const addrLabel = [savedAddr.city, savedAddr.street, landmark].filter(Boolean).join(', ');
            savedAddressText =
              lang === 'ar'
                ? `وجدنا عنوانك المحفوظ (${addrLabel}). هل تود اعتماده أم إضافة عنوان جديد؟`
                : `We found your saved address (${addrLabel}). Would you like to use it or add a new one?`;
            savedAddressActions =
              lang === 'ar'
                ? [
                    { id: 'use_saved_address', label: `اعتماد العنوان: ${addrLabel}`, value: 'اعتماد العنوان المحفوظ' },
                    { id: 'add_new_address', label: 'إضافة عنوان جديد', value: 'إضافة عنوان جديد' },
                  ]
                : [
                    { id: 'use_saved_address', label: `Use address: ${addrLabel}`, value: 'Use saved address' },
                    { id: 'add_new_address', label: 'Add new address', value: 'Add new address' },
                  ];
          } else {
            addressFormRequired = true;
            savedAddressText =
              lang === 'ar'
                ? 'لإتمام الطلب، يرجى إدخال عنوان التوصيل (المدينة، الشارع، أقرب معلم):'
                : 'To complete your order, please enter your delivery address (City, Street, Landmark):';
            savedAddressActions = [
              {
                id: 'add_new_address',
                label: lang === 'ar' ? 'إضافة عنوان' : 'Add Address',
                value: lang === 'ar' ? 'إضافة عنوان جديد' : 'Add new address',
              },
            ];
          }
          conv.draftCheckout = ctx.draftCheckout;
        } else {
          ctx.draftCheckout.orderState = 'CART_CONFIRMATION';
          conv.draftCheckout = ctx.draftCheckout;
        }
      }

      const quickReplyText = isContinueCheckoutWebIntent
        ? hasItems
          ? savedAddressText ??
            (lang === 'ar'
              ? 'سلتك جاهزة! اختر طريقة الاستلام المناسبة أو أضف منتجاً آخر:'
              : 'Your cart is ready! Choose your preferred fulfillment method or add another item:')
          : lang === 'ar'
            ? 'سلتك فارغة حالياً. اكتب اسم المنتج الذي تبحث عنه وسأعرضه لك فوراً.'
            : 'Your cart is currently empty. Type the product name you are looking for and I will show it right away.'
        : isGoToCartIntent
          ? hasItems
            ? lang === 'ar'
              ? 'إليك ملخص سلتك والفاتورة الحالية أدناه. هل تود إضافة منتج آخر أو إكمال الطلب؟'
              : 'Here is your current cart and invoice summary below. Would you like to add a product or continue checkout?'
            : lang === 'ar'
              ? 'سلتك فارغة حالياً. اكتب اسم المنتج الذي تبحث عنه وسأعرضه لك فوراً.'
              : 'Your cart is currently empty. Type the product name you are looking for and I will show it right away.'
          : lang === 'ar'
            ? 'بكل سرور! اكتب اسم المنتج أو الفئة التي تود إضافتها وسأعرض لك الخيارات المتوفرة.'
            : 'Sure! Type the product name or category you would like to add and I will show you available options.';

      const fulfillmentActions: StorefrontAction[] | undefined =
        isContinueCheckoutWebIntent && hasItems
          ? savedAddressActions ??
            (lang === 'ar'
              ? [
                  { id: 'delivery_home', label: 'توصيل للمنزل', value: 'توصيل للمنزل' },
                  { id: 'pickup_point', label: 'نقطة استلام', value: 'نقطة استلام' },
                  { id: 'add_more_items', label: 'إضافة منتج', value: 'إضافة منتج' },
                ]
              : [
                  { id: 'delivery_home', label: 'Home Delivery', value: 'Home Delivery' },
                  { id: 'pickup_point', label: 'Pickup Point', value: 'Pickup Point' },
                  { id: 'add_more_items', label: 'Add Product', value: 'Add Product' },
                ])
          : undefined;

      const cartChoices: StorefrontChoice[] | undefined =
        isGoToCartIntent && !isContinueCheckoutWebIntent && hasItems
          ? lang === 'ar'
            ? [
                { label: 'إضافة منتج آخر', value: 'إضافة منتج آخر' },
                { label: 'إكمال الطلب', value: 'إكمال الطلب' },
              ]
            : [
                { label: 'Add another product', value: 'Add another product' },
                { label: 'Continue checkout', value: 'Continue checkout' },
              ]
          : undefined;

      const assistantTurn: StorefrontTurn = {
        id: randomUUID(),
        role: 'assistant',
        text: quickReplyText,
        language: lang,
        ...(ctx.draftCheckout.orderState ? { orderState: ctx.draftCheckout.orderState } : {}),
        ...(addressFormRequired ? { addressFormRequired: true } : {}),
        ...(fulfillmentActions ? { actions: fulfillmentActions } : {}),
        ...(cartChoices ? { choices: cartChoices } : {}),
        orderSummary: savedAddressActions ? null : ctx.latestOrderSummary ?? null,
        createdOrder: null,
        createdAt: new Date().toISOString(),
      };
      conv.turns.push(userTurn, assistantTurn);
      await this.saveConversation(conv);
      const response: StorefrontChatResult = {
        conversationId: conv.id,
        guestSessionId,
        language: lang,
        usedFallback: false,
        pricesUnlocked,
        onboarding: conv.onboarding,
        turn: assistantTurn,
        recentProducts: conv.recentProducts,
        orderSummary: savedAddressActions ? null : ctx.latestOrderSummary ?? null,
        createdOrder: null,
      };
      if (clientMessageId) {
        await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
      }
      return response;
    }

    const waCfg = this.config.get<AppConfig['whatsapp']>('whatsapp');
    const model = waCfg?.geminiModel || this.gemini.model || 'gemini-flash-lite-latest';
    const timeoutMs = Math.min(waCfg?.geminiTimeoutMs ?? 12_000, 12_000);
    const maxTokens = waCfg?.geminiMaxTokens ?? 1400;

    let replyText = '';
    let productIdsToShow: string[] = [];
    let usedFallback = false;
    let authRequired = false;
    let cartMutated = false;

    if (!this.gemini.enabled) {
      const fb = await this.deterministicFallback(onboardingOutcome.shouldStartDiscovery ? '' : effectiveMessage, ctx);
      replyText = fb.replyText;
      productIdsToShow = fb.cards.map((c) => c.productId);
      usedFallback = true;
    } else {
      const history: ChatCompletionMessage[] = conv.turns.slice(-10).map((t) => ({
        role: t.role,
        content: t.text.slice(0, 1000),
      }));

      const verifiedName = sanitizeCustomerDisplayName(conv.onboarding.customerName) ?? sanitizeCustomerDisplayName(customerName);
      const slotGuards: SlotGuards = {
        hasName: Boolean(verifiedName),
        hasBusinessActivity: Boolean(conv.onboarding.businessActivity || conv.onboarding.businessName),
        hasNormalizedPhone: Boolean(hasCapturedPhone),
        hasAddress: Boolean(
          ctx.draftCheckout.addressId ||
            ctx.draftCheckout.pickupPointId ||
            ctx.draftCheckout.city ||
            ctx.draftCheckout.area ||
            ctx.draftCheckout.addressDescription,
        ),
        hasPaymentMethod: Boolean(ctx.draftCheckout.paymentMethodId || ctx.draftCheckout.legacyPaymentMethod),
      };
      const stateSummary = JSON.stringify({
        authenticated: Boolean(effectiveCustomerId),
        customerPhoneRegistered: hasCapturedPhone,
        hasCapturedPhone,
        pricesUnlocked,
        slotGuards,
        customerName: verifiedName,
        businessName: conv.onboarding.businessName || undefined,
        businessLocation: conv.onboarding.businessLocation || undefined,
        businessActivity: conv.onboarding.businessActivity || undefined,
        purchasingType: conv.onboarding.purchasingType || undefined,
        customerType: conv.onboarding.customerType || undefined,
        offersDeclined: Boolean(conv.onboarding.offersDeclined),
        preferredLanguage: lang,
        hasPendingConfirmation: Boolean(ctx.draftCheckout.confirmationHash),
        draftCheckout: ctx.draftCheckout,
      });

      const activeTools = effectiveCustomerId && pricesUnlocked
        ? STOREFRONT_TOOL_DEFINITIONS
        : STOREFRONT_TOOL_DEFINITIONS.filter((t) => STOREFRONT_READ_ONLY_TOOLS.has(t.name));

      const priceLockInstruction = pricesUnlocked
        ? '- Business qualification is complete (`pricesUnlocked=true`). You may discuss verified YER prices returned by catalog tools.'
        : '- PRICES ARE LOCKED (`pricesUnlocked=false`). Do NOT state, estimate, or invent any product price or discount. Explain politely that registering business details is required to view prices.';
      const antiRepetitionInstruction =
        '- ANTI-REPETITION: Never ask again for any slot where `slotGuards.<flag>` is `true` (name, business activity, phone, address, or payment method).';

      const messages: ChatCompletionMessage[] = [
        {
          role: 'system',
          content: `${COMMERCE_SYSTEM_PROMPT}\n${WEBSITE_ADDENDUM}\n${priceLockInstruction}\n${antiRepetitionInstruction}\n\nCURRENT_SESSION_STATE:\n${stateSummary}`,
        },
        ...history,
        { role: 'user', content: defangTags(effectiveMessage) },
      ];

      try {
        const completion = await this.gemini.chat(messages, {
          model,
          timeoutMs,
          maxTokens,
          temperature: 0.25,
          tools: activeTools,
          maxToolRounds: 3,
          executeTool: async (name, args) => {
            const res = await this.tools.executeTool(name, args, ctx);
            if (res.errorCode === 'AUTH_REQUIRED') authRequired = true;
            if ((name === 'add_to_cart' || name === 'update_cart') && res.ok === true) {
              cartMutated = true;
            }
            return res;
          },
        });
        const parsed = parseStorefrontOutput(completion.content);
        replyText = scrubPersonalData(parsed.replyText).slice(0, 3500);
        productIdsToShow = parsed.productIdsToShow;
      } catch (err) {
        this.logger.warn(`Storefront Gemini failed (${(err as Error).message}); using catalog fallback.`);
        const fb = await this.deterministicFallback(onboardingOutcome.shouldStartDiscovery ? '' : effectiveMessage, ctx);
        replyText = fb.replyText;
        productIdsToShow = fb.cards.map((c) => c.productId);
        usedFallback = true;
      }
    }

    replyText = replyText
      .replace(/https?:\/\/[^\s]*\/orders[^\s]*/gi, '')
      .replace(/(?:^|\s)\/orders(?:\/[^\s]*)?/gi, '')
      .replace(/TWD-\[[^\]]+\]/gi, '')
      .trim();

    if (
      !ctx.createdOrder &&
      (/(?:تم\s+(?:اعتماد|تأكيد|استلام\s+وتأكيد|رفع)\s+طلبك|order\s+(?:has\s+been\s+)?(?:confirmed|placed|submitted|approved))/i.test(
        replyText,
      ) ||
        /TWD-\[/i.test(replyText))
    ) {
      replyText =
        lang === 'ar'
          ? 'لم يتم اعتماد الطلب بعد. يرجى مراجعة ملخص الطلب والضغط على زر «تأكيد الطلب» أدناه لإتمام الطلب.'
          : 'Your order has not been confirmed yet. Please review the order summary and tap "Confirm Order" below to complete it.';
    }

    if (ctx.createdOrder) {
      ctx.draftCheckout = { orderState: 'IDLE' };
      ctx.latestOrderSummary = undefined;
      if (!replyText.includes(ctx.createdOrder.orderNumber)) {
        replyText =
          lang === 'ar'
            ? `تم اعتماد طلبك بنجاح! رقم الطلب: ${ctx.createdOrder.orderNumber}\nالإجمالي: ${ctx.createdOrder.totalAmount} ${ctx.createdOrder.currency}`
            : `Your order has been confirmed! Order number: ${ctx.createdOrder.orderNumber}\nTotal: ${ctx.createdOrder.totalAmount} ${ctx.createdOrder.currency}`;
      }
    }

    const lastAssistantTurn = [...conv.turns].reverse().find((t) => t.role === 'assistant');
    const lastAssistantCardIds = new Set((lastAssistantTurn?.productCards ?? []).map((c) => c.productId));
    const suppressRepeatedCards =
      cartMutated || (!onboardingOutcome.shouldStartDiscovery && isExplicitConfirmationMessage(effectiveMessage));

    const cards: StorefrontProductCard[] = [];
    const seen = new Set<string>();
    if (!cartMutated) {
      for (const pid of productIdsToShow) {
        if (cards.length >= 4 || seen.has(pid)) continue;
        if (suppressRepeatedCards && lastAssistantCardIds.has(pid)) continue;
        const found = ctx.discoveredProducts.get(pid);
        if (found) {
          seen.add(pid);
          cards.push(found);
        }
      }
      if (!cards.length && ctx.discoveredProducts.size > 0 && usedFallback && !suppressRepeatedCards) {
        for (const card of ctx.discoveredProducts.values()) {
          if (cards.length >= 4) break;
          cards.push(card);
        }
      }
    }

    if (effectiveCustomerId && !ctx.latestOrderSummary && !ctx.createdOrder) {
      const summaryRes = await this.tools.buildAuthoritativeSummary(ctx);
      if (summaryRes.ok === true && summaryRes.summary) {
        ctx.latestOrderSummary = summaryRes.summary as StorefrontOrderSummaryView;
      }
    }

    const asksPostAddQuestion =
      /(?:هل\s+تريد\s+إضافة\s+منتج\s+آخر\s+أو\s+الانتقال\s+إلى\s+السلة\s+والفاتورة|add\s+another\s+product\s+or\s+go\s+to\s+your\s+cart\s+and\s+invoice)/i.test(
        replyText,
      );

    let postAddChoices: StorefrontChoice[] | undefined;
    if (cartMutated || asksPostAddQuestion) {
      if (!ctx.createdOrder && ctx.draftCheckout.orderState !== 'AWAITING_CONFIRMATION') {
        ctx.draftCheckout.orderState = 'CART_BUILDING';
      }
      replyText = replyText
        .replace(/(?:لم|لا)\s+توجد\s+منتجات\s+مشابهة[^\n]*/gi, '')
        .replace(/(?:no\s+similar\s+products\s+found[^\n]*)/gi, '')
        .trim();
      const followUpQuestion =
        lang === 'ar'
          ? 'تمت إضافة المنتج إلى السلة ✅ هل تريد إضافة منتج آخر أم إكمال الطلب؟'
          : 'Added to your cart ✅ Would you like to add another item or continue checkout?';
      if (!/(?:إكمال\s+الطلب|السلة\s+والفاتورة|continue\s+checkout)/i.test(replyText)) {
        replyText = replyText ? `${replyText}\n\n${followUpQuestion}` : followUpQuestion;
      }
      postAddChoices =
        lang === 'ar'
          ? [
              { label: 'إضافة منتج آخر', value: 'إضافة منتج آخر' },
              { label: 'إكمال الطلب', value: 'إكمال الطلب' },
            ]
          : [
              { label: 'Add another product', value: 'Add another product' },
              { label: 'Continue checkout', value: 'Continue checkout' },
            ];
    }

    conv.draftCheckout = ctx.draftCheckout;
    for (const c of [...cards].reverse()) {
      conv.recentProducts = [c, ...conv.recentProducts.filter((p) => p.productId !== c.productId)].slice(0, 8);
    }

    const phoneRequestedInText =
      !hasCapturedPhone &&
      (authRequired ||
        /(?:يرجى\s+(?:تزويدي|كتابة|إدخال)\s+رقم\s+هاتفك|أدخل\s+رقم\s+هاتفك|share\s+your\s+(?:mobile\s+)?phone\s+number)/i.test(
          replyText,
        ));

    const postOrderChoices: StorefrontChoice[] | undefined = ctx.createdOrder
      ? lang === 'ar'
        ? [
            { label: 'التأكد من طلبي', value: 'التأكد من طلبي' },
            { label: 'إضافة طلب جديد', value: 'إضافة طلب جديد' },
          ]
        : [
            { label: 'Check My Order', value: 'Check My Order' },
            { label: 'New Order', value: 'New Order' },
          ]
      : undefined;

    if (ctx.latestOrderSummary && ctx.latestOrderSummary.items.length === 0) {
      ctx.draftCheckout.confirmationHash = undefined;
      ctx.draftCheckout.quoteHash = undefined;
      if (ctx.draftCheckout.orderState === 'AWAITING_CONFIRMATION' || ctx.draftCheckout.orderState === 'CART_CONFIRMATION') {
        ctx.draftCheckout.orderState = 'IDLE';
      }
      conv.draftCheckout = ctx.draftCheckout;
      ctx.latestOrderSummary = undefined;
    }

    const hasCartItems = Boolean(ctx.latestOrderSummary && ctx.latestOrderSummary.items.length > 0);
    const isAwaitingConfirmation =
      !ctx.createdOrder &&
      hasCartItems &&
      Boolean(
        ctx.draftCheckout.orderState === 'AWAITING_CONFIRMATION' ||
          (ctx.latestOrderSummary?.readyForConfirmation && ctx.latestOrderSummary?.quoteHash) ||
          ctx.draftCheckout.confirmationHash,
      );

    if (isAwaitingConfirmation) {
      ctx.draftCheckout.orderState = 'AWAITING_CONFIRMATION';
      conv.draftCheckout = ctx.draftCheckout;
      replyText = replyText
        .replace(
          /(?:(?:يرجى\s+)?(?:كتابة|إرسال|اكتب|أرسل|رد\s+بـ?)\s*[«"']?(?:نعم\s+متأكد|متأكد|أؤكد\s+الطلب|اؤكد\s+الطلب|تأكيد\s+الطلب|نعم\s+أؤكد|نعم)[»"']?|(?:\b|[\s،])[«"']?نعم\s+متأكد[»"']?(?:\s+للتأكيد)?)/gi,
          ' اضغط على زر «تأكيد الطلب» أدناه',
        )
        .replace(/\b(?:type|send|reply\s+with)\s*["']?(?:confirm\s+order|confirm|yes\s+confirm)["']?/gi, 'tap "Confirm Order" below')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }

    const awaitingConfirmationActions: StorefrontAction[] | undefined = isAwaitingConfirmation
      ? deriveSmartActions('AWAITING_CONFIRMATION', 'awaiting_confirmation', lang, { hasItems: hasCartItems })
      : undefined;

    const isFulfillmentSelection =
      !ctx.createdOrder &&
      !isAwaitingConfirmation &&
      hasCartItems &&
      (ctx.draftCheckout.orderState === 'CART_CONFIRMATION' ||
        /سلتك جاهزة|your cart is ready/i.test(replyText));

    const fulfillmentActions: StorefrontAction[] | undefined = isFulfillmentSelection
      ? deriveSmartActions('CART_CONFIRMATION', 'fulfillment', lang, { hasItems: hasCartItems })
      : !ctx.createdOrder && !isAwaitingConfirmation && hasCartItems && ctx.draftCheckout.orderState === 'AWAITING_PAYMENT_METHOD'
        ? deriveSmartActions('AWAITING_PAYMENT_METHOD', 'payment', lang, { hasItems: hasCartItems })
        : undefined;

    if (isAwaitingConfirmation && ctx.latestOrderSummary) {
      const subtotalNum = Number(ctx.latestOrderSummary.subtotal || 0);
      const deliveryNum = Number(ctx.latestOrderSummary.shippingFee ?? 0);
      const computedTotal = Number.isFinite(subtotalNum) && Number.isFinite(deliveryNum)
        ? subtotalNum + deliveryNum
        : Number(ctx.latestOrderSummary.total || 0);
      if (ctx.latestOrderSummary.shippingFee === null) {
        ctx.latestOrderSummary.shippingFee = deliveryNum.toFixed(2);
      }
      ctx.latestOrderSummary.total = computedTotal.toFixed(2);
      const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
      const currencyLabel = lang === 'ar' && ctx.latestOrderSummary.currency === 'YER' ? 'ر.ي' : ctx.latestOrderSummary.currency;
      const singleTotalLine =
        lang === 'ar'
          ? `الإجمالي النهائي: ${fmt(subtotalNum)} + ${fmt(deliveryNum)} = ${fmt(computedTotal)} ${currencyLabel}`
          : `Final Total: ${fmt(subtotalNum)} + ${fmt(deliveryNum)} = ${fmt(computedTotal)} ${currencyLabel}`;

      const filteredLines = replyText
        .split('\n')
        .filter((line) => !/(?:الإجمالي|المجموع|final\s+total|total\s*:)/i.test(line))
        .join('\n')
        .trim();
      replyText = filteredLines ? `${filteredLines}\n\n${singleTotalLine}` : singleTotalLine;
    }

    const assistantTurn: StorefrontTurn = {
      id: randomUUID(),
      role: 'assistant',
      text: replyText,
      language: lang,
      ...(ctx.draftCheckout.orderState ? { orderState: ctx.draftCheckout.orderState } : {}),
      ...(postOrderChoices ? { choices: postOrderChoices } : postAddChoices ? { choices: postAddChoices } : {}),
      ...(awaitingConfirmationActions
        ? { actions: awaitingConfirmationActions }
        : fulfillmentActions
          ? { actions: fulfillmentActions }
          : {}),
      productCards: cards.length ? cards : undefined,
      orderSummary: ctx.latestOrderSummary ?? null,
      createdOrder: ctx.createdOrder ?? null,
      authRequired: authRequired || undefined,
      phoneRequired: phoneRequestedInText || undefined,
      createdAt: new Date().toISOString(),
    };

    conv.turns.push(userTurn, assistantTurn);
    await this.saveConversation(conv);

    const response = {
      conversationId: conv.id,
      guestSessionId,
      language: lang,
      usedFallback,
      pricesUnlocked,
      onboarding: conv.onboarding,
      turn: assistantTurn,
      recentProducts: conv.recentProducts,
      orderSummary: ctx.latestOrderSummary ?? null,
      createdOrder: ctx.createdOrder ?? null,
    };
    if (clientMessageId) {
      await this.cache.set(idemCacheKey(ownerKey, clientMessageId), response, IDEM_TTL_SECONDS);
    }
    return response;
  }

  async getProductDetail(
    idOrSlug: string,
    lang: Lang,
    customerId: string | null = null,
    conversationId?: string,
    guestSessionId?: string,
  ) {
    const pricesUnlocked = await this.isBusinessQualified(customerId, conversationId, guestSessionId);
    return this.productsPublic.get(idOrSlug, lang, pricesUnlocked);
  }

  async getCartSummary(customerId: string, lang: Lang, conversationId?: string) {
    const ownerKey = `cust:${customerId}`;
    const conv = conversationId ? await this.cache.get<StorefrontConversationState>(convCacheKey(ownerKey, conversationId)) : null;
    const pricesUnlocked = await this.isBusinessQualified(customerId, conversationId);
    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      pricesUnlocked,
      allowOrderConfirmation: false,
      discoveredProducts: new Map(),
      draftCheckout: conv?.draftCheckout ?? {},
    };
    return this.tools.buildAuthoritativeSummary(ctx);
  }

  async addToCart(customerId: string, dto: StorefrontCartAddDto, lang: Lang) {
    if (!this.cart) throw new BadRequestException('Cart service unavailable');
    const pricesUnlocked = await this.isBusinessQualified(customerId, dto.conversationId);
    if (!pricesUnlocked) {
      throw new ForbiddenException(
        lang === 'ar'
          ? 'سجّل بيانات نشاطك التجاري لمعرفة الأسعار وإضافة المنتجات للطلب.'
          : 'Complete your business information to view prices and add items to your order.',
      );
    }
    await this.cart.add(customerId, dto.productId, dto.variantId, dto.quantity, lang);
    return this.refreshSummaryForCustomer(customerId, lang, dto.conversationId, true);
  }

  async updateCartItem(customerId: string, itemId: string, dto: StorefrontCartUpdateDto, lang: Lang) {
    if (!this.cart) throw new BadRequestException('Cart service unavailable');
    const pricesUnlocked = await this.isBusinessQualified(customerId, dto.conversationId);
    if (!pricesUnlocked) {
      throw new ForbiddenException(
        lang === 'ar' ? 'سجّل بيانات نشاطك التجاري لمعرفة الأسعار.' : 'Complete your business information to view prices.',
      );
    }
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
    const pricesUnlocked = await this.isBusinessQualified(customerId, dto.conversationId);
    if (!pricesUnlocked) {
      throw new ForbiddenException(
        lang === 'ar' ? 'سجّل بيانات نشاطك التجاري لمعرفة الأسعار.' : 'Complete your business information to view prices.',
      );
    }

    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      pricesUnlocked,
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
    const pricesUnlocked = await this.isBusinessQualified(customerId, dto.conversationId);
    if (!pricesUnlocked) {
      throw new ForbiddenException(
        lang === 'ar' ? 'سجّل بيانات نشاطك التجاري لمعرفة الأسعار وتأكيد الطلب.' : 'Complete your business information before confirming an order.',
      );
    }

    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      pricesUnlocked,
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
    const pricesUnlocked = await this.isBusinessQualified(customerId, conversationId);
    const draft = { ...(conv?.draftCheckout ?? {}) };
    if (invalidateQuote) {
      draft.confirmationHash = undefined;
      draft.quoteHash = undefined;
    }
    const ctx: WebsiteToolContext = {
      conversationId: conv?.id ?? randomUUID(),
      customerId,
      lang,
      pricesUnlocked,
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

  private buildPhoneLookupVariants(normalizedPhone: string): string[] {
    const variants = new Set<string>();
    const clean = normalizedPhone.trim();
    if (!clean) return [];
    variants.add(clean);
    const digits = clean.replace(/^\+/, '');
    if (digits) {
      variants.add(digits);
      variants.add(`00${digits}`);
      if (digits.startsWith('967') && digits.length === 12) {
        variants.add(digits.slice(3));
        variants.add(`0${digits.slice(3)}`);
      }
    }
    return Array.from(variants);
  }

  private async handleNewCustomerPhoneCheck(
    conv: StorefrontConversationState,
    lang: Lang,
    normalizedPhone: string,
  ): Promise<{
    replyText: string;
    pricesUnlocked: boolean;
    choices?: StorefrontChoice[];
    verificationUrl?: string;
    verificationPhoneDisplay?: string;
  }> {
    const phoneVariants = normalizedPhone ? this.buildPhoneLookupVariants(normalizedPhone) : [];
    const existingCustomer =
      phoneVariants.length && typeof this.prisma?.customer?.findFirst === 'function'
        ? await this.prisma.customer.findFirst({
            where: { phone: { in: phoneVariants }, deletedAt: null },
            select: { id: true, fullName: true },
          })
        : null;

    if (existingCustomer) {
      // Existing customer detected: pause new registration and initiate inbound WhatsApp proof-of-ownership
      // without disclosing whether the phone belongs to an existing customer.
      let verificationUrl: string | undefined;
      let verificationPhoneDisplay: string | undefined;
      if (this.whatsAppOtp) {
        const challenge = await this.whatsAppOtp.issueInboundVerificationChallenge({
          ownerKey: conv.ownerKey,
          conversationId: conv.id,
          customerId: existingCustomer.id,
          normalizedPhone,
        });
        verificationUrl = challenge.waMeUrl;
        verificationPhoneDisplay = challenge.displayPhone;
      }
      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_otp',
        returningCandidateName: conv.onboarding?.customerName,
        returningCandidatePhone: normalizedPhone,
        ...(verificationUrl ? { returningVerificationUrl: verificationUrl } : {}),
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText: buildStepPrompt('awaiting_returning_otp', lang, nextState),
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_otp', lang),
        verificationUrl,
        verificationPhoneDisplay,
      };
    }

    const nextState: StorefrontOnboardingState = {
      ...(conv.onboarding ?? {}),
      customerPhone: normalizedPhone,
      phoneVerified: false,
      businessQualified: false,
      stage: 'awaiting_customer_type',
    };
    nextState.stage = nextMissingOnboardingStage(nextState);
    conv.onboarding = nextState;
    return {
      replyText: buildStepPrompt(nextState.stage, lang, nextState),
      pricesUnlocked: false,
      choices: buildStepChoices(nextState.stage, lang),
    };
  }

  private async handleReturningCustomerLookup(
    conv: StorefrontConversationState,
    lang: Lang,
    lookup: { name: string; normalizedPhone: string },
  ): Promise<{
    replyText: string;
    pricesUnlocked: boolean;
    choices?: StorefrontChoice[];
    verificationUrl?: string;
    verificationPhoneDisplay?: string;
  }> {
    const attemptKey = `storefront:id-attempt:${conv.ownerKey}`;
    const attempts = await this.cache.increment(attemptKey, 15 * 60);

    if (attempts > 5) {
      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_retry',
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText:
          lang === 'ar'
            ? 'تم تجاوز الحد المسموح لمحاولات التحقق مؤقتاً. يمكنك المحاولة لاحقاً أو التسجيل كعميل جديد.'
            : 'Too many identification attempts. Please try again later or register as a new customer.',
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_retry', lang),
      };
    }

    const normalizedPhone = normalizeStorefrontPhone(lookup.normalizedPhone);
    const phoneVariants = normalizedPhone ? this.buildPhoneLookupVariants(normalizedPhone) : [];
    const existingCustomer =
      phoneVariants.length && this.prisma
        ? await this.prisma.customer.findFirst({
            where: { phone: { in: phoneVariants }, deletedAt: null },
            select: { id: true, fullName: true },
          })
        : null;

    let verificationUrl: string | undefined;
    let verificationPhoneDisplay: string | undefined;
    if (this.whatsAppOtp && normalizedPhone) {
      const challenge = await this.whatsAppOtp.issueInboundVerificationChallenge({
        ownerKey: conv.ownerKey,
        conversationId: conv.id,
        customerId: existingCustomer ? existingCustomer.id : null,
        normalizedPhone,
      });
      verificationUrl = challenge.waMeUrl;
      verificationPhoneDisplay = challenge.displayPhone;
    }

    // Always transition to awaiting_returning_otp with an identical generic prompt
    // so customer existence is never revealed before inbound WhatsApp verification.
    const nextState: StorefrontOnboardingState = {
      ...(conv.onboarding ?? {}),
      stage: 'awaiting_returning_otp',
      ...(normalizedPhone ? { returningCandidatePhone: normalizedPhone } : {}),
      ...(verificationUrl ? { returningVerificationUrl: verificationUrl } : {}),
      businessQualified: false,
    };
    conv.onboarding = nextState;
    return {
      replyText: buildStepPrompt('awaiting_returning_otp', lang, nextState),
      pricesUnlocked: false,
      choices: buildStepChoices('awaiting_returning_otp', lang),
      verificationUrl,
      verificationPhoneDisplay,
    };
  }

  private async handleInboundVerificationCheck(
    conv: StorefrontConversationState,
    lang: Lang,
  ): Promise<{
    replyText: string;
    pricesUnlocked: boolean;
    choices?: StorefrontChoice[];
    verificationUrl?: string;
    verificationPhoneDisplay?: string;
  }> {
    if (!this.whatsAppOtp) {
      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_retry',
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText:
          lang === 'ar'
            ? 'تعذر التحقق من الرسالة حالياً. يمكنك إعادة المحاولة أو التسجيل كعميل جديد.'
            : 'Unable to check verification right now. Please try again or register as a new customer.',
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_retry', lang),
      };
    }

    const status = await this.whatsAppOtp.checkInboundVerificationStatus(
      conv.ownerKey,
      conv.id,
      conv.onboarding?.returningCandidatePhone,
    );
    if (!status.ok || !status.customerId) {
      let retryUrl = status.waMeUrl ?? conv.onboarding?.returningVerificationUrl;
      if (!retryUrl) {
        const candidatePhone = conv.onboarding?.returningCandidatePhone
          ? normalizeStorefrontPhone(conv.onboarding.returningCandidatePhone)
          : null;
        const candidateVariants = candidatePhone ? this.buildPhoneLookupVariants(candidatePhone) : [];
        const matchedCustomer =
          candidateVariants.length && this.prisma
            ? await this.prisma.customer.findFirst({
                where: { phone: { in: candidateVariants }, deletedAt: null },
                select: { id: true },
              })
            : null;
        const reissued = await this.whatsAppOtp.issueInboundVerificationChallenge({
          ownerKey: conv.ownerKey,
          conversationId: conv.id,
          customerId: matchedCustomer?.id ?? null,
          normalizedPhone: candidatePhone,
        });
        retryUrl = reissued.waMeUrl;
      }
      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_otp',
        ...(retryUrl ? { returningVerificationUrl: retryUrl } : {}),
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText:
          lang === 'ar'
            ? 'لم تصلنا رسالة التحقق عبر واتساب بعد إلى الرقم +1 (555) 983-8579.\n\nاضغط على زر «إرسال رسالة واتساب» أدناه وأرسل الرسالة الجاهزة كما هي، ثم اضغط «تحققت من الإرسال».'
            : 'We have not received your WhatsApp verification message to +1 (555) 983-8579 yet.\n\nTap the "Send WhatsApp message" button below and send the pre-filled message, then tap "I sent the message".',
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_otp', lang),
        verificationUrl: retryUrl,
        verificationPhoneDisplay: retryUrl ? '+1 (555) 983-8579' : undefined,
      };
    }

    const existingCustomer = this.prisma
      ? await this.prisma.customer.findFirst({
          where: { id: status.customerId, deletedAt: null },
          select: {
            id: true,
            fullName: true,
            businessName: true,
            city: true,
            isWholesaleBuyer: true,
            qualificationNotes: true,
          },
        })
      : null;

    if (!existingCustomer) {
      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_retry',
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText: buildStepPrompt('awaiting_returning_retry', lang, nextState),
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_retry', lang),
      };
    }

    return this.restoreReturningCustomerProfile(conv, lang, existingCustomer, status.normalizedPhone);
  }

  private async handleReturningOtpVerify(
    conv: StorefrontConversationState,
    lang: Lang,
    otpCode: string,
  ): Promise<{ replyText: string; pricesUnlocked: boolean; choices?: StorefrontChoice[] }> {
    const normalizedPhone = conv.onboarding?.returningCandidatePhone;
    if (!this.whatsAppOtp || !normalizedPhone) {
      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_retry',
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText:
          lang === 'ar'
            ? 'تعذر التحقق من الرمز حالياً. يمكنك إعادة المحاولة أو التسجيل كعميل جديد.'
            : 'Unable to verify code right now. Please try again or register as a new customer.',
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_retry', lang),
      };
    }

    const verification = await this.whatsAppOtp.verifyOtp({
      ownerKey: conv.ownerKey,
      conversationId: conv.id,
      normalizedPhone,
      otpCode,
    });

    if (!verification.ok || !verification.customerId) {
      if (verification.reason === 'MAX_ATTEMPTS') {
        const nextState: StorefrontOnboardingState = {
          ...(conv.onboarding ?? {}),
          stage: 'awaiting_returning_retry',
          businessQualified: false,
        };
        conv.onboarding = nextState;
        return {
          replyText:
            lang === 'ar'
              ? 'تم تجاوز الحد الأقصى لمحاولات إدخال رمز التحقق. يرجى إعادة المحاولة أو التسجيل كعميل جديد.'
              : 'Maximum OTP verification attempts exceeded. Please try again or register as a new customer.',
          pricesUnlocked: false,
          choices: buildStepChoices('awaiting_returning_retry', lang),
        };
      }

      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_otp',
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText:
          lang === 'ar'
            ? 'رمز التحقق غير صحيح أو منتهي الصلاحية. يرجى التأكد من الرمز أو طلب «إعادة إرسال الرمز».'
            : 'The verification code is invalid or expired. Please check the code or choose "Resend code".',
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_otp', lang),
      };
    }

    const existingCustomer = this.prisma
      ? await this.prisma.customer.findFirst({
          where: { id: verification.customerId, deletedAt: null },
          select: {
            id: true,
            fullName: true,
            businessName: true,
            city: true,
            isWholesaleBuyer: true,
            qualificationNotes: true,
          },
        })
      : null;

    if (!existingCustomer) {
      const nextState: StorefrontOnboardingState = {
        ...(conv.onboarding ?? {}),
        stage: 'awaiting_returning_retry',
        businessQualified: false,
      };
      conv.onboarding = nextState;
      return {
        replyText: buildStepPrompt('awaiting_returning_retry', lang, nextState),
        pricesUnlocked: false,
        choices: buildStepChoices('awaiting_returning_retry', lang),
      };
    }

    return this.restoreReturningCustomerProfile(conv, lang, existingCustomer, verification.normalizedPhone);
  }

  private async restoreReturningCustomerProfile(
    conv: StorefrontConversationState,
    lang: Lang,
    existingCustomer: {
      id: string;
      fullName: string;
      businessName: string | null;
      city: string | null;
      isWholesaleBuyer: boolean | null;
      qualificationNotes: string | null;
    },
    normalizedPhone?: string,
  ): Promise<{ replyText: string; pricesUnlocked: boolean; choices?: StorefrontChoice[] }> {
    let notesBusinessActivity: string | undefined;
    let notesPurchasingType: 'wholesale' | 'retail' | 'personal' | undefined;
    if (existingCustomer.qualificationNotes) {
      try {
        const parsed = JSON.parse(existingCustomer.qualificationNotes) as Record<string, unknown>;
        if (typeof parsed.businessActivity === 'string' && parsed.businessActivity.trim()) {
          notesBusinessActivity = parsed.businessActivity.trim();
        }
        if (
          parsed.purchasingType === 'wholesale' ||
          parsed.purchasingType === 'retail' ||
          parsed.purchasingType === 'personal'
        ) {
          notesPurchasingType = parsed.purchasingType;
        }
      } catch {
        // Ignore non-JSON legacy qualification notes
      }
    }

    const customerType: 'business' | 'individual' =
      existingCustomer.isWholesaleBuyer === false && !existingCustomer.businessName?.trim()
        ? 'individual'
        : 'business';

    const purchasingType: 'wholesale' | 'retail' | 'personal' | undefined =
      notesPurchasingType ??
      (existingCustomer.isWholesaleBuyer === true
        ? 'wholesale'
        : existingCustomer.isWholesaleBuyer === false
          ? 'personal'
          : 'wholesale');

    const restoredState: StorefrontOnboardingState = {
      stage: 'onboarding_completed',
      customerName: existingCustomer.fullName.trim(),
      customerPhone: normalizedPhone,
      phoneVerified: true,
      businessName: existingCustomer.businessName?.trim() || undefined,
      businessLocation: existingCustomer.city?.trim() || undefined,
      businessActivity: notesBusinessActivity,
      customerType,
      purchasingType,
      businessQualified: customerType !== 'individual',
      offersPermission: true,
      offersDeclined: false,
    };
    restoredState.businessQualified = computeBusinessQualified(restoredState);

    conv.persistedCustomerId = existingCustomer.id;
    conv.onboarding = restoredState;
    await this.cache.del(`storefront:id-attempt:${conv.ownerKey}`);

    const pricesUnlocked = Boolean(restoredState.businessQualified);
    const bizLabel = restoredState.businessName ? ` (${restoredState.businessName})` : '';
    const replyText =
      lang === 'ar'
        ? pricesUnlocked
          ? `يا مرحبا بعودتك أستاذ ${restoredState.customerName} 🌹\n\nتم التحقق من هويتك واسترجاع بيانات متجرك${bizLabel} وتفعيل عرض الأسعار لك. تفضل، كيف أقدر أساعدك اليوم؟`
          : `يا مرحبا بعودتك أستاذ ${restoredState.customerName} 🌹\n\nتم التحقق من هويتك واسترجاع بياناتك بنجاح. كيف أقدر أساعدك اليوم؟`
        : pricesUnlocked
          ? `Welcome back, ${restoredState.customerName} 🌹\n\nYour identity is verified, your store profile${bizLabel} is restored, and product prices are unlocked for this session. How can I help you today?`
          : `Welcome back, ${restoredState.customerName} 🌹\n\nYour identity is verified and your profile is restored. How can I help you today?`;

    return {
      replyText,
      pricesUnlocked,
      choices:
        lang === 'ar'
          ? [
              { label: 'طلباتي', value: 'طلباتي' },
              { label: 'سلتي', value: 'سلتي' },
              { label: 'حالة طلباتي', value: 'حالة طلباتي' },
            ]
          : [
              { label: 'My Orders', value: 'My Orders' },
              { label: 'My Cart', value: 'My Cart' },
              { label: 'Order Status', value: 'Order Status' },
            ],
    };
  }

  private async handleReturningOtpResend(
    conv: StorefrontConversationState,
    lang: Lang,
  ): Promise<{ replyText: string; pricesUnlocked: boolean; choices?: StorefrontChoice[] }> {
    const candidateName = conv.onboarding?.returningCandidateName?.trim() ?? '';
    const normalizedPhone = normalizeStorefrontPhone(conv.onboarding?.returningCandidatePhone ?? '');
    let cooldownActive = false;

    if (this.whatsAppOtp && this.prisma && normalizedPhone && candidateName) {
      const existingCustomer = await this.prisma.customer.findFirst({
        where: { phone: normalizedPhone, deletedAt: null },
        select: { id: true, fullName: true },
      });
      if (existingCustomer && existingCustomer.fullName.trim().toLowerCase() === candidateName.toLowerCase()) {
        const res = await this.whatsAppOtp.issueAndSendOtp({
          ownerKey: conv.ownerKey,
          conversationId: conv.id,
          customerId: existingCustomer.id,
          phone: normalizedPhone,
        });
        if (res.reason === 'COOLDOWN_ACTIVE') {
          cooldownActive = true;
        }
      }
    }

    const nextState: StorefrontOnboardingState = {
      ...(conv.onboarding ?? {}),
      stage: 'awaiting_returning_otp',
      businessQualified: false,
    };
    conv.onboarding = nextState;

    return {
      replyText: cooldownActive
        ? lang === 'ar'
          ? 'يرجى الانتظار قليلاً قبل طلب إعادة إرسال رمز التحقق.'
          : 'Please wait a moment before requesting another verification code.'
        : lang === 'ar'
          ? 'إذا كانت البيانات المدخلة مطابقة لحساب مسجل لدينا، فقد تم إرسال رمز تحقق جديد عبر واتساب. أدخل الرمز للمتابعة:'
          : 'If the details match a registered account, a new verification code has been sent via WhatsApp. Enter the code to continue:',
      pricesUnlocked: false,
      choices: buildStepChoices('awaiting_returning_otp', lang),
    };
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
        replyText: ctx.pricesUnlocked
          ? isAr
            ? 'تمام، اكتملت بيانات نشاطكم. هذه المنتجات المتوفرة حالياً وأسعارها بالريال اليمني. اضغط على صورة أي منتج لعرض التفاصيل أو إضافته لطلبك:'
            : 'Great, your business details are complete. Here are available products and their prices in YER. Tap any product image for details or to add it to your order:'
          : isAr
            ? 'هذه المنتجات المتوفرة حالياً (سجّل بيانات نشاطك التجاري لمعرفة الأسعار):'
            : 'Here are currently available products (complete your business information to view product prices):',
        cards: found,
      };
    }

    if (message.trim()) {
      const status = typeof searchRes.availabilityStatus === 'string' ? searchRes.availabilityStatus : 'NOT_FOUND';
      return {
        replyText:
          status === 'OUT_OF_STOCK'
            ? isAr
              ? 'المنتج الذي تبحث عنه نفد من المخزون حالياً. هل تود تحديد نوع أو مواصفات بديلة لأبحث لك عنها؟'
              : 'The product you asked for is currently out of stock. Would you like to specify a type or alternative for me to search?'
            : status === 'UNPUBLISHED'
              ? isAr
                ? 'المنتج المطلوب غير متاح للعرض في المتجر العام حالياً. هل تبحث عن صنف أو مواصفات محددة أخرى؟'
                : 'The requested product is not currently published in the public storefront. Are you looking for another specific item or specification?'
              : isAr
                ? 'لم أجد منتجات مطابقة لطلبك حالياً. ممكن توضح لي اسم المنتج أو المواصفات المطلوبة لأتأكد لك؟'
                : 'I could not find matching products right now. Could you clarify the product name or specifications you need?',
        cards: [],
      };
    }

    const popular = await this.tools.searchProducts({ query: '', limit: 4 }, ctx);
    const popularCards = Array.isArray(popular.products) ? (popular.products as StorefrontProductCard[]) : [];
    return {
      replyText: isAr
        ? 'يا مرحبا بك في توريد بلس 🌹 اكتب لي اسم المنتج الذي تبحث عنه وسأعرض لك المتوفر فوراً.'
        : 'Welcome to Tawreed Plus! Tell me the product you are looking for and I will help you right away.',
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
