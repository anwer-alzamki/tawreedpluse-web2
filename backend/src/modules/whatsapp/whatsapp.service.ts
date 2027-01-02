import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'crypto';
import {
  DeliveryMethod,
  PaymentMethod,
  Prisma,
  WhatsAppConversationStatus,
  WhatsAppMessageDirection,
  WhatsAppMessageStatus,
  WhatsAppMessageType,
  WhatsAppWebhookEventStatus,
} from '@prisma/client';
import { CacheService } from '../../common/cache/cache.service';
import type { Lang } from '../../common/decorators';
import { QueueService } from '../../common/queue/queue.service';
import { money } from '../../common/utils/money';
import { pageArgs, paginated } from '../../common/utils/pagination';
import type { AdminPrincipal } from '../../common/types/principal';
import type { AppConfig, WhatsAppConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { DeliveryService } from '../delivery/delivery.service';
import { deriveSmartActions } from '../storefront/storefront-actions';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import {
  WhatsAppControlsUpdateDto,
  WhatsAppConversationQueryDto,
  WhatsAppManualSendDto,
  WhatsAppMessageQueryDto,
} from './dto/whatsapp-inbox.dto';
import { GeminiCommerceService, detectMessageLanguage } from './gemini-commerce.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppCommerceToolsService, type ToolExecutionContext } from './whatsapp-commerce.tools';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import { confirmInboundVerificationChallenge } from '../storefront/whatsapp-otp.service';
import { WholesaleQualificationService } from './wholesale-qualification.service';
import {
  isValidMetaPayloadShape,
  parseWebhookEvents,
  verifyMetaSignature,
  type MetaWebhookPayload,
  type NormalizedInboundEvent,
  type NormalizedStatusEvent,
  type WhatsAppDraftCheckout,
  type WhatsAppProductCard,
} from './whatsapp.types';

export const WHATSAPP_INBOUND_JOB = 'whatsapp.inbound';

@Injectable()
export class WhatsAppService implements OnModuleInit {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cache: CacheService,
    private readonly queue: QueueService,
    private readonly waClient: WhatsAppClient,
    private readonly waCustomers: WhatsAppCustomerService,
    private readonly geminiCommerce: GeminiCommerceService,
    private readonly tools: WhatsAppCommerceToolsService,
    private readonly delivery: DeliveryService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly qualification: WholesaleQualificationService,
    private readonly invoicePdf: InvoicePdfService,
  ) {}

  onModuleInit() {
    if (this.settings?.sandboxMode) {
      this.logger.warn(
        `[TEST MODE] WhatsApp Cloud API running in SANDBOX TEST MODE (api=${this.settings.apiVersion}, phoneNumberId=${this.settings.phoneNumberId}, verifiedRecipients=${this.settings.testRecipients.length})`,
      );
    }
    if (this.shouldUseQueue()) {
      this.queue.register<{ eventId: string }>(WHATSAPP_INBOUND_JOB, async (data) => {
        await this.processInboundEvent(data.eventId);
      });
    }
  }

  private get settings(): WhatsAppConfig {
    return this.config.get<AppConfig['whatsapp']>('whatsapp')!;
  }

  private canAutoReply(): boolean {
    const s = this.settings;
    return Boolean(s?.enabled && s?.autoReplyEnabled);
  }

  private shouldUseQueue(): boolean {
    const mode = this.settings?.processingMode ?? 'auto';
    if (mode === 'inline') return false;
    const isServerless = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME);
    if (mode === 'queue') return this.queue.driver === 'bullmq';
    // In 'auto' mode, never leave async BullMQ work behind on Vercel serverless lambdas because
    // the lambda freezes as soon as the HTTP response is sent.
    return this.queue.driver === 'bullmq' && !isServerless;
  }

  verifyWebhook(mode?: unknown, token?: unknown, challenge?: unknown): string {
    const s = this.settings;
    const modeStr = typeof mode === 'string' ? mode : undefined;
    const tokenStr = typeof token === 'string' ? token : undefined;
    const challengeStr = typeof challenge === 'string' ? challenge : undefined;

    const hasMode = Boolean(mode !== undefined && mode !== '');
    const hasToken = Boolean(token !== undefined && token !== '');
    const hasChallenge = Boolean(challenge !== undefined && challenge !== '');

    const fail = (
      reason: 'missing_query_params' | 'invalid_mode' | 'missing_verify_token_config' | 'missing_challenge' | 'token_mismatch',
    ): never => {
      this.logger.warn(
        JSON.stringify({
          event: 'whatsapp.webhook.get_verification_failed',
          reason,
          hasMode,
          hasToken,
          hasChallenge,
        }),
      );
      throw new ForbiddenException('Webhook verification failed');
    };

    if (!hasMode && !hasToken && !hasChallenge) {
      return fail('missing_query_params');
    }
    if (modeStr !== 'subscribe') {
      return fail('invalid_mode');
    }
    if (!s?.verifyToken) {
      return fail('missing_verify_token_config');
    }
    if (!challengeStr) {
      return fail('missing_challenge');
    }
    if (!tokenStr) {
      return fail('token_mismatch');
    }

    const providedDigest = createHash('sha256').update(tokenStr, 'utf8').digest();
    const expectedDigest = createHash('sha256').update(s.verifyToken, 'utf8').digest();
    if (!timingSafeEqual(providedDigest, expectedDigest)) {
      return fail('token_mismatch');
    }

    return challengeStr;
  }

  async handleWebhook(rawBody: Buffer | undefined, signatureHeader: string | undefined, payload: MetaWebhookPayload) {
    const s = this.settings;
    if (!verifyMetaSignature(rawBody, signatureHeader, s.appSecret)) {
      this.logger.warn(
        JSON.stringify({
          event: 'whatsapp.webhook.signature_rejected',
          reason: s.appSecret ? 'invalid_signature' : 'missing_app_secret',
          hasSignatureHeader: Boolean(signatureHeader),
          hasRawBody: Boolean(rawBody?.length),
        }),
      );
      throw new UnauthorizedException('Invalid WhatsApp webhook signature');
    }

    if (!isValidMetaPayloadShape(payload)) {
      this.logger.warn(
        JSON.stringify({
          event: 'whatsapp.webhook.malformed_payload',
          payloadType: Array.isArray(payload) ? 'array' : typeof payload,
        }),
      );
      throw new BadRequestException('Invalid WhatsApp webhook payload');
    }

    const events = parseWebhookEvents(payload);
    let accepted = 0;
    let duplicates = 0;
    let statusesUpdated = 0;
    let messagesReceived = 0;

    for (const ev of events) {
      let persisted: { id: string } | null = null;
      try {
        persisted = await this.prisma.whatsAppWebhookEvent.create({
          data: {
            dedupKey: ev.dedupKey,
            eventType: ev.kind,
            externalMessageId: ev.externalMessageId,
            waId: ev.waId,
            payload: ev as unknown as Prisma.InputJsonValue,
            status: WhatsAppWebhookEventStatus.PENDING,
          },
          select: { id: true },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          duplicates++;
          this.logger.log(
            JSON.stringify({
              event: 'whatsapp.webhook.duplicate_ignored',
              kind: ev.kind,
              externalMessageId: ev.externalMessageId,
            }),
          );
          continue;
        }
        throw err;
      }

      accepted++;
      if (ev.kind === 'status') {
        await this.processStatusEvent(persisted.id, ev);
        statusesUpdated++;
        continue;
      }

      messagesReceived++;
      if (this.shouldUseQueue()) {
        await this.queue.add(WHATSAPP_INBOUND_JOB, { eventId: persisted.id });
      } else {
        await this.processInboundEvent(persisted.id);
      }
    }

    const receiveOnly = !this.canAutoReply();
    this.logger.log(
      JSON.stringify({
        event: 'whatsapp.webhook.processed',
        accepted,
        duplicates,
        statusesUpdated,
        messagesReceived,
        receiveOnly,
      }),
    );

    return {
      received: true,
      ...(s.sandboxMode ? { mode: 'TEST_MODE', sandboxMode: true } : {}),
      ...(receiveOnly ? { receiveOnly: true } : {}),
      accepted,
      duplicates,
      statusesUpdated,
    };
  }

  private async processStatusEvent(eventId: string, ev: NormalizedStatusEvent) {
    try {
      const updated = await this.waCustomers.applyStatusUpdate({
        externalMessageId: ev.externalMessageId,
        status: ev.status,
        timestamp: ev.timestamp,
        errorCode: ev.errorCode,
        errorMessage: ev.errorMessage,
      });
      await this.prisma.whatsAppWebhookEvent.update({
        where: { id: eventId },
        data: { status: WhatsAppWebhookEventStatus.PROCESSED, processedAt: new Date(), attempts: { increment: 1 } },
      });
      this.logger.log(
        JSON.stringify({
          event: 'whatsapp.status.processed',
          eventId,
          externalMessageId: ev.externalMessageId,
          status: ev.status,
          matchedMessage: Boolean(updated),
        }),
      );
    } catch (err) {
      await this.prisma.whatsAppWebhookEvent.update({
        where: { id: eventId },
        data: {
          status: WhatsAppWebhookEventStatus.FAILED,
          attempts: { increment: 1 },
          lastError: (err as Error).message.slice(0, 500),
        },
      });
    }
  }

  async processInboundEvent(
    eventId: string,
  ): Promise<{ skipped?: boolean; blockedUnverified?: boolean; receiveOnly?: boolean; unsupportedType?: string; orderNumber?: string; verifiedInbound?: boolean }> {
    const claimed = await this.prisma.whatsAppWebhookEvent.updateMany({
      where: {
        id: eventId,
        status: { in: [WhatsAppWebhookEventStatus.PENDING, WhatsAppWebhookEventStatus.FAILED] },
      },
      data: { status: WhatsAppWebhookEventStatus.PROCESSING, attempts: { increment: 1 } },
    });
    if (!claimed.count) return { skipped: true };

    const row = await this.prisma.whatsAppWebhookEvent.findUnique({ where: { id: eventId } });
    if (!row) return { skipped: true };
    const ev = row.payload as unknown as NormalizedInboundEvent;

    try {
      if (this.settings?.sandboxMode && !this.waClient.isSandboxRecipientAllowed(ev.waId)) {
        this.logger.warn('[TEST MODE] Ignored inbound WhatsApp message from unverified test number');
        await this.prisma.whatsAppWebhookEvent.update({
          where: { id: eventId },
          data: {
            status: WhatsAppWebhookEventStatus.PROCESSED,
            processedAt: new Date(),
            lastError: 'TEST MODE: sender is not in WHATSAPP_TEST_RECIPIENTS',
          },
        });
        return { blockedUnverified: true };
      }

      const waCustomer = await this.waCustomers.resolveOrCreate(ev.waId, ev.profileName);
      const conversation = await this.waCustomers.getOrCreateConversation(waCustomer.id);
      const lang: Lang = detectMessageLanguage(ev.textBody, waCustomer.locale === 'en' ? 'en' : 'ar');
      if (lang !== waCustomer.locale && ev.textBody.trim()) {
        await this.waCustomers.updateLocale(waCustomer.id, lang);
      }

      await this.waCustomers.recordInboundMessage({
        conversationId: conversation.id,
        externalMessageId: ev.externalMessageId,
        type:
          ev.messageType === 'LOCATION'
            ? WhatsAppMessageType.TEXT
            : (WhatsAppMessageType[ev.messageType] ?? WhatsAppMessageType.TEXT),
        textBody: ev.textBody || undefined,
        mediaId: ev.mediaId,
        payload: {
          ...(ev.raw as unknown as Record<string, unknown>),
          ...(ev.location ? { location: ev.location } : {}),
          ...(ev.rawMessageType ? { rawMessageType: ev.rawMessageType } : {}),
          ...(ev.timestampIso ? { timestampIso: ev.timestampIso } : {}),
        },
      });

      const inboundVerifyPayload = [ev.textBody, ev.interactiveId].filter(Boolean).join(' ').trim();
      const inboundVerify = await confirmInboundVerificationChallenge(
        this.cache,
        ev.waId,
        inboundVerifyPayload,
        this.logger,
      );
      if (inboundVerify.matched && /VERIFY-[A-Z0-9]+/i.test(inboundVerifyPayload)) {
        await this.markEventProcessed(eventId);
        return { verifiedInbound: true };
      }

      const controls = await this.getStoredControls();
      const receiveOnly = !(this.canAutoReply() && this.waClient.canSend && controls.autoReplyEnabled);
      this.logger.log(
        JSON.stringify({
          event: 'whatsapp.inbound.received',
          eventId,
          externalMessageId: ev.externalMessageId,
          messageType: ev.messageType,
          rawMessageType: ev.rawMessageType ?? ev.messageType.toLowerCase(),
          supported: ev.supported !== false,
          hasText: Boolean(ev.textBody),
          hasMedia: Boolean(ev.mediaId),
          timestamp: ev.timestamp ?? null,
          receiveOnly,
        }),
      );

      if (receiveOnly) {
        await this.markEventProcessed(eventId);
        return { receiveOnly: true };
      }

      const circuitOpen = await this.isDisplayNameBlocked();

      if (ev.supported === false) {
        await this.markEventProcessed(eventId);
        return { unsupportedType: ev.rawMessageType ?? 'unknown' };
      }

      await this.waClient.markAsRead(ev.externalMessageId, ev.waId);

      // Per-customer and per-conversation rate limit + duplicate-loop protection.
      const allowed = await this.checkRateLimit(waCustomer.customerId);
      const convAllowed = await this.checkConversationLoopGuard(conversation.id, ev.textBody);
      if (!allowed || !convAllowed) {
        await this.handleRateLimitTriggered(conversation.id, ev.waId, lang, ev.timestampIso);
        await this.markEventProcessed(eventId);
        return {};
      }

      const draft = (conversation.draftCheckout as WhatsAppDraftCheckout | null) ?? {};

      // Authoritative backend wholesale qualification gate — must pass before Gemini/catalog/prices.
      const qualGate = await this.qualification.handleInboundGate({
        conversationId: conversation.id,
        customerId: waCustomer.customerId,
        draftCheckout: draft,
        messageText: ev.textBody,
        interactiveId: ev.interactiveId,
        lang,
      });
      if (qualGate.handled && qualGate.replyText) {
        if (qualGate.buttons?.length) {
          await this.sendAndLogButtons(conversation.id, ev.waId, qualGate.replyText, qualGate.buttons);
        } else {
          await this.sendAndLogText(conversation.id, ev.waId, qualGate.replyText);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      const buildDirectCtx = (allowConfirm = false): ToolExecutionContext => ({
        conversationId: conversation.id,
        customerId: waCustomer.customerId,
        lang,
        model: this.settings.geminiModel,
        allowOrderConfirmation: allowConfirm,
        discoveredProducts: new Map(),
        draftCheckout: { ...draft },
      });

      const currentOrderState = draft.orderState ?? conversation.stage;

      // Deterministic interactive quick-action handling (Cancel / Confirm Order / Cart / Checkout).
      if (ev.interactiveId === 'CANCEL_CHECKOUT') {
        await this.waCustomers.updateConversationDraft(conversation.id, null, {
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'BROWSING',
        });
        const msg =
          lang === 'ar'
            ? 'تم إلغاء خطوة التأكيد الحالية. منتجاتك ما زالت محفوظة في السلة، أخبرني إذا رغبت بتعديلها أو متابعة الشراء.'
            : 'Checkout confirmation cancelled. Your cart items are still saved—let me know if you want to edit them or continue.';
        await this.sendAndLogText(conversation.id, ev.waId, msg);
        await this.markEventProcessed(eventId);
        return {};
      }

      const isCancelOrderIntent =
        ev.interactiveId === 'cancel_order' ||
        ((currentOrderState === 'CART_CONFIRMATION' ||
          currentOrderState === 'AWAITING_ADDRESS' ||
          currentOrderState === 'AWAITING_PAYMENT_METHOD' ||
          currentOrderState === 'AWAITING_CONFIRMATION') &&
          /^(إلغاء|الغاء|إلغاء الطلب|الغاء الطلب|cancel|cancel order)$/i.test(ev.textBody.trim()));

      if (isCancelOrderIntent) {
        await this.waCustomers.updateConversationDraft(
          conversation.id,
          { orderState: 'CANCELLED' },
          { status: WhatsAppConversationStatus.ACTIVE, stage: 'CANCELLED' },
        );
        const msg =
          lang === 'ar'
            ? 'تم إلغاء الطلب الحالي. يمكنك متابعة التسوق أو البدء بطلب جديد في أي وقت.'
            : 'Your current order has been cancelled. You can continue shopping or start a new order anytime.';
        await this.sendAndLogText(conversation.id, ev.waId, msg);
        await this.markEventProcessed(eventId);
        return {};
      }

      if (ev.interactiveId && ev.interactiveId.startsWith('add_to_cart:')) {
        const skuOrId = ev.interactiveId.slice('add_to_cart:'.length).trim();
        const directCtx = buildDirectCtx(false);
        const res = await this.tools.executeTool(
          'add_to_cart',
          { sku: skuOrId, productId: skuOrId, quantity: 1 },
          directCtx,
        );
        if (res.ok === true) {
          await this.waCustomers.updateConversationDraft(
            conversation.id,
            { ...directCtx.draftCheckout, orderState: 'CART_BUILDING' },
            { status: WhatsAppConversationStatus.ACTIVE, stage: 'CART_BUILDING' },
          );
          const cartData = (res.cart ?? {}) as { summary?: { itemCount?: number; total?: string; currency?: string } };
          const count = cartData.summary?.itemCount ?? 1;
          const total = cartData.summary?.total ?? '0.00';
          const currency = cartData.summary?.currency ?? 'YER';
          const msg =
            lang === 'ar'
              ? `تمت إضافة المنتج إلى السلة ✅ (${count} صنف · ${total} ${currency})\nهل تريد إضافة منتج آخر أم الاستمرار في إكمال الطلب؟`
              : `Added to your cart ✅ (${count} item(s) · ${total} ${currency})\nWould you like to add another item or continue checkout?`;
          await this.sendAndLogButtons(conversation.id, ev.waId, msg, [
            { id: 'add_more_items', title: lang === 'ar' ? 'إضافة منتج آخر' : 'Add another item' },
            { id: 'continue_checkout', title: lang === 'ar' ? 'إكمال الطلب' : 'Continue checkout' },
          ]);
        } else {
          const errMsg =
            lang === 'ar'
              ? 'تعذر إضافة المنتج حالياً. يرجى التأكد من توفره أو اختيار منتج آخر.'
              : 'Could not add that item right now. Please check availability or choose another item.';
          await this.sendAndLogText(conversation.id, ev.waId, errMsg);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      if (ev.interactiveId === 'view_cart') {
        const directCtx = buildDirectCtx(false);
        const res = await this.tools.executeTool('calculate_cart', {}, directCtx);
        const cartData = (res.cart ?? {}) as {
          items?: Array<{ nameAr?: string; nameEn?: string; quantity?: number; unitPrice?: string; lineTotal?: string }>;
          summary?: { total?: string; currency?: string };
        };
        const items = cartData.items ?? [];
        if (!items.length) {
          const emptyMsg = lang === 'ar' ? 'سلتك فارغة حالياً.' : 'Your cart is currently empty.';
          await this.sendAndLogText(conversation.id, ev.waId, emptyMsg);
        } else {
          const lines = items.map((it, idx) => {
            const name = lang === 'ar' ? it.nameAr || it.nameEn || 'منتج' : it.nameEn || it.nameAr || 'Item';
            return `${idx + 1}. ${name} × ${it.quantity ?? 1} (${it.lineTotal ?? it.unitPrice ?? '0'} YER)`;
          });
          const total = cartData.summary?.total ?? '0.00';
          const msg =
            lang === 'ar'
              ? `محتويات سلتك:\n${lines.join('\n')}\n\nالإجمالي: ${total} YER`
              : `Your cart:\n${lines.join('\n')}\n\nTotal: ${total} YER`;
          await this.sendAndLogButtons(conversation.id, ev.waId, msg, [
            { id: 'add_more_items', title: lang === 'ar' ? 'إضافة منتج' : 'Add Product' },
            { id: 'continue_checkout', title: lang === 'ar' ? 'إكمال الطلب' : 'Continue Checkout' },
          ]);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      const isAddMoreItemsTrigger =
        ev.interactiveId === 'add_more_items' ||
        ((currentOrderState === 'IDLE' || currentOrderState === 'CART_BUILDING' || currentOrderState === 'CART_CONFIRMATION') &&
          /^(إضافة منتج|اضافة منتج|إضافة منتج آخر|اضافة منتج اخر|add more items|add product|add another product)$/i.test(
            ev.textBody.trim(),
          ));

      if (isAddMoreItemsTrigger) {
        const nextDraft: WhatsAppDraftCheckout = {
          ...draft,
          orderState: 'CART_BUILDING',
        };
        await this.waCustomers.updateConversationDraft(conversation.id, nextDraft, {
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'CART_BUILDING',
        });
        const addPrompt =
          lang === 'ar'
            ? 'بكل سرور! أرسل اسم المنتج أو الفئة التي تود إضافتها إلى سلتك وسأعرضها لك فوراً.'
            : 'Sure! Send the product name or category you would like to add to your cart and I will show it right away.';
        await this.sendAndLogText(conversation.id, ev.waId, addPrompt);
        await this.markEventProcessed(eventId);
        return {};
      }

      const isContinueCheckoutTrigger =
        ev.interactiveId === 'continue_checkout' ||
        ev.interactiveId === 'checkout' ||
        ((currentOrderState === 'IDLE' || currentOrderState === 'CART_BUILDING') &&
          /^(إكمال الطلب|اكمال الطلب|إتمام الطلب|اتمام الطلب|continue checkout|checkout)$/i.test(ev.textBody.trim()));

      if (isContinueCheckoutTrigger) {
        const directCtx = buildDirectCtx(false);
        const res = await this.tools.executeTool('calculate_cart', {}, directCtx);
        const cartData = (res.cart ?? {}) as {
          items?: Array<{ nameAr?: string; nameEn?: string; quantity?: number; unitPrice?: string; lineTotal?: string }>;
          summary?: { subtotal?: string; total?: string; currency?: string };
        };
        const items = cartData.items ?? [];
        if (!items.length) {
          const emptyMsg = conversation.lastOrderId
            ? lang === 'ar'
              ? 'تم إرسال طلبك السابق بنجاح، وسلتك الحالية فارغة. أرسل اسم المنتج الذي تود إضافته لبدء سلة جديدة!'
              : 'Your previous order has been submitted and your current cart is empty. Send any product name to start a new cart!'
            : lang === 'ar'
              ? 'سلتك فارغة حالياً. أضف منتجات أولاً ثم اضغط إكمال الطلب.'
              : 'Your cart is empty. Add products first before continuing checkout.';
          await this.sendAndLogText(conversation.id, ev.waId, emptyMsg);
          await this.markEventProcessed(eventId);
          return {};
        }

        const nextDraft: WhatsAppDraftCheckout = {
          ...directCtx.draftCheckout,
          orderState: 'CART_CONFIRMATION',
        };
        await this.waCustomers.updateConversationDraft(conversation.id, nextDraft, {
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'CART_CONFIRMATION',
        });
        const itemLines = items.map((it, idx) => {
          const name = lang === 'ar' ? it.nameAr || it.nameEn || 'منتج' : it.nameEn || it.nameAr || 'Item';
          return `${idx + 1}. ${name} × ${it.quantity ?? 1} — ${it.lineTotal ?? it.unitPrice ?? '0'} ${cartData.summary?.currency ?? 'YER'}`;
        });
        const subtotal = cartData.summary?.subtotal ?? cartData.summary?.total ?? '0.00';
        const currency = cartData.summary?.currency ?? 'YER';
        const cartConfirmMsg =
          lang === 'ar'
            ? `مراجعة السلة قبل إدخال العنوان:\n${itemLines.join('\n')}\n\nالمجموع الفرعي: *${subtotal} ${currency}*\nهل تود تأكيد السلة والمتابعة؟`
            : `Review your cart before entering your address:\n${itemLines.join('\n')}\n\nSubtotal: *${subtotal} ${currency}*\nWould you like to confirm your cart and continue?`;
        await this.sendAndLogButtons(conversation.id, ev.waId, cartConfirmMsg, [
          { id: 'confirm_cart', title: lang === 'ar' ? 'تأكيد السلة' : 'Confirm Cart' },
          { id: 'edit_cart', title: lang === 'ar' ? 'تعديل السلة' : 'Edit Cart' },
          { id: 'add_more_items', title: lang === 'ar' ? 'إضافة منتج' : 'Add Product' },
        ]);
        await this.markEventProcessed(eventId);
        return {};
      }

      const isConfirmCartTrigger =
        ev.interactiveId === 'confirm_cart' ||
        (currentOrderState === 'CART_CONFIRMATION' &&
          /^(تأكيد|تاكيد|تأكيد السلة|تاكيد السلة|نعم|موافق|confirm|confirm cart|yes)$/i.test(ev.textBody.trim()));

      if (isConfirmCartTrigger) {
        const directCtx = buildDirectCtx(false);
        const res = await this.tools.executeTool('calculate_cart', {}, directCtx);
        const cartData = (res.cart ?? {}) as { items?: unknown[] };
        if (!cartData.items?.length) {
          await this.waCustomers.updateConversationDraft(conversation.id, { orderState: 'IDLE' }, {
            status: WhatsAppConversationStatus.ACTIVE,
            stage: 'IDLE',
          });
          const emptyMsg =
            lang === 'ar'
              ? 'سلتك فارغة حالياً. أرسل اسم المنتج الذي تود إضافته لبدء سلة جديدة.'
              : 'Your cart is currently empty. Send a product name to start a new cart.';
          await this.sendAndLogText(conversation.id, ev.waId, emptyMsg);
          await this.markEventProcessed(eventId);
          return {};
        }

        const nextDraft: WhatsAppDraftCheckout = {
          ...directCtx.draftCheckout,
          orderState: 'AWAITING_ADDRESS',
        };
        await this.waCustomers.updateConversationDraft(conversation.id, nextDraft, {
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'AWAITING_ADDRESS',
        });
        const promptMsg =
          lang === 'ar'
            ? 'تم تأكيد السلة ✅\nلإتمام طلبك، يرجى إرسال عنوان التوصيل نصياً (المدينة، الحي، أقرب معلم) أو مشاركة موقعك عبر واتساب.'
            : 'Cart confirmed ✅\nTo complete your order, please send your delivery address (city, area, landmark) or share your WhatsApp location pin.';
        await this.sendAndLogText(conversation.id, ev.waId, promptMsg);
        await this.markEventProcessed(eventId);
        return {};
      }

      const isEditCartTrigger =
        ev.interactiveId === 'edit_cart' ||
        (currentOrderState === 'CART_CONFIRMATION' &&
          /^(تعديل|تعديل السلة|edit|edit cart)$/i.test(ev.textBody.trim()));

      if (isEditCartTrigger) {
        const nextDraft: WhatsAppDraftCheckout = {
          ...draft,
          orderState: 'CART_BUILDING',
        };
        await this.waCustomers.updateConversationDraft(conversation.id, nextDraft, {
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'CART_BUILDING',
        });
        const editMsg =
          lang === 'ar'
            ? 'يمكنك الآن تعديل سلتك كما تحب. أرسل اسم المنتج أو الكمية المطلوبة لإضافتها أو تعديلها.'
            : 'You can now update your cart. Send the product name or quantity you want to add, update, or remove.';
        await this.sendAndLogText(conversation.id, ev.waId, editMsg);
        await this.markEventProcessed(eventId);
        return {};
      }

      const isEditAddressTrigger =
        ev.interactiveId === 'edit_address' ||
        (currentOrderState === 'AWAITING_CONFIRMATION' &&
          /^(تعديل العنوان|تغيير العنوان|edit address|change address)$/i.test(ev.textBody.trim()));

      if (isEditAddressTrigger) {
        const nextDraft: WhatsAppDraftCheckout = {
          ...draft,
          orderState: 'AWAITING_ADDRESS',
          confirmationHash: undefined,
          confirmationIdempotencyKey: undefined,
        };
        await this.waCustomers.updateConversationDraft(conversation.id, nextDraft, {
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'AWAITING_ADDRESS',
        });
        const addrPrompt =
          lang === 'ar'
            ? 'حسناً، يرجى إرسال عنوان التوصيل الجديد نصياً (المدينة، الحي، أقرب معلم) أو مشاركة موقعك عبر واتساب.'
            : 'Sure, please send your updated delivery address (city, area, landmark) or share your WhatsApp location pin.';
        await this.sendAndLogText(conversation.id, ev.waId, addrPrompt);
        await this.markEventProcessed(eventId);
        return {};
      }

      const isChangePaymentTrigger =
        ev.interactiveId === 'change_payment' ||
        (currentOrderState === 'AWAITING_CONFIRMATION' &&
          /^(تغيير طريقة الدفع|تعديل طريقة الدفع|change payment|edit payment)$/i.test(ev.textBody.trim()));

      if (isChangePaymentTrigger) {
        const nextDraft: WhatsAppDraftCheckout = {
          ...draft,
          orderState: 'AWAITING_PAYMENT_METHOD',
          confirmationHash: undefined,
          confirmationIdempotencyKey: undefined,
        };
        await this.waCustomers.updateConversationDraft(conversation.id, nextDraft, {
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'AWAITING_PAYMENT_METHOD',
        });
        const payPrompt =
          lang === 'ar'
            ? 'اختر طريقة الدفع المناسبة:'
            : 'Please choose your payment method:';
        await this.sendAndLogButtons(conversation.id, ev.waId, payPrompt, [
          { id: 'PAY_COD', title: lang === 'ar' ? 'الدفع عند الاستلام' : 'Cash on Delivery' },
          { id: 'PAY_KURAIMI', title: lang === 'ar' ? 'الكريمي' : 'Kuraimi' },
          { id: 'PAY_BANK_TRANSFER', title: lang === 'ar' ? 'تحويل بنكي' : 'Bank Transfer' },
        ]);
        await this.markEventProcessed(eventId);
        return {};
      }

      const isConfirmOrderTrigger =
        ev.interactiveId === 'confirm_order' ||
        (ev.interactiveId && ev.interactiveId.startsWith('CONFIRM_ORDER:')) ||
        ((conversation.status === WhatsAppConversationStatus.AWAITING_CONFIRMATION ||
          currentOrderState === 'AWAITING_CONFIRMATION') &&
          /^(تأكيد|تاكيد|تأكيد الطلب|تاكيد الطلب|نعم|موافق|confirm|confirm order|yes)$/i.test(ev.textBody.trim()));

      if (isConfirmOrderTrigger) {
        const hashMatches =
          !ev.interactiveId ||
          ev.interactiveId === 'confirm_order' ||
          (draft.confirmationHash && ev.interactiveId === `CONFIRM_ORDER:${draft.confirmationHash}`);
        if (hashMatches && draft.confirmationHash && draft.confirmationIdempotencyKey) {
          const directCtx = buildDirectCtx(true);
          const useApprovalTool = !ev.interactiveId || !ev.interactiveId.startsWith('CONFIRM_ORDER:');
          const result = await this.tools.executeTool(
            useApprovalTool ? 'submit_order_for_approval' : 'confirm_order',
            { confirmed: true },
            directCtx,
          );
          if (result.ok === true && typeof result.orderNumber === 'string') {
            const msg =
              lang === 'ar'
                ? useApprovalTool
                  ? `تم رفع طلبك للاعتماد بنجاح!\nرقم الطلب: *${result.orderNumber}*\nالحالة: قيد الاعتماد\nالإجمالي: ${result.totalAmount} ${result.currency}\n\nتم تفريغ السلة. إذا حاب تبدأ طلب جديد، أرسل اسم المنتج أو اطلب تصفح الكتالوج!`
                  : `تم تأكيد طلبك بنجاح!\nرقم الطلب: *${result.orderNumber}*\nالإجمالي: ${result.totalAmount} ${result.currency}\n\nتم تفريغ السلة. إذا حاب تبدأ طلب جديد، أرسل اسم المنتج أو اطلب تصفح الكتالوج!`
                : useApprovalTool
                  ? `Your order has been submitted for approval!\nOrder Number: *${result.orderNumber}*\nStatus: Pending Approval\nTotal: ${result.totalAmount} ${result.currency}\n\nYour cart is now cleared. Send any product name to browse or add items to a new cart!`
                  : `Your order has been confirmed!\nOrder Number: *${result.orderNumber}*\nTotal: ${result.totalAmount} ${result.currency}\n\nYour cart is now cleared. Send any product name to browse or add items to a new cart!`;
            await this.sendAndLogButtons(conversation.id, ev.waId, msg, [
              { id: 'check_my_order', title: lang === 'ar' ? 'التأكد من طلبي' : 'Check My Order' },
              { id: 'browse_offers', title: lang === 'ar' ? 'إضافة طلب جديد' : 'New Order' },
            ]);
            if (typeof result.orderId === 'string') {
              await this.deliverInvoiceSafely(result.orderId, ev.waId);
            }
            await this.markEventProcessed(eventId);
            return { orderNumber: result.orderNumber };
          }
        }
      }

      const isCheckOrdersTrigger =
        ev.interactiveId === 'check_my_order' ||
        ev.interactiveId === 'my_orders' ||
        ev.interactiveId === 'order_status' ||
        /^(التأكد من طلبي|طلباتي|حالة طلباتي|حالة الطلب|check my order|my orders|order status)$/i.test(
          ev.textBody.trim(),
        );

      if (isCheckOrdersTrigger) {
        const recentOrders = await this.prisma.order.findMany({
          where: { customerId: waCustomer.customerId },
          orderBy: { placedAt: 'desc' },
          take: 5,
          select: { orderNumber: true, status: true, totalAmount: true, currency: true },
        });
        if (!recentOrders.length) {
          const noOrdersMsg =
            lang === 'ar'
              ? 'لا توجد طلبات مسجلة لديك حالياً. يمكنك تصفح العروض وإضافة منتجات لبدء طلب جديد!'
              : 'You have no orders recorded yet. Browse our offers to start a new order!';
          await this.sendAndLogButtons(conversation.id, ev.waId, noOrdersMsg, [
            { id: 'browse_offers', title: lang === 'ar' ? 'إضافة طلب جديد' : 'New Order' },
          ]);
        } else {
          const lines = recentOrders.map(
            (o, idx) => `${idx + 1}. *${o.orderNumber}* — ${o.status} (${String(o.totalAmount)} ${o.currency})`,
          );
          const statusMsg =
            lang === 'ar'
              ? `طلباتك الأخيرة:\n${lines.join('\n')}`
              : `Your recent orders:\n${lines.join('\n')}`;
          await this.sendAndLogButtons(conversation.id, ev.waId, statusMsg, [
            { id: 'browse_offers', title: lang === 'ar' ? 'إضافة طلب جديد' : 'New Order' },
            { id: 'view_cart', title: lang === 'ar' ? 'سلتي' : 'My Cart' },
          ]);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      if (ev.interactiveId === 'my_cart' || /^(سلتي|عرض سلتي|my cart)$/i.test(ev.textBody.trim())) {
        const directCtx = buildDirectCtx(false);
        const res = await this.tools.executeTool('calculate_cart', {}, directCtx);
        const cartData = (res.cart ?? {}) as {
          items?: Array<{ nameAr?: string; nameEn?: string; quantity?: number; unitPrice?: string; lineTotal?: string }>;
          summary?: { total?: string; currency?: string };
        };
        const items = cartData.items ?? [];
        if (!items.length) {
          const emptyMsg = lang === 'ar' ? 'سلتك فارغة حالياً.' : 'Your cart is currently empty.';
          await this.sendAndLogButtons(conversation.id, ev.waId, emptyMsg, [
            { id: 'browse_offers', title: lang === 'ar' ? 'إضافة طلب جديد' : 'New Order' },
          ]);
        } else {
          const lines = items.map((it, idx) => {
            const name = lang === 'ar' ? it.nameAr || it.nameEn || 'منتج' : it.nameEn || it.nameAr || 'Item';
            return `${idx + 1}. ${name} × ${it.quantity ?? 1} (${it.lineTotal ?? it.unitPrice ?? '0'} YER)`;
          });
          const total = cartData.summary?.total ?? '0.00';
          const msg =
            lang === 'ar'
              ? `محتويات سلتك:\n${lines.join('\n')}\n\nالإجمالي: ${total} YER`
              : `Your cart:\n${lines.join('\n')}\n\nTotal: ${total} YER`;
          await this.sendAndLogButtons(conversation.id, ev.waId, msg, [
            { id: 'add_more_items', title: lang === 'ar' ? 'إضافة منتج' : 'Add Product' },
            { id: 'continue_checkout', title: lang === 'ar' ? 'إكمال الطلب' : 'Continue Checkout' },
          ]);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      if (
        ev.interactiveId === 'browse_offers' ||
        /^(إضافة طلب جديد|تصفح العروض|العروض|browse offers|new order)$/i.test(ev.textBody.trim())
      ) {
        await this.waCustomers.updateConversationDraft(
          conversation.id,
          { ...draft, orderState: 'CART_BUILDING' },
          { status: WhatsAppConversationStatus.ACTIVE, stage: 'CART_BUILDING' },
        );
        const directCtx = buildDirectCtx(false);
        const searchRes = await this.tools.executeTool('search_products', { query: '', limit: 3 }, directCtx);
        const products = Array.isArray(searchRes.products) ? (searchRes.products as WhatsAppProductCard[]) : [];
        if (products.length > 0) {
          for (const card of products.slice(0, 3)) {
            const cardRes = await this.sendAndLogProductCard(conversation.id, ev.waId, card, lang);
            if (cardRes.errorCode === '131037') break;
          }
          const pickButtons = products.slice(0, 3).map((p) => ({
            id: `add_to_cart:${p.slug || p.productId}`,
            title: (lang === 'ar' ? p.nameAr || p.nameEn : p.nameEn || p.nameAr).slice(0, 20),
          }));
          const offerMsg =
            lang === 'ar'
              ? 'إليك أبرز العروض المتوفرة حالياً! اختر أي منتج لإضافته إلى السلة:'
              : 'Here are our current offers! Tap any product to add it to your cart:';
          await this.sendAndLogButtons(conversation.id, ev.waId, offerMsg, pickButtons);
        } else {
          const fallbackMsg =
            lang === 'ar'
              ? 'أرسل اسم المنتج الذي تبحث عنه وسأعرضه لك فوراً.'
              : 'Send the product name you are looking for and I will show it right away.';
          await this.sendAndLogText(conversation.id, ev.waId, fallbackMsg);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      // Deterministic address collection when conversation is in AWAITING_ADDRESS.
      if (
        currentOrderState === 'AWAITING_ADDRESS' &&
        !ev.interactiveId &&
        (ev.messageType === 'LOCATION' || Boolean(ev.textBody.trim()))
      ) {
        const addressText =
          ev.messageType === 'LOCATION' && ev.location
            ? ev.location.address || ev.location.name || `${ev.location.latitude},${ev.location.longitude}`
            : ev.textBody.trim();
        const directCtx = buildDirectCtx(false);
        const addrRes = await this.tools.executeTool(
          'set_delivery_address',
          {
            addressText,
            ...(ev.location
              ? {
                  latitude: ev.location.latitude,
                  longitude: ev.location.longitude,
                  ...(ev.location.name ? { name: ev.location.name } : {}),
                }
              : {}),
          },
          directCtx,
        );
        if (addrRes.ok === true) {
          const payPrompt =
            lang === 'ar'
              ? 'تم حفظ عنوان التوصيل ✅\nاختر طريقة الدفع المناسبة:'
              : 'Delivery address saved ✅\nPlease choose your payment method:';
          await this.sendAndLogButtons(
            conversation.id,
            ev.waId,
            payPrompt,
            deriveSmartActions('AWAITING_PAYMENT_METHOD', 'payment', lang).map((a) => ({ id: a.id, title: a.label })),
          );
        } else {
          const retryMsg =
            lang === 'ar'
              ? 'يرجى إرسال عنوان توصيل واضح أو مشاركة موقعك عبر واتساب.'
              : 'Please provide a clear delivery address or share your WhatsApp location pin.';
          await this.sendAndLogText(conversation.id, ev.waId, retryMsg);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      // Deterministic payment method selection when conversation is in AWAITING_PAYMENT_METHOD.
      const parsedPaymentSelection = (() => {
        if (ev.interactiveId === 'PAY_COD') return { paymentMethod: 'COD' as const };
        if (ev.interactiveId === 'PAY_KURAIMI') return { paymentMethod: 'KURAIMI' as const };
        if (ev.interactiveId === 'PAY_BANK_TRANSFER') return { paymentMethod: 'BANK_TRANSFER' as const };
        if (ev.interactiveId && ev.interactiveId.startsWith('PM_')) {
          return { paymentMethodId: ev.interactiveId.slice('PM_'.length) };
        }
        if (currentOrderState === 'AWAITING_PAYMENT_METHOD' && ev.textBody.trim()) {
          const t = ev.textBody.trim().toLowerCase();
          if (/(كريمي|kuraimi)/.test(t)) return { paymentMethod: 'KURAIMI' as const };
          if (/(تحويل|بنكي|bank|transfer)/.test(t)) return { paymentMethod: 'BANK_TRANSFER' as const };
          if (/(كاش|استلام|نقد|cod|cash)/.test(t)) return { paymentMethod: 'COD' as const };
        }
        return null;
      })();

      if (currentOrderState === 'AWAITING_PAYMENT_METHOD' && (parsedPaymentSelection || ev.textBody.trim())) {
        if (!parsedPaymentSelection) {
          const clarifyMsg =
            lang === 'ar'
              ? 'يرجى اختيار طريقة الدفع من الأزرار التالية:'
              : 'Please select a payment method using the buttons below:';
          await this.sendAndLogButtons(conversation.id, ev.waId, clarifyMsg, [
            { id: 'PAY_COD', title: lang === 'ar' ? 'الدفع عند الاستلام' : 'Cash on Delivery' },
            { id: 'PAY_KURAIMI', title: lang === 'ar' ? 'الكريمي' : 'Kuraimi' },
            { id: 'PAY_BANK_TRANSFER', title: lang === 'ar' ? 'تحويل بنكي' : 'Bank Transfer' },
          ]);
          await this.markEventProcessed(eventId);
          return {};
        }

        const directCtx = buildDirectCtx(false);
        const quoteRes = await this.tools.executeTool('set_payment_method', parsedPaymentSelection, directCtx);
        if (quoteRes.ok === true && quoteRes.readyToConfirm === true && directCtx.draftCheckout.confirmationHash) {
          const cartData = (quoteRes.cart ?? {}) as {
            items?: Array<{ nameAr?: string; nameEn?: string; quantity?: number; lineTotal?: string; unitPrice?: string }>;
          };
          const quote = (quoteRes.quote ?? {}) as {
            subtotal?: string;
            shippingFee?: string;
            deliveryFee?: string;
            totalAmount?: string;
            currency?: string;
          };
          const subtotalNum = Number(quote.subtotal ?? quote.totalAmount ?? 0);
          const deliveryNum = Number(quote.deliveryFee ?? quote.shippingFee ?? 0);
          const totalNum = Number(quote.totalAmount ?? subtotalNum + deliveryNum);
          const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
          const itemLines = (cartData.items ?? []).map((it, idx) => {
            const name = lang === 'ar' ? it.nameAr || it.nameEn || 'منتج' : it.nameEn || it.nameAr || 'Item';
            return `${idx + 1}. ${name} × ${it.quantity ?? 1} (${it.lineTotal ?? it.unitPrice ?? '0'} ${quote.currency ?? 'YER'})`;
          });
          const payLabel =
            parsedPaymentSelection.paymentMethod === 'KURAIMI'
              ? lang === 'ar'
                ? 'الكريمي'
                : 'Kuraimi'
              : parsedPaymentSelection.paymentMethod === 'BANK_TRANSFER'
                ? lang === 'ar'
                  ? 'تحويل بنكي'
                  : 'Bank Transfer'
                : lang === 'ar'
                  ? 'الدفع عند الاستلام'
                  : 'Cash on Delivery';
          const addressDisplay = draft.deliveryAddressText || '—';
          const summaryMsg =
            lang === 'ar'
              ? `ملخص طلبك:\n${itemLines.join('\n')}\n\nالعنوان: ${addressDisplay}\nطريقة الدفع: ${payLabel}\nالإجمالي النهائي: *${fmt(subtotalNum)} + ${fmt(deliveryNum)} = ${fmt(totalNum)} ${quote.currency ?? 'YER'}*\n\nهل ترغب في تأكيد ورفع الطلب للاعتماد؟`
              : `Order Summary:\n${itemLines.join('\n')}\n\nAddress: ${addressDisplay}\nPayment: ${payLabel}\nFinal Total: *${fmt(subtotalNum)} + ${fmt(deliveryNum)} = ${fmt(totalNum)} ${quote.currency ?? 'YER'}*\n\nWould you like to confirm and submit this order for approval?`;
          await this.sendAndLogButtons(conversation.id, ev.waId, summaryMsg, [
            { id: 'confirm_order', title: lang === 'ar' ? 'أؤكد الطلب' : 'Confirm Order' },
            { id: 'edit_address', title: lang === 'ar' ? 'تعديل العنوان' : 'Edit Address' },
            { id: 'change_payment', title: lang === 'ar' ? 'تغيير طريقة الدفع' : 'Change Payment' },
          ]);
        } else {
          const retryMsg =
            lang === 'ar'
              ? 'تعذر تجهيز ملخص الطلب حالياً. يرجى التأكد من المنتجات في السلة وإعادة المحاولة.'
              : 'Could not prepare the order summary right now. Please check your cart items and try again.';
          await this.sendAndLogText(conversation.id, ev.waId, retryMsg);
        }
        await this.markEventProcessed(eventId);
        return {};
      }

      if (circuitOpen) {
        this.logger.warn(
          JSON.stringify({
            event: 'whatsapp.auto_reply.circuit_open',
            eventId,
            conversationId: conversation.id,
            reason: 'meta_131037_display_name_unapproved',
          }),
        );
        await this.markEventProcessed(eventId);
        return { receiveOnly: true };
      }

      // Download inbound image if customer sent a product photo.
      let inlineImage: { mimeType: string; data: string } | undefined;
      if (ev.messageType === 'IMAGE' && ev.mediaId) {
        const downloaded = await this.waClient.downloadMedia(ev.mediaId);
        if (downloaded) inlineImage = { mimeType: downloaded.mimeType, data: downloaded.base64 };
      }

      const reply = await this.geminiCommerce.respond({
        conversationId: conversation.id,
        customerId: waCustomer.customerId,
        customerName: waCustomer.customer.fullName,
        conversationStatus: conversation.status,
        draftCheckout: draft,
        hasRecentOrder: Boolean(conversation.lastOrderId),
        messageText: ev.textBody,
        interactiveId: ev.interactiveId,
        inlineImage,
        lang,
      });

      if (reply.needsHumanReview) {
        await this.prisma.whatsAppConversation.update({
          where: { id: conversation.id },
          data: { status: WhatsAppConversationStatus.ESCALATED },
        });
        this.logger.log(
          JSON.stringify({
            event: 'whatsapp.auto_reply.escalated',
            conversationId: conversation.id,
            reason: reply.escalationReason ?? 'needs_human_review',
          }),
        );
        await this.markEventProcessed(eventId);
        return {};
      }

      // Send up to N product image cards first; abort remaining outbound calls immediately on #131037.
      for (const card of reply.productCards.slice(0, this.settings.maxProductCards)) {
        const cardRes = await this.sendAndLogProductCard(conversation.id, ev.waId, card, lang);
        if (cardRes.errorCode === '131037') {
          await this.markEventProcessed(eventId);
          return {};
        }
      }

      // Send the main conversational reply (with interactive controls when appropriate).
      if (reply.quickAction === 'CONFIRM_ORDER' && reply.draftCheckout.confirmationHash) {
        await this.sendAndLogConfirmButtons(
          conversation.id,
          ev.waId,
          reply.replyText,
          reply.draftCheckout.confirmationHash,
          lang,
        );
      } else if (reply.quickAction === 'SELECT_DELIVERY') {
        await this.sendDeliveryOptionsOrText(conversation.id, ev.waId, reply.replyText, lang);
      } else if (reply.quickAction === 'SELECT_PAYMENT') {
        await this.sendPaymentOptionsOrText(conversation.id, ev.waId, reply.replyText, lang);
      } else {
        await this.sendAndLogText(conversation.id, ev.waId, reply.replyText);
      }

      if (reply.createdOrderId) {
        await this.deliverInvoiceSafely(reply.createdOrderId, ev.waId);
      }

      await this.markEventProcessed(eventId);
      return {};
    } catch (err) {
      this.logger.error(`Failed processing inbound WhatsApp event ${eventId}: ${(err as Error).message}`);
      await this.prisma.whatsAppWebhookEvent.update({
        where: { id: eventId },
        data: { status: WhatsAppWebhookEventStatus.FAILED, lastError: (err as Error).message.slice(0, 500) },
      });
      throw err;
    }
  }

  private async markEventProcessed(eventId: string) {
    await this.prisma.whatsAppWebhookEvent.update({
      where: { id: eventId },
      data: { status: WhatsAppWebhookEventStatus.PROCESSED, processedAt: new Date(), lastError: null },
    });
  }

  private async checkRateLimit(customerId: string): Promise<boolean> {
    const now = new Date();
    const minBucket = Math.floor(now.getTime() / 60_000);
    const dayBucket = now.toISOString().slice(0, 10);
    const [mCount, dCount] = await Promise.all([
      this.cache.increment(`wa:rl:m:${customerId}:${minBucket}`, 60),
      this.cache.increment(`wa:rl:d:${customerId}:${dayBucket}`, 86_400),
    ]);
    return mCount <= this.settings.rateLimitPerMinute && dCount <= this.settings.rateLimitPerDay;
  }

  private async sendAndLogText(conversationId: string, toWaId: string, text: string) {
    if (await this.isDisplayNameBlocked()) {
      await this.waCustomers.recordOutboundMessage({
        conversationId,
        type: WhatsAppMessageType.TEXT,
        status: WhatsAppMessageStatus.FAILED,
        textBody: text,
        errorCode: '131037',
        errorMessage: 'meta_131037_display_name_unapproved',
      });
      return {
        status: 'FAILED' as const,
        errorCode: '131037',
        errorMessage: 'meta_131037_display_name_unapproved',
      };
    }
    const res = await this.waClient.sendText(toWaId, text);
    const is131037 = res.errorCode === '131037';
    if (is131037) await this.tripDisplayNameCircuitBreaker();
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: WhatsAppMessageType.TEXT,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: text,
      errorCode: res.errorCode,
      errorMessage: is131037 ? 'meta_131037_display_name_unapproved' : res.errorMessage,
    });
    if (res.status === 'SENT') await this.clearDisplayNameCircuitBreaker();
    return res;
  }

  private async sendAndLogProductCard(conversationId: string, toWaId: string, card: WhatsAppProductCard, lang: Lang) {
    const caption = formatProductCaption(card, lang);
    const res = card.imageUrl
      ? await this.waClient.sendImage(toWaId, card.imageUrl, caption)
      : await this.waClient.sendText(toWaId, caption);
    const is131037 = res.errorCode === '131037';
    if (is131037) await this.tripDisplayNameCircuitBreaker();
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: card.imageUrl ? WhatsAppMessageType.IMAGE : WhatsAppMessageType.TEXT,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: caption,
      mediaUrl: card.imageUrl ?? undefined,
      payload: { productId: card.productId, priceYER: card.priceYER },
      errorCode: res.errorCode,
      errorMessage: is131037 ? 'meta_131037_display_name_unapproved' : res.errorMessage,
    });
    if (res.status === 'SENT') await this.clearDisplayNameCircuitBreaker();
    return res;
  }

  private async deliverInvoiceSafely(orderId: string, customerWaId: string) {
    try {
      await this.invoicePdf.generateAndDeliver(orderId, customerWaId);
    } catch (err) {
      this.logger.warn(`PDF invoice delivery failed for order ${orderId}: ${(err as Error).message}`);
    }
  }

  private async sendAndLogButtons(
    conversationId: string,
    toWaId: string,
    bodyText: string,
    buttons: Array<{ id: string; title: string }>,
  ) {
    if (await this.isDisplayNameBlocked()) {
      await this.waCustomers.recordOutboundMessage({
        conversationId,
        type: WhatsAppMessageType.INTERACTIVE,
        status: WhatsAppMessageStatus.FAILED,
        textBody: bodyText,
        payload: { buttons },
        errorCode: '131037',
        errorMessage: 'meta_131037_display_name_unapproved',
      });
      return {
        status: 'FAILED' as const,
        errorCode: '131037',
        errorMessage: 'meta_131037_display_name_unapproved',
      };
    }
    const res = await this.waClient.sendInteractiveButtons(toWaId, bodyText, buttons, {
      footerText: 'tawreedpluse.ye',
    });
    const is131037 = res.errorCode === '131037';
    if (is131037) await this.tripDisplayNameCircuitBreaker();
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: WhatsAppMessageType.INTERACTIVE,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: bodyText,
      payload: { buttons },
      errorCode: res.errorCode,
      errorMessage: is131037 ? 'meta_131037_display_name_unapproved' : res.errorMessage,
    });
    if (res.status === 'SENT') await this.clearDisplayNameCircuitBreaker();
    return res;
  }

  private async sendAndLogConfirmButtons(
    conversationId: string,
    toWaId: string,
    bodyText: string,
    confirmationHash: string,
    lang: Lang,
  ) {
    const buttons =
      lang === 'ar'
        ? [
            { id: `CONFIRM_ORDER:${confirmationHash}`, title: 'تأكيد الطلب' },
            { id: 'CANCEL_CHECKOUT', title: 'تعديل / إلغاء' },
          ]
        : [
            { id: `CONFIRM_ORDER:${confirmationHash}`, title: 'Confirm Order' },
            { id: 'CANCEL_CHECKOUT', title: 'Modify / Cancel' },
          ];
    const res = await this.waClient.sendInteractiveButtons(toWaId, bodyText, buttons, {
      footerText: 'tawreedpluse.ye',
    });
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: WhatsAppMessageType.INTERACTIVE,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: bodyText,
      payload: { buttons },
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
    });
  }

  private async sendDeliveryOptionsOrText(conversationId: string, toWaId: string, bodyText: string, lang: Lang) {
    const methods = await this.delivery.listEnabledMethods(lang);
    if (!methods.length) return this.sendAndLogText(conversationId, toWaId, bodyText);
    const buttons = methods.slice(0, 3).map((m) => ({
      id: `DELIVERY_METHOD:${m.method}`,
      title: (m.name ?? m.method).slice(0, 20),
    }));
    const res = await this.waClient.sendInteractiveButtons(toWaId, bodyText, buttons);
    const is131037 = res.errorCode === '131037';
    if (is131037) await this.tripDisplayNameCircuitBreaker();
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: WhatsAppMessageType.INTERACTIVE,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: bodyText,
      payload: { buttons },
      errorCode: res.errorCode,
      errorMessage: is131037 ? 'meta_131037_display_name_unapproved' : res.errorMessage,
    });
    if (res.status === 'SENT') await this.clearDisplayNameCircuitBreaker();
    return res;
  }

  private async sendPaymentOptionsOrText(conversationId: string, toWaId: string, bodyText: string, lang: Lang) {
    const methods = await this.paymentMethods.listCustomerMethods({}, lang);
    if (!methods.length) return this.sendAndLogText(conversationId, toWaId, bodyText);
    const sections = [
      {
        title: lang === 'ar' ? 'طرق الدفع المتاحة' : 'Payment Methods',
        rows: methods.slice(0, 10).map((m) => ({
          id: `PAYMENT_METHOD:${m.id}`,
          title: (m.name ?? m.code).slice(0, 24),
          description: (m.description || m.providerName || m.type).slice(0, 72),
        })),
      },
    ];
    const res = await this.waClient.sendInteractiveList(
      toWaId,
      bodyText,
      lang === 'ar' ? 'اختر طريقة الدفع' : 'Select Payment',
      sections,
    );
    const is131037 = res.errorCode === '131037';
    if (is131037) await this.tripDisplayNameCircuitBreaker();
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: WhatsAppMessageType.INTERACTIVE,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: bodyText,
      payload: { sections },
      errorCode: res.errorCode,
      errorMessage: is131037 ? 'meta_131037_display_name_unapproved' : res.errorMessage,
    });
    if (res.status === 'SENT') await this.clearDisplayNameCircuitBreaker();
    return res;
  }

  // ---------------------------------------------------------------- Admin inspection
  private parseOptionalDateBounds(from?: string, to?: string): { fromDate?: Date; toDate?: Date } {
    let fromDate: Date | undefined;
    let toDate: Date | undefined;
    if (from) {
      fromDate = new Date(from);
      if (/^\d{4}-\d{2}-\d{2}$/.test(from)) fromDate.setUTCHours(0, 0, 0, 0);
      if (Number.isNaN(fromDate.getTime())) throw new BadRequestException('Invalid "from" date');
    }
    if (to) {
      toDate = new Date(to);
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) toDate.setUTCHours(23, 59, 59, 999);
      if (Number.isNaN(toDate.getTime())) throw new BadRequestException('Invalid "to" date');
    }
    if (fromDate && toDate && fromDate > toDate) {
      throw new BadRequestException('"from" must be before "to"');
    }
    return { fromDate, toDate };
  }

  private shapeInboxMessage(m: {
    id: string;
    conversationId: string;
    direction: string;
    type: WhatsAppMessageType;
    status: WhatsAppMessageStatus;
    textBody: string | null;
    mediaUrl: string | null;
    mediaId: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    sentAt: Date | null;
    deliveredAt: Date | null;
    readAt: Date | null;
    createdAt: Date;
  }) {
    return {
      id: m.id,
      conversationId: m.conversationId,
      direction: m.direction,
      type: m.type,
      status: m.status,
      textBody: m.textBody,
      mediaUrl: m.mediaUrl,
      hasMedia: Boolean(m.mediaUrl || m.mediaId),
      errorCode: m.errorCode,
      errorMessage: m.errorMessage,
      sentAt: m.sentAt,
      deliveredAt: m.deliveredAt,
      readAt: m.readAt,
      createdAt: m.createdAt,
    };
  }

  private async getUnreadCountsMap(conversationIds: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (!conversationIds.length) return map;
    if (typeof this.prisma.whatsAppMessage?.groupBy === 'function') {
      const grouped = await this.prisma.whatsAppMessage.groupBy({
        by: ['conversationId'],
        where: {
          conversationId: { in: conversationIds },
          direction: WhatsAppMessageDirection.INBOUND,
          status: { not: WhatsAppMessageStatus.READ },
        },
        _count: { _all: true },
      });
      for (const row of grouped) {
        map.set(row.conversationId, row._count._all);
      }
      return map;
    }
    const counts = await Promise.all(
      conversationIds.map(async (conversationId) => [
        conversationId,
        await this.prisma.whatsAppMessage.count({
          where: {
            conversationId,
            direction: WhatsAppMessageDirection.INBOUND,
            status: { not: WhatsAppMessageStatus.READ },
          },
        }),
      ] as const),
    );
    for (const [id, count] of counts) map.set(id, count);
    return map;
  }

  async listConversations(query: WhatsAppConversationQueryDto | number = new WhatsAppConversationQueryDto(), legacyLimit?: number) {
    const q: WhatsAppConversationQueryDto =
      typeof query === 'number'
        ? Object.assign(new WhatsAppConversationQueryDto(), { page: query, limit: legacyLimit ?? 20 })
        : query;
    const page = q.page ?? 1;
    const limit = Math.min(100, Math.max(1, q.limit ?? 20));
    const search = q.search?.trim();
    const { fromDate, toDate } = this.parseOptionalDateBounds(q.from, q.to);
    const digits = search ? search.replace(/\D/g, '') : '';
    const strippedDigits = digits.replace(/^0+/, '');
    const digitVariants = [...new Set([digits, strippedDigits].filter((d) => d.length >= 4))];

    const where: Prisma.WhatsAppConversationWhereInput = {
      waCustomer: { customer: { deletedAt: null } },
      ...(q.status ? { status: q.status } : {}),
      ...(fromDate || toDate
        ? {
            lastMessageAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
      ...(q.unreadOnly
        ? {
            messages: {
              some: {
                direction: WhatsAppMessageDirection.INBOUND,
                status: { not: WhatsAppMessageStatus.READ },
              },
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { waCustomer: { profileName: { contains: search, mode: 'insensitive' } } },
              { waCustomer: { phone: { contains: search, mode: 'insensitive' } } },
              { waCustomer: { waId: { contains: search, mode: 'insensitive' } } },
              ...digitVariants.flatMap((d) => [
                { waCustomer: { waId: { contains: d } } },
                { waCustomer: { phone: { contains: d } } },
                { waCustomer: { customer: { phone: { contains: d } } } },
              ]),
              { waCustomer: { customer: { fullName: { contains: search, mode: 'insensitive' } } } },
              { waCustomer: { customer: { phone: { contains: search, mode: 'insensitive' } } } },
              { waCustomer: { customer: { businessName: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };

    const messageSelect = {
      id: true,
      conversationId: true,
      direction: true,
      type: true,
      status: true,
      textBody: true,
      mediaUrl: true,
      mediaId: true,
      errorCode: true,
      errorMessage: true,
      sentAt: true,
      deliveredAt: true,
      readAt: true,
      createdAt: true,
    } satisfies Prisma.WhatsAppMessageSelect;

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.whatsAppConversation.findMany({
        where,
        select: {
          id: true,
          waCustomerId: true,
          status: true,
          stage: true,
          lastOrderId: true,
          lastMessageAt: true,
          createdAt: true,
          updatedAt: true,
          waCustomer: {
            select: {
              id: true,
              waId: true,
              phone: true,
              profileName: true,
              locale: true,
              customerId: true,
              lastSeenAt: true,
              customer: {
                select: {
                  id: true,
                  fullName: true,
                  phone: true,
                  email: true,
                  avatar: true,
                  city: true,
                  status: true,
                  qualificationStatus: true,
                  isWholesaleBuyer: true,
                  businessName: true,
                  orderCount: true,
                  totalSpend: true,
                },
              },
            },
          },
          messages: {
            select: messageSelect,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
          },
          _count: { select: { messages: true } },
        },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(page, limit),
      }),
      this.prisma.whatsAppConversation.count({ where }),
    ]);

    const unreadMap = await this.getUnreadCountsMap(rows.map((r) => r.id));

    const items = rows.map((row) => {
      const latest = row.messages?.[0];
      return {
        id: row.id,
        waCustomerId: row.waCustomerId,
        status: row.status,
        stage: row.stage,
        lastOrderId: row.lastOrderId,
        lastMessageAt: row.lastMessageAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        unreadCount: unreadMap.get(row.id) ?? 0,
        messageCount: row._count?.messages ?? 0,
        lastMessage: latest ? this.shapeInboxMessage(latest) : null,
        waCustomer: row.waCustomer
          ? {
              id: row.waCustomer.id,
              waId: row.waCustomer.waId,
              phone: row.waCustomer.phone,
              profileName: row.waCustomer.profileName,
              locale: row.waCustomer.locale,
              customerId: row.waCustomer.customerId,
              lastSeenAt: row.waCustomer.lastSeenAt,
              customer: row.waCustomer.customer
                ? {
                    id: row.waCustomer.customer.id,
                    fullName: row.waCustomer.customer.fullName,
                    phone: row.waCustomer.customer.phone,
                    email: row.waCustomer.customer.email,
                    avatar: row.waCustomer.customer.avatar,
                    city: row.waCustomer.customer.city,
                    status: row.waCustomer.customer.status,
                    qualificationStatus: row.waCustomer.customer.qualificationStatus,
                    isWholesaleBuyer: row.waCustomer.customer.isWholesaleBuyer,
                    businessName: row.waCustomer.customer.businessName,
                    orderCount: row.waCustomer.customer.orderCount,
                    totalSpend: money(row.waCustomer.customer.totalSpend),
                  }
                : null,
            }
          : null,
      };
    });

    return paginated(items, total, page, limit);
  }

  private async ensureConversationAccessible(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('Invalid conversation ID');
    const conv = await this.prisma.whatsAppConversation.findFirst({
      where: { id, waCustomer: { customer: { deletedAt: null } } },
      select: {
        id: true,
        waCustomerId: true,
        status: true,
        stage: true,
        lastOrderId: true,
        lastMessageAt: true,
        createdAt: true,
        updatedAt: true,
        waCustomer: {
          select: {
            id: true,
            waId: true,
            phone: true,
            profileName: true,
            locale: true,
            customerId: true,
            lastSeenAt: true,
            createdAt: true,
            customer: {
              select: {
                id: true,
                fullName: true,
                phone: true,
                email: true,
                avatar: true,
                city: true,
                status: true,
                qualificationStatus: true,
                isWholesaleBuyer: true,
                businessName: true,
                businessAddress: true,
                totalSpend: true,
                orderCount: true,
                lastOrderAt: true,
                createdAt: true,
              },
            },
          },
        },
        _count: { select: { messages: true } },
      },
    });
    if (!conv || !conv.waCustomer?.customer) throw new NotFoundException('Conversation not found');
    return conv;
  }

  async getConversationDetail(id: string) {
    const conv = await this.ensureConversationAccessible(id);
    const [unreadCount, recentOrders] = await Promise.all([
      this.prisma.whatsAppMessage.count({
        where: {
          conversationId: id,
          direction: WhatsAppMessageDirection.INBOUND,
          status: { not: WhatsAppMessageStatus.READ },
        },
      }),
      this.prisma.order.findMany({
        where: { customerId: conv.waCustomer.customerId },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          paymentStatus: true,
          totalAmount: true,
          currency: true,
          placedAt: true,
        },
        orderBy: { placedAt: 'desc' },
        take: 5,
      }),
    ]);

    return {
      id: conv.id,
      waCustomerId: conv.waCustomerId,
      status: conv.status,
      stage: conv.stage,
      lastOrderId: conv.lastOrderId,
      lastMessageAt: conv.lastMessageAt,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
      unreadCount,
      messageCount: conv._count?.messages ?? 0,
      waCustomer: {
        id: conv.waCustomer.id,
        waId: conv.waCustomer.waId,
        phone: conv.waCustomer.phone,
        profileName: conv.waCustomer.profileName,
        locale: conv.waCustomer.locale,
        customerId: conv.waCustomer.customerId,
        lastSeenAt: conv.waCustomer.lastSeenAt,
        createdAt: conv.waCustomer.createdAt,
        customer: {
          id: conv.waCustomer.customer.id,
          fullName: conv.waCustomer.customer.fullName,
          phone: conv.waCustomer.customer.phone,
          email: conv.waCustomer.customer.email,
          avatar: conv.waCustomer.customer.avatar,
          city: conv.waCustomer.customer.city,
          status: conv.waCustomer.customer.status,
          qualificationStatus: conv.waCustomer.customer.qualificationStatus,
          isWholesaleBuyer: conv.waCustomer.customer.isWholesaleBuyer,
          businessName: conv.waCustomer.customer.businessName,
          businessAddress: conv.waCustomer.customer.businessAddress,
          orderCount: conv.waCustomer.customer.orderCount,
          lastOrderAt: conv.waCustomer.customer.lastOrderAt,
          createdAt: conv.waCustomer.customer.createdAt,
          totalSpend: money(conv.waCustomer.customer.totalSpend),
        },
      },
      recentOrders: recentOrders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        paymentStatus: o.paymentStatus,
        totalAmount: money(o.totalAmount),
        currency: o.currency,
        placedAt: o.placedAt,
      })),
    };
  }

  async listConversationMessages(id: string, query: WhatsAppMessageQueryDto) {
    await this.ensureConversationAccessible(id);
    const page = query.page ?? 1;
    const limit = Math.min(100, Math.max(1, query.limit ?? 30));
    const order: 'asc' | 'desc' = query.sortOrder === 'desc' ? 'desc' : 'asc';
    const where: Prisma.WhatsAppMessageWhereInput = { conversationId: id };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.whatsAppMessage.findMany({
        where,
        select: {
          id: true,
          conversationId: true,
          direction: true,
          type: true,
          status: true,
          textBody: true,
          mediaUrl: true,
          mediaId: true,
          errorCode: true,
          errorMessage: true,
          sentAt: true,
          deliveredAt: true,
          readAt: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: order }, { id: order }],
        ...pageArgs(page, limit),
      }),
      this.prisma.whatsAppMessage.count({ where }),
    ]);

    return paginated(rows.map((m) => this.shapeInboxMessage(m)), total, page, limit);
  }

  async markConversationAsRead(id: string) {
    await this.ensureConversationAccessible(id);
    const result = await this.prisma.whatsAppMessage.updateMany({
      where: {
        conversationId: id,
        direction: WhatsAppMessageDirection.INBOUND,
        status: { not: WhatsAppMessageStatus.READ },
      },
      data: {
        status: WhatsAppMessageStatus.READ,
        readAt: new Date(),
      },
    });
    return { conversationId: id, markedRead: result.count };
  }

  async generateConversationAiDraft(id: string, input?: { language?: 'ar' | 'en' }) {
    const conv = await this.prisma.whatsAppConversation.findFirst({
      where: {
        id,
        waCustomer: { customer: { deletedAt: null } },
      },
      select: {
        id: true,
        status: true,
        draftCheckout: true,
        waCustomer: {
          select: {
            customerId: true,
            profileName: true,
            customer: {
              select: {
                fullName: true,
                qualificationStatus: true,
              },
            },
          },
        },
      },
    });
    if (!conv) throw new NotFoundException('Conversation not found');

    const draft = await this.geminiCommerce.generateDraftReply({
      conversationId: conv.id,
      customerId: conv.waCustomer.customerId,
      customerName: conv.waCustomer.customer.fullName || conv.waCustomer.profileName || 'Customer',
      conversationStatus: conv.status,
      wholesaleStatus: conv.waCustomer.customer.qualificationStatus,
      draftCheckout: (conv.draftCheckout as WhatsAppDraftCheckout | null) ?? {},
      preferredLanguage: input?.language,
    });

    return {
      conversationId: conv.id,
      ...draft,
    };
  }

  async listWebhookEvents(page = 1, limit = 20) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.whatsAppWebhookEvent.findMany({
        select: {
          id: true,
          eventType: true,
          status: true,
          attempts: true,
          lastError: true,
          processedAt: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
        ...pageArgs(page, limit),
      }),
      this.prisma.whatsAppWebhookEvent.count(),
    ]);
    return paginated(rows, total, page, limit);
  }

  getSandboxStatus() {
    const s = this.settings;
    return {
      mode: s.sandboxMode ? 'TEST_MODE' : 'LIVE',
      enabled: s.enabled,
      autoReplyEnabled: this.canAutoReply(),
      sandboxMode: s.sandboxMode,
      apiVersion: s.apiVersion,
      phoneNumberId: s.phoneNumberId || null,
      verifiedTestRecipientCount: s.testRecipients.length,
      hasAccessToken: Boolean(s.accessToken),
      hasAppSecret: Boolean(s.appSecret),
      hasVerifyToken: Boolean(s.verifyToken),
    };
  }

  private async checkConversationLoopGuard(conversationId: string, textBody: string): Promise<boolean> {
    const minBucket = Math.floor(Date.now() / 60_000);
    const convCount = await this.cache.increment(`wa:conv-rl:${conversationId}:${minBucket}`, 60);
    const maxPerMinute = Math.max(10, this.settings.rateLimitPerMinute || 10);
    if (convCount > maxPerMinute) return false;

    const clean = textBody.trim().toLowerCase();
    if (clean.length >= 2) {
      const hash = createHash('sha256').update(clean).digest('hex').slice(0, 16);
      const dupCount = await this.cache.increment(`wa:conv-loop:${conversationId}:${hash}`, 15);
      if (dupCount > 2) return false;
    }
    return true;
  }

  private async getStoredControls(): Promise<{
    manualSendEnabled: boolean;
    autoReplyEnabled: boolean;
    updatedByUserId: string | null;
    updatedByName: string | null;
    updatedAt: string | null;
  }> {
    try {
      const row = await this.prisma.appSetting?.findUnique?.({ where: { key: 'WHATSAPP_CONTROLS' } });
      const val = (row?.value as Record<string, unknown> | undefined) ?? {};
      return {
        manualSendEnabled: val.manualSendEnabled === true,
        autoReplyEnabled: val.autoReplyEnabled === true,
        updatedByUserId: typeof val.updatedByUserId === 'string' ? val.updatedByUserId : null,
        updatedByName: typeof val.updatedByName === 'string' ? val.updatedByName : null,
        updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : row?.updatedAt?.toISOString() ?? null,
      };
    } catch {
      return {
        manualSendEnabled: false,
        autoReplyEnabled: false,
        updatedByUserId: null,
        updatedByName: null,
        updatedAt: null,
      };
    }
  }

  private getApprovedTemplateNames(): string[] {
    const s = this.settings;
    const fromEnv = (process.env.WHATSAPP_APPROVED_TEMPLATES ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const list = new Set<string>(fromEnv);
    if (s.otpTemplateName) list.add(s.otpTemplateName);
    if (s.sandboxMode) list.add('hello_world');
    return Array.from(list);
  }

  private displayNameCircuitKey(): string {
    return `wa:circuit:131037:${this.settings?.phoneNumberId || 'default'}`;
  }

  private async isDisplayNameBlocked(): Promise<boolean> {
    try {
      const hit = await this.cache.get<{ blocked?: boolean }>(this.displayNameCircuitKey());
      return Boolean(hit?.blocked);
    } catch {
      return false;
    }
  }

  private async tripDisplayNameCircuitBreaker(): Promise<void> {
    try {
      await this.cache.set(
        this.displayNameCircuitKey(),
        {
          blocked: true,
          errorCode: '131037',
          reason: 'meta_131037_display_name_unapproved',
          phoneNumberId: this.settings?.phoneNumberId || null,
          trippedAt: new Date().toISOString(),
        },
        900,
      );
      this.logger.warn(
        JSON.stringify({
          event: 'whatsapp.auto_reply.circuit_tripped',
          errorCode: '131037',
          reason: 'meta_131037_display_name_unapproved',
          phoneNumberId: this.settings?.phoneNumberId || null,
        }),
      );
    } catch {
      /* non-fatal */
    }
  }

  private async clearDisplayNameCircuitBreaker(): Promise<void> {
    try {
      if (typeof this.cache.del === 'function') {
        await this.cache.del(this.displayNameCircuitKey());
      }
    } catch {
      /* non-fatal */
    }
  }

  async getControls() {
    const stored = await this.getStoredControls();
    const s = this.settings;
    const displayNameBlocked = await this.isDisplayNameBlocked();
    return {
      manualSendEnabled: stored.manualSendEnabled,
      autoReplyEnabled: stored.autoReplyEnabled,
      effectiveManualSendEnabled: this.waClient.canSend && stored.manualSendEnabled,
      effectiveAutoReplyEnabled: this.canAutoReply() && this.waClient.canSend && stored.autoReplyEnabled && !displayNameBlocked,
      displayNameBlocked,
      outboundConfigured: Boolean(s.accessToken && s.phoneNumberId && s.apiVersion),
      approvedTemplates: this.getApprovedTemplateNames(),
      envFlags: {
        whatsappEnabled: Boolean(s.enabled),
        autoReplyEnabled: Boolean(s.autoReplyEnabled),
        sandboxMode: Boolean(s.sandboxMode),
      },
      updatedByUserId: stored.updatedByUserId,
      updatedByName: stored.updatedByName,
      updatedAt: stored.updatedAt,
    };
  }

  async updateControls(dto: WhatsAppControlsUpdateDto, actor: AdminPrincipal) {
    const before = await this.getStoredControls();
    const nextManual = dto.manualSendEnabled ?? before.manualSendEnabled;
    const nextAuto = dto.autoReplyEnabled ?? before.autoReplyEnabled;

    if (dto.autoReplyEnabled === true && !before.autoReplyEnabled && dto.confirmAutoReply !== true) {
      throw new BadRequestException(
        'Explicit administrator confirmation (confirmAutoReply: true) is required to enable Gemini automatic replies',
      );
    }

    const nowIso = new Date().toISOString();
    const nextValue = {
      manualSendEnabled: nextManual,
      autoReplyEnabled: nextAuto,
      updatedByUserId: actor.id,
      updatedByName: actor.fullName,
      updatedAt: nowIso,
    };

    await this.prisma.appSetting.upsert({
      where: { key: 'WHATSAPP_CONTROLS' },
      create: {
        key: 'WHATSAPP_CONTROLS',
        value: nextValue as Prisma.InputJsonValue,
        isPublic: false,
        description: 'Independent runtime toggles for manual WhatsApp sending and Gemini automatic replies',
      },
      update: {
        value: nextValue as Prisma.InputJsonValue,
        isPublic: false,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        action: 'whatsapp.controls.updated',
        entityType: 'AppSetting',
        entityId: 'WHATSAPP_CONTROLS',
        oldValues: {
          manualSendEnabled: before.manualSendEnabled,
          autoReplyEnabled: before.autoReplyEnabled,
        } as Prisma.InputJsonValue,
        newValues: {
          manualSendEnabled: nextManual,
          autoReplyEnabled: nextAuto,
          updatedByName: actor.fullName,
          updatedAt: nowIso,
        } as Prisma.InputJsonValue,
      },
    });

    this.logger.log(
      JSON.stringify({
        event: 'whatsapp.controls.updated',
        actorUserId: actor.id,
        manualSendEnabled: nextManual,
        autoReplyEnabled: nextAuto,
        updatedAt: nowIso,
      }),
    );

    return this.getControls();
  }

  private async handleRateLimitTriggered(
    conversationId: string,
    waId: string,
    lang: Lang,
    eventTimestampIso?: string,
  ): Promise<void> {
    const WINDOW_MS = 24 * 60 * 60 * 1000;
    const eventTimeMs = eventTimestampIso ? Date.parse(eventTimestampIso) : Date.now();
    const within24h = Number.isFinite(eventTimeMs) && Date.now() - eventTimeMs <= WINDOW_MS;

    if (!within24h) {
      await this.prisma.whatsAppConversation.update({
        where: { id: conversationId },
        data: { status: WhatsAppConversationStatus.ESCALATED },
      });
      this.logger.warn(
        JSON.stringify({
          event: 'whatsapp.rate_limit.escalated_outside_window',
          conversationId,
        }),
      );
      return;
    }

    const noticeKey = `wa:rl-notice:sent:${conversationId}`;
    let shouldSendNotice = false;
    await this.cache.atomicUpdate<{ sentAt: string }>(noticeKey, 180, (current) => {
      if (current) {
        return { next: current };
      }
      shouldSendNotice = true;
      return { next: { sentAt: new Date().toISOString() }, ttlSeconds: 180 };
    });

    if (!shouldSendNotice) {
      await this.prisma.whatsAppConversation.update({
        where: { id: conversationId },
        data: { status: WhatsAppConversationStatus.ESCALATED },
      });
      this.logger.warn(
        JSON.stringify({
          event: 'whatsapp.rate_limit.escalated_suppressed_duplicate_notice',
          conversationId,
        }),
      );
      return;
    }

    const msg =
      lang === 'ar'
        ? 'وصلت إلى الحد الأقصى للرسائل حالياً. يرجى المحاولة مرة أخرى بعد دقيقة.'
        : 'You have reached the message rate limit. Please try again in a minute.';
    await this.sendAndLogText(conversationId, waId, msg);
  }

  async sendManualMessage(conversationId: string, dto: WhatsAppManualSendDto, actor: AdminPrincipal) {
    if (dto.confirmed !== true) {
      throw new BadRequestException('Explicit administrator confirmation is required before sending');
    }

    const controls = await this.getControls();
    if (!controls.manualSendEnabled) {
      throw new ForbiddenException('Manual WhatsApp sending is disabled in Admin Controls');
    }
    if (!this.waClient.canSend) {
      throw new BadRequestException('WhatsApp Cloud API outbound is disabled or unconfigured');
    }

    const conv = await this.prisma.whatsAppConversation.findFirst({
      where: { id: conversationId, waCustomer: { customer: { deletedAt: null } } },
      select: {
        id: true,
        waCustomer: { select: { waId: true } },
      },
    });
    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    const latestInbound = await this.prisma.whatsAppMessage.findFirst({
      where: { conversationId: conv.id, direction: WhatsAppMessageDirection.INBOUND },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    const WINDOW_MS = 24 * 60 * 60 * 1000;
    const windowActive = Boolean(latestInbound && Date.now() - latestInbound.createdAt.getTime() <= WINDOW_MS);
    const templateName = dto.templateName?.trim();
    const text = dto.text?.trim();

    if (!templateName && !text) {
      throw new BadRequestException('Message text or an approved templateName is required');
    }

    if (templateName) {
      const approved = this.getApprovedTemplateNames();
      if (!approved.includes(templateName)) {
        throw new BadRequestException(`Template "${templateName}" is not in the approved WhatsApp template allowlist`);
      }
    } else if (!windowActive) {
      throw new BadRequestException(
        'MESSAGING_WINDOW_EXPIRED: More than 24 hours have elapsed since the last customer message; an approved WhatsApp template is required.',
      );
    }

    type ManualSendIdemRecord = {
      state: 'PROCESSING' | 'SENT' | 'FAILED' | 'AMBIGUOUS';
      messageId: string | null;
      externalMessageId: string | null;
      status: WhatsAppMessageStatus;
      errorCode: string | null;
      errorMessage: string | null;
      mode: 'MANUAL';
      claimedAt: string;
    };

    const idemKey = `wa:manual-send:idem:${conversationId}:${dto.clientMessageId.trim()}`;
    let claimed = false;
    let existingRecord: ManualSendIdemRecord | undefined;

    await this.cache.atomicUpdate<ManualSendIdemRecord>(idemKey, 600, (current) => {
      if (current) {
        existingRecord = current;
        return { next: current };
      }
      claimed = true;
      return {
        next: {
          state: 'PROCESSING',
          messageId: null,
          externalMessageId: null,
          status: WhatsAppMessageStatus.QUEUED,
          errorCode: null,
          errorMessage: null,
          mode: 'MANUAL',
          claimedAt: new Date().toISOString(),
        },
        ttlSeconds: 600,
      };
    });

    if (!claimed && existingRecord) {
      if (existingRecord.state === 'PROCESSING') {
        return {
          messageId: existingRecord.messageId,
          externalMessageId: null,
          status: WhatsAppMessageStatus.QUEUED,
          errorCode: 'IN_PROGRESS',
          errorMessage: 'Message send is already in progress for this clientMessageId',
          mode: 'MANUAL' as const,
          processing: true,
        };
      }
      return {
        messageId: existingRecord.messageId,
        externalMessageId: existingRecord.externalMessageId,
        status: existingRecord.status,
        errorCode: existingRecord.errorCode,
        errorMessage: existingRecord.errorMessage,
        mode: 'MANUAL' as const,
      };
    }

    try {
      let sendRes: { externalMessageId: string | null; status: 'SENT' | 'FAILED'; errorCode?: string; errorMessage?: string };
      let recordedText: string | undefined = text;
      const msgType: WhatsAppMessageType = WhatsAppMessageType.TEXT;

      if (templateName) {
        recordedText = `[Template: ${templateName}]`;
        sendRes = await this.waClient.sendTemplate(
          conv.waCustomer.waId,
          templateName,
          dto.templateLanguage?.trim() || 'ar',
        );
      } else {
        sendRes = await this.waClient.sendText(conv.waCustomer.waId, text!);
      }

      const is131037 = sendRes.errorCode === '131037';
      const isAmbiguous = sendRes.errorCode === 'AMBIGUOUS_TIMEOUT';
      const normalizedErrorMessage = is131037
        ? 'meta_131037_display_name_unapproved'
        : (sendRes.errorMessage ?? null);
      if (is131037) {
        await this.tripDisplayNameCircuitBreaker();
      } else if (sendRes.status === 'SENT') {
        await this.clearDisplayNameCircuitBreaker();
      }
      const msgStatus = sendRes.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED;
      const saved = await this.waCustomers.recordOutboundMessage({
        conversationId: conv.id,
        externalMessageId: sendRes.externalMessageId,
        type: msgType,
        status: msgStatus,
        textBody: recordedText,
        errorCode: sendRes.errorCode,
        errorMessage: normalizedErrorMessage ?? undefined,
        payload: {
          mode: 'MANUAL',
          clientMessageId: dto.clientMessageId.trim(),
          sentByUserId: actor.id,
          ...(templateName ? { templateName } : {}),
          ...(isAmbiguous ? { ambiguousDelivery: true } : {}),
        },
      });

      const finalState: ManualSendIdemRecord['state'] = isAmbiguous
        ? 'AMBIGUOUS'
        : msgStatus === WhatsAppMessageStatus.SENT
          ? 'SENT'
          : 'FAILED';
      const finalTtl = isAmbiguous ? 86_400 : 600;

      await this.cache.atomicUpdate<ManualSendIdemRecord>(idemKey, finalTtl, () => ({
        next: {
          state: finalState,
          messageId: saved.id,
          externalMessageId: sendRes.externalMessageId,
          status: msgStatus,
          errorCode: sendRes.errorCode ?? null,
          errorMessage: normalizedErrorMessage,
          mode: 'MANUAL',
          claimedAt: new Date().toISOString(),
        },
        ttlSeconds: finalTtl,
      }));

      return {
        messageId: saved.id,
        externalMessageId: sendRes.externalMessageId,
        status: msgStatus,
        errorCode: sendRes.errorCode ?? null,
        errorMessage: normalizedErrorMessage,
        mode: 'MANUAL' as const,
      };
    } catch (err) {
      // Never release an in-flight claim after calling Meta: mark AMBIGUOUS for 24h to prevent duplicate sends.
      await this.cache.atomicUpdate<ManualSendIdemRecord>(idemKey, 86_400, () => ({
        next: {
          state: 'AMBIGUOUS',
          messageId: null,
          externalMessageId: null,
          status: WhatsAppMessageStatus.FAILED,
          errorCode: 'AMBIGUOUS_ERROR',
          errorMessage: (err as Error).message.slice(0, 300),
          mode: 'MANUAL',
          claimedAt: new Date().toISOString(),
        },
        ttlSeconds: 86_400,
      })).catch(() => undefined);
      throw err;
    }
  }
}

export function formatProductCaption(card: WhatsAppProductCard, lang: Lang): string {
  const name = lang === 'ar' ? card.nameAr || card.nameEn : card.nameEn || card.nameAr;
  const desc = lang === 'ar' ? card.shortDescAr || card.shortDescEn : card.shortDescEn || card.shortDescAr;
  const lines: string[] = [`*${name}*`];

  if (lang === 'ar') {
    const priceLine =
      card.discountPercent > 0
        ? `السعر: *${card.priceYER} ر.ي* (بدلاً من ${card.originalPriceYER} ر.ي - خصم ${card.discountPercent}%)`
        : `السعر: *${card.priceYER} ر.ي*`;
    lines.push(priceLine);
    lines.push(card.inStock ? `المتوفر: ${card.availableQuantity} وحدة` : 'غير متوفر حالياً');
    if (card.variants.length) {
      const opts = card.variants
        .slice(0, 5)
        .map((v) => `${v.titleAr || v.titleEn} (${v.priceYER} ر.ي)`)
        .join('، ');
      lines.push(`الخيارات: ${opts}`);
    }
  } else {
    const priceLine =
      card.discountPercent > 0
        ? `Price: *${card.priceYER} YER* (was ${card.originalPriceYER} YER, -${card.discountPercent}%)`
        : `Price: *${card.priceYER} YER*`;
    lines.push(priceLine);
    lines.push(card.inStock ? `Available: ${card.availableQuantity} in stock` : 'Currently out of stock');
    if (card.variants.length) {
      const opts = card.variants
        .slice(0, 5)
        .map((v) => `${v.titleEn || v.titleAr} (${v.priceYER} YER)`)
        .join(', ');
      lines.push(`Options: ${opts}`);
    }
  }

  if (desc) lines.push(desc.slice(0, 180));
  return lines.join('\n').slice(0, 1024);
}
