import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  WhatsAppMessageType,
  WhatsAppWebhookEventStatus,
} from '@prisma/client';
import type { Lang } from '../../common/decorators';
import { QueueService } from '../../common/queue/queue.service';
import type { AppConfig, SendZenConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { detectMessageLanguage } from './gemini-commerce.service';
import { SendZenClient } from './sendzen.client';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import { normalizeWaId, type NormalizedInboundEvent, type NormalizedStatusEvent } from './whatsapp.types';
import {
  isValidSendZenPayloadShape,
  parseSendZenWebhookEvents,
  verifySendZenSignature,
  type SendZenWebhookPayload,
} from './sendzen.types';

export const SENDZEN_INBOUND_JOB = 'sendzen.inbound';

/**
 * Isolated SendZen WhatsApp webhook ingestion and event normalization service.
 * Phase 3 scope: authenticates webhooks via HMAC-SHA256 (`X-Hub-Signature-256`),
 * enforces the fail-closed sandbox sender allowlist (`SENDZEN_TEST_RECIPIENTS`),
 * deduplicates events in `WhatsAppWebhookEvent`, and reuses `WhatsAppCustomerService`
 * in strict receive-only mode (no outbound messaging or Gemini invocations).
 */
@Injectable()
export class SendZenService implements OnModuleInit {
  private readonly logger = new Logger(SendZenService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly queue: QueueService,
    private readonly sendzenClient: SendZenClient,
    private readonly waCustomers: WhatsAppCustomerService,
  ) {}

  onModuleInit() {
    if (this.shouldUseQueue()) {
      this.queue.register<{ eventId: string }>(SENDZEN_INBOUND_JOB, async (data) => {
        await this.processInboundEvent(data.eventId);
      });
    }
  }

  private get settings(): SendZenConfig {
    return (this.config?.get<AppConfig['sendzen']>('sendzen') ?? {
      enabled: false,
      sandboxMode: true,
      testRecipients: [],
      apiKey: '',
      webhookSecret: '',
      baseUrl: 'https://api.sendzen.io',
      processingMode: 'auto',
      requestTimeoutMs: 12_000,
    }) as SendZenConfig;
  }

  private isSandboxEnabled(s: SendZenConfig = this.settings): boolean {
    return s?.sandboxMode !== false;
  }

  isSandboxSenderAllowed(rawWaId: string | undefined, s: SendZenConfig = this.settings): boolean {
    if (!this.isSandboxEnabled(s)) return true;
    const allowlist = Array.isArray(s?.testRecipients) ? s.testRecipients : [];
    if (!allowlist.length || !rawWaId) return false;
    const normalized = normalizeWaId(rawWaId);
    if (!normalized) return false;
    return allowlist.includes(normalized);
  }

  private shouldUseQueue(): boolean {
    const mode = this.settings?.processingMode ?? 'auto';
    if (mode === 'inline') return false;
    const isServerless = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME);
    if (mode === 'queue') return this.queue.driver === 'bullmq';
    return this.queue.driver === 'bullmq' && !isServerless;
  }

  getStatusSummary() {
    const s = this.settings;
    return {
      provider: 'sendzen',
      enabled: Boolean(s.enabled),
      sandboxMode: this.isSandboxEnabled(s),
      allowedSendersCount: Array.isArray(s.testRecipients) ? s.testRecipients.length : 0,
      receiveOnly: true,
      hasApiKey: this.sendzenClient.hasApiKey,
      hasWebhookSecret: Boolean(s.webhookSecret),
      baseUrl: s.baseUrl,
    };
  }

  async handleWebhook(
    rawBody: Buffer | undefined,
    signatureHeader: string | undefined,
    payload: SendZenWebhookPayload,
  ) {
    const s = this.settings;
    if (!s.enabled) {
      this.logger.warn(JSON.stringify({ event: 'sendzen.webhook.disabled', provider: 'sendzen' }));
      throw new ServiceUnavailableException('SendZen webhook integration is disabled');
    }

    if (!verifySendZenSignature(rawBody, signatureHeader, s.webhookSecret)) {
      this.logger.warn(
        JSON.stringify({
          event: 'sendzen.webhook.signature_rejected',
          provider: 'sendzen',
          reason: s.webhookSecret ? 'invalid_signature' : 'missing_webhook_secret',
          hasSignatureHeader: Boolean(signatureHeader),
          hasRawBody: Boolean(rawBody?.length),
        }),
      );
      throw new UnauthorizedException('Invalid SendZen webhook signature');
    }

    if (!isValidSendZenPayloadShape(payload)) {
      this.logger.warn(
        JSON.stringify({
          event: 'sendzen.webhook.malformed_payload',
          provider: 'sendzen',
          payloadType: Array.isArray(payload) ? 'array' : typeof payload,
        }),
      );
      throw new BadRequestException('Invalid SendZen webhook payload');
    }

    const sandboxMode = this.isSandboxEnabled(s);
    const { events, unsupportedEvents } = parseSendZenWebhookEvents(payload);

    for (const unsupported of unsupportedEvents) {
      this.logger.log(
        JSON.stringify({
          event: 'sendzen.webhook.unsupported_event',
          provider: 'sendzen',
          field: unsupported.field,
        }),
      );
    }

    let accepted = 0;
    let duplicates = 0;
    let blockedUnverified = 0;
    let statusesUpdated = 0;
    let messagesReceived = 0;

    for (const ev of events) {
      if (sandboxMode && !this.isSandboxSenderAllowed(ev.waId, s)) {
        blockedUnverified++;
        const allowlistCount = Array.isArray(s.testRecipients) ? s.testRecipients.length : 0;
        this.logger.warn(
          JSON.stringify({
            event: 'sendzen.sandbox.sender_rejected',
            provider: 'sendzen',
            kind: ev.kind,
            reason: allowlistCount > 0 ? 'unlisted_sender' : 'empty_allowlist',
            externalMessageId: ev.externalMessageId,
          }),
        );
        continue;
      }

      let persisted: { id: string } | null = null;
      try {
        persisted = await this.prisma.whatsAppWebhookEvent.create({
          data: {
            dedupKey: ev.dedupKey,
            eventType: `sendzen:${ev.kind}`,
            externalMessageId: ev.externalMessageId,
            waId: ev.waId,
            payload: { provider: 'sendzen', ...ev } as unknown as Prisma.InputJsonValue,
            status: WhatsAppWebhookEventStatus.PENDING,
          },
          select: { id: true },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          duplicates++;
          this.logger.log(
            JSON.stringify({
              event: 'sendzen.webhook.duplicate_ignored',
              provider: 'sendzen',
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
        await this.queue.add(SENDZEN_INBOUND_JOB, { eventId: persisted.id });
      } else {
        await this.processInboundEvent(persisted.id);
      }
    }

    this.logger.log(
      JSON.stringify({
        event: 'sendzen.webhook.processed',
        provider: 'sendzen',
        sandboxMode,
        accepted,
        duplicates,
        blockedUnverified,
        statusesUpdated,
        messagesReceived,
        unsupportedEvents: unsupportedEvents.length,
        receiveOnly: true,
      }),
    );

    return {
      received: true,
      provider: 'sendzen',
      sandboxMode,
      receiveOnly: true,
      accepted,
      duplicates,
      blockedUnverified,
      statusesUpdated,
      unsupportedEvents: unsupportedEvents.length,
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
          event: 'sendzen.status.processed',
          provider: 'sendzen',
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
  ): Promise<{ skipped?: boolean; blockedUnverified?: boolean; receiveOnly?: boolean }> {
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
      if (this.isSandboxEnabled() && !this.isSandboxSenderAllowed(ev.waId)) {
        const allowlistCount = Array.isArray(this.settings?.testRecipients) ? this.settings.testRecipients.length : 0;
        this.logger.warn(
          JSON.stringify({
            event: 'sendzen.sandbox.sender_rejected',
            provider: 'sendzen',
            kind: 'message',
            reason: allowlistCount > 0 ? 'unlisted_sender' : 'empty_allowlist',
            eventId,
            externalMessageId: ev.externalMessageId,
          }),
        );
        return { blockedUnverified: true, receiveOnly: true };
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
          provider: 'sendzen',
          ...(ev.raw as unknown as Record<string, unknown>),
          ...(ev.rawMessageType ? { rawMessageType: ev.rawMessageType } : {}),
          ...(ev.timestampIso ? { timestampIso: ev.timestampIso } : {}),
        },
      });

      this.logger.log(
        JSON.stringify({
          event: 'sendzen.inbound.received',
          provider: 'sendzen',
          eventId,
          externalMessageId: ev.externalMessageId,
          messageType: ev.messageType,
          rawMessageType: ev.rawMessageType ?? ev.messageType.toLowerCase(),
          supported: ev.supported !== false,
          hasText: Boolean(ev.textBody),
          hasMedia: Boolean(ev.mediaId),
          timestamp: ev.timestamp ?? null,
          receiveOnly: true,
        }),
      );

      await this.prisma.whatsAppWebhookEvent.update({
        where: { id: eventId },
        data: { status: WhatsAppWebhookEventStatus.PROCESSED, processedAt: new Date(), lastError: null },
      });
      return { receiveOnly: true };
    } catch (err) {
      await this.prisma.whatsAppWebhookEvent.update({
        where: { id: eventId },
        data: { status: WhatsAppWebhookEventStatus.FAILED, lastError: (err as Error).message.slice(0, 500) },
      });
      this.logger.error(
        JSON.stringify({
          event: 'sendzen.inbound.failed',
          provider: 'sendzen',
          eventId,
          error: (err as Error).message.slice(0, 200),
        }),
      );
      return { receiveOnly: true };
    }
  }
}
