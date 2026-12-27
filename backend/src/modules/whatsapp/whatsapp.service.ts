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
  Prisma,
  WhatsAppConversationStatus,
  WhatsAppMessageStatus,
  WhatsAppMessageType,
  WhatsAppWebhookEventStatus,
} from '@prisma/client';
import { CacheService } from '../../common/cache/cache.service';
import type { Lang } from '../../common/decorators';
import { QueueService } from '../../common/queue/queue.service';
import { pageArgs, paginated } from '../../common/utils/pagination';
import type { AppConfig, WhatsAppConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { DeliveryService } from '../delivery/delivery.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { GeminiCommerceService, detectMessageLanguage } from './gemini-commerce.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppCommerceToolsService, type ToolExecutionContext } from './whatsapp-commerce.tools';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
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
  ): Promise<{ skipped?: boolean; blockedUnverified?: boolean; receiveOnly?: boolean; unsupportedType?: string; orderNumber?: string }> {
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
        type: WhatsAppMessageType[ev.messageType] ?? WhatsAppMessageType.TEXT,
        textBody: ev.textBody || undefined,
        mediaId: ev.mediaId,
        payload: {
          ...(ev.raw as unknown as Record<string, unknown>),
          ...(ev.rawMessageType ? { rawMessageType: ev.rawMessageType } : {}),
          ...(ev.timestampIso ? { timestampIso: ev.timestampIso } : {}),
        },
      });

      const receiveOnly = !this.canAutoReply();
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

      if (ev.supported === false) {
        await this.markEventProcessed(eventId);
        return { unsupportedType: ev.rawMessageType ?? 'unknown' };
      }

      await this.waClient.markAsRead(ev.externalMessageId, ev.waId);

      // Per-customer rate limit protection.
      const allowed = await this.checkRateLimit(waCustomer.customerId);
      if (!allowed) {
        const msg =
          lang === 'ar'
            ? 'وصلت إلى الحد الأقصى للرسائل حالياً. يرجى المحاولة مرة أخرى بعد دقيقة.'
            : 'You have reached the message rate limit. Please try again in a minute.';
        await this.sendAndLogText(conversation.id, ev.waId, msg);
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

      // Deterministic interactive quick-action handling (Cancel / Confirm Order button).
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

      if (ev.interactiveId && ev.interactiveId.startsWith('CONFIRM_ORDER:')) {
        const expectedHash = ev.interactiveId.slice('CONFIRM_ORDER:'.length);
        if (draft.confirmationHash && draft.confirmationHash === expectedHash) {
          const directCtx: ToolExecutionContext = {
            conversationId: conversation.id,
            customerId: waCustomer.customerId,
            lang,
            model: this.settings.geminiModel,
            allowOrderConfirmation: true,
            discoveredProducts: new Map(),
            draftCheckout: { ...draft },
          };
          const result = await this.tools.executeTool('confirm_order', { confirmed: true }, directCtx);
          if (result.ok === true && typeof result.orderNumber === 'string') {
            const msg =
              lang === 'ar'
                ? `تم تأكيد طلبك بنجاح!\nرقم الطلب: *${result.orderNumber}*\nالإجمالي: ${result.totalAmount} ${result.currency}\nشكراً لتسوقك من توريد بلس (tawreedpluse.ye).`
                : `Your order has been confirmed!\nOrder Number: *${result.orderNumber}*\nTotal: ${result.totalAmount} ${result.currency}\nThank you for shopping with Tawreed Plus (tawreedpluse.ye).`;
            await this.sendAndLogText(conversation.id, ev.waId, msg);
            if (typeof result.orderId === 'string') {
              await this.deliverInvoiceSafely(result.orderId, ev.waId);
            }
            await this.markEventProcessed(eventId);
            return { orderNumber: result.orderNumber };
          }
        }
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
        messageText: ev.textBody,
        interactiveId: ev.interactiveId,
        inlineImage,
        lang,
      });

      // Send up to N product image cards first.
      for (const card of reply.productCards.slice(0, this.settings.maxProductCards)) {
        await this.sendAndLogProductCard(conversation.id, ev.waId, card, lang);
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
    const res = await this.waClient.sendText(toWaId, text);
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: WhatsAppMessageType.TEXT,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: text,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
    });
  }

  private async sendAndLogProductCard(conversationId: string, toWaId: string, card: WhatsAppProductCard, lang: Lang) {
    const caption = formatProductCaption(card, lang);
    const res = card.imageUrl
      ? await this.waClient.sendImage(toWaId, card.imageUrl, caption)
      : await this.waClient.sendText(toWaId, caption);
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: card.imageUrl ? WhatsAppMessageType.IMAGE : WhatsAppMessageType.TEXT,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: caption,
      mediaUrl: card.imageUrl ?? undefined,
      payload: { productId: card.productId, priceYER: card.priceYER },
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
    });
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
    await this.waCustomers.recordOutboundMessage({
      conversationId,
      externalMessageId: res.externalMessageId,
      type: WhatsAppMessageType.INTERACTIVE,
      status: res.status === 'SENT' ? WhatsAppMessageStatus.SENT : WhatsAppMessageStatus.FAILED,
      textBody: bodyText,
      payload: { sections },
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
    });
  }

  // ---------------------------------------------------------------- Admin inspection
  async listConversations(page = 1, limit = 20) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.whatsAppConversation.findMany({
        include: {
          waCustomer: {
            select: {
              id: true,
              waId: true,
              phone: true,
              profileName: true,
              locale: true,
              customerId: true,
            },
          },
          _count: { select: { messages: true, aiToolLogs: true } },
        },
        orderBy: { lastMessageAt: 'desc' },
        ...pageArgs(page, limit),
      }),
      this.prisma.whatsAppConversation.count(),
    ]);
    return paginated(rows, total, page, limit);
  }

  async getConversationDetail(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('Invalid conversation ID');
    const conv = await this.prisma.whatsAppConversation.findUnique({
      where: { id },
      include: {
        waCustomer: { include: { customer: { select: { id: true, fullName: true, phone: true, email: true, status: true } } } },
        messages: { orderBy: { createdAt: 'asc' }, take: 100 },
        aiToolLogs: { orderBy: { createdAt: 'asc' }, take: 100 },
      },
    });
    if (!conv) throw new NotFoundException('Conversation not found');
    return conv;
  }

  async listWebhookEvents(page = 1, limit = 20) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.whatsAppWebhookEvent.findMany({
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
