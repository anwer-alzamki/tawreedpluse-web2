import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  Prisma,
  WhatsAppConversationStatus,
  WhatsAppMessageDirection,
  WhatsAppMessageStatus,
  WhatsAppMessageType,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { normalizeWaId, waPhoneCandidates, type WhatsAppDraftCheckout } from './whatsapp.types';

const CONVERSATION_REUSE_WINDOW_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class WhatsAppCustomerService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves a WhatsApp user (`waId`) to the single PostgreSQL `Customer` record.
   * Reuses an existing customer matched by normalized phone variants or provisions
   * a new `Customer` + `WhatsAppCustomer` link atomically.
   */
  async resolveOrCreate(rawWaId: string, profileName?: string) {
    const waId = normalizeWaId(rawWaId);
    if (!waId) throw new ForbiddenException('Invalid WhatsApp sender');

    const existing = await this.prisma.whatsAppCustomer.findUnique({
      where: { waId },
      include: { customer: true },
    });
    if (existing) {
      if (existing.customer.deletedAt || existing.customer.status !== 'ACTIVE') {
        throw new ForbiddenException('Customer account is suspended or deleted');
      }
      await this.prisma.whatsAppCustomer.update({
        where: { id: existing.id },
        data: {
          lastSeenAt: new Date(),
          ...(profileName && !existing.profileName ? { profileName } : {}),
        },
      });
      return existing;
    }

    const candidates = waPhoneCandidates(waId);
    const e164Phone = `+${waId}`;

    try {
      return await this.prisma.$transaction(async (tx) => {
        let customer = await tx.customer.findFirst({
          where: { phone: { in: candidates }, deletedAt: null },
        });
        if (customer && customer.status !== 'ACTIVE') {
          throw new ForbiddenException('Customer account is suspended');
        }
        if (!customer) {
          const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
          customer = await tx.customer.create({
            data: {
              fullName: profileName?.trim() || `WhatsApp ${waId.slice(-4)}`,
              phone: e164Phone,
              passwordHash,
              status: 'ACTIVE',
            },
          });
        }
        return tx.whatsAppCustomer.create({
          data: {
            waId,
            phone: e164Phone,
            profileName: profileName?.trim() || customer.fullName,
            customerId: customer.id,
            lastSeenAt: new Date(),
          },
          include: { customer: true },
        });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await this.prisma.whatsAppCustomer.findUnique({
          where: { waId },
          include: { customer: true },
        });
        if (raced) return raced;
      }
      throw err;
    }
  }

  async getOrCreateConversation(waCustomerId: string) {
    const active = await this.prisma.whatsAppConversation.findFirst({
      where: {
        waCustomerId,
        status: { in: [WhatsAppConversationStatus.ACTIVE, WhatsAppConversationStatus.AWAITING_CONFIRMATION] },
      },
      orderBy: { lastMessageAt: 'desc' },
    });
    if (active && Date.now() - active.lastMessageAt.getTime() < CONVERSATION_REUSE_WINDOW_MS) {
      return active;
    }
    return this.prisma.whatsAppConversation.create({
      data: {
        waCustomerId,
        status: WhatsAppConversationStatus.ACTIVE,
        stage: 'BROWSING',
      },
    });
  }

  async updateConversationDraft(
    conversationId: string,
    draftCheckout: WhatsAppDraftCheckout | null,
    opts?: { status?: WhatsAppConversationStatus; stage?: string; lastOrderId?: string },
  ) {
    return this.prisma.whatsAppConversation.update({
      where: { id: conversationId },
      data: {
        draftCheckout: draftCheckout === null ? Prisma.JsonNull : (draftCheckout as unknown as Prisma.InputJsonValue),
        ...(opts?.status ? { status: opts.status } : {}),
        ...(opts?.stage ? { stage: opts.stage } : {}),
        ...(opts?.lastOrderId ? { lastOrderId: opts.lastOrderId } : {}),
        lastMessageAt: new Date(),
      },
    });
  }

  async updateLocale(waCustomerId: string, locale: 'ar' | 'en') {
    await this.prisma.whatsAppCustomer.update({
      where: { id: waCustomerId },
      data: { locale },
    });
  }

  async recordInboundMessage(input: {
    conversationId: string;
    externalMessageId: string;
    type: WhatsAppMessageType;
    textBody?: string;
    mediaId?: string;
    payload?: unknown;
  }) {
    try {
      return await this.prisma.whatsAppMessage.create({
        data: {
          conversationId: input.conversationId,
          externalMessageId: input.externalMessageId,
          direction: WhatsAppMessageDirection.INBOUND,
          type: input.type,
          status: WhatsAppMessageStatus.RECEIVED,
          textBody: input.textBody,
          mediaId: input.mediaId,
          payload: (input.payload as Prisma.InputJsonValue) ?? undefined,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return this.prisma.whatsAppMessage.findUnique({ where: { externalMessageId: input.externalMessageId } });
      }
      throw err;
    }
  }

  async recordOutboundMessage(input: {
    conversationId: string;
    externalMessageId?: string | null;
    type: WhatsAppMessageType;
    status: WhatsAppMessageStatus;
    textBody?: string;
    mediaUrl?: string;
    payload?: unknown;
    errorCode?: string;
    errorMessage?: string;
  }) {
    return this.prisma.whatsAppMessage.create({
      data: {
        conversationId: input.conversationId,
        externalMessageId: input.externalMessageId ?? undefined,
        direction: WhatsAppMessageDirection.OUTBOUND,
        type: input.type,
        status: input.status,
        textBody: input.textBody,
        mediaUrl: input.mediaUrl,
        payload: (input.payload as Prisma.InputJsonValue) ?? undefined,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        sentAt: input.status === WhatsAppMessageStatus.SENT ? new Date() : undefined,
      },
    });
  }

  async applyStatusUpdate(input: {
    externalMessageId: string;
    status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
    timestamp?: string;
    errorCode?: string;
    errorMessage?: string;
  }) {
    const existing = await this.prisma.whatsAppMessage.findUnique({
      where: { externalMessageId: input.externalMessageId },
    });
    if (!existing) return null;

    const eventTime = input.timestamp && /^\d+$/.test(input.timestamp) ? new Date(Number(input.timestamp) * 1000) : new Date();
    const rank: Record<WhatsAppMessageStatus, number> = {
      RECEIVED: 0,
      QUEUED: 1,
      SENT: 2,
      DELIVERED: 3,
      READ: 4,
      FAILED: 5,
    };
    const nextStatus = WhatsAppMessageStatus[input.status];
    // Never downgrade READ back to DELIVERED/SENT on out-of-order Meta webhook retries.
    const preserveStatus = existing.status === WhatsAppMessageStatus.READ && nextStatus !== WhatsAppMessageStatus.FAILED;
    const statusToWrite = preserveStatus || rank[existing.status] > rank[nextStatus] ? existing.status : nextStatus;

    return this.prisma.whatsAppMessage.update({
      where: { id: existing.id },
      data: {
        status: statusToWrite,
        ...(nextStatus === WhatsAppMessageStatus.SENT && !existing.sentAt ? { sentAt: eventTime } : {}),
        ...(nextStatus === WhatsAppMessageStatus.DELIVERED && !existing.deliveredAt ? { deliveredAt: eventTime } : {}),
        ...(nextStatus === WhatsAppMessageStatus.READ && !existing.readAt ? { readAt: eventTime } : {}),
        ...(nextStatus === WhatsAppMessageStatus.FAILED
          ? { errorCode: input.errorCode ?? existing.errorCode, errorMessage: input.errorMessage ?? existing.errorMessage }
          : {}),
      },
    });
  }
}
