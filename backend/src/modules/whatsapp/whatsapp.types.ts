import { createHmac, timingSafeEqual } from 'crypto';
import type { DeliveryMethod, PaymentMethod } from '@prisma/client';

export interface MetaWebhookContact {
  wa_id?: string;
  profile?: { name?: string };
}

export interface MetaWebhookMessage {
  id: string;
  from: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  image?: { id?: string; mime_type?: string; sha256?: string; caption?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  button?: { payload?: string; text?: string };
}

export interface MetaWebhookStatus {
  id: string;
  status: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>;
}

export interface MetaWebhookValue {
  messaging_product?: string;
  metadata?: { display_phone_number?: string; phone_number_id?: string };
  contacts?: MetaWebhookContact[];
  messages?: MetaWebhookMessage[];
  statuses?: MetaWebhookStatus[];
}

export interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: MetaWebhookValue;
    }>;
  }>;
}

export interface NormalizedInboundEvent {
  kind: 'message';
  dedupKey: string;
  externalMessageId: string;
  waId: string;
  profileName?: string;
  phoneNumberId?: string;
  messageType: 'TEXT' | 'IMAGE' | 'INTERACTIVE' | 'SYSTEM';
  textBody: string;
  mediaId?: string;
  mediaMimeType?: string;
  interactiveId?: string;
  interactiveTitle?: string;
  timestamp?: string;
  raw: MetaWebhookMessage;
}

export interface NormalizedStatusEvent {
  kind: 'status';
  dedupKey: string;
  externalMessageId: string;
  waId?: string;
  status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  timestamp?: string;
  errorCode?: string;
  errorMessage?: string;
  raw: MetaWebhookStatus;
}

export type NormalizedWebhookEvent = NormalizedInboundEvent | NormalizedStatusEvent;

export interface WhatsAppDraftCheckout {
  deliveryMethod?: DeliveryMethod;
  addressId?: string;
  pickupPointId?: string;
  deliveryDetails?: Record<string, unknown>;
  paymentMethodId?: string;
  legacyPaymentMethod?: PaymentMethod;
  couponCode?: string;
  notes?: string;
  confirmationHash?: string;
  confirmationIdempotencyKey?: string;
  quotedTotalYER?: string;
  quotedCurrency?: string;
}

export interface WhatsAppProductCard {
  productId: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  shortDescEn: string | null;
  shortDescAr: string | null;
  priceYER: string;
  originalPriceYER: string;
  discountPercent: number;
  currency: 'YER';
  inStock: boolean;
  availableQuantity: number;
  imageUrl: string | null;
  variants: Array<{
    variantId: string;
    titleEn: string;
    titleAr: string;
    type: string;
    value: string;
    priceYER: string;
    inStock: boolean;
    availableQuantity: number;
  }>;
}

export function verifyMetaSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined, appSecret: string): boolean {
  if (!appSecret || !rawBody || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith('sha256=')) return false;
  const providedHex = trimmed.slice('sha256='.length);
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) return false;
  const expectedHex = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(providedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
}

export function normalizeWaId(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function waPhoneCandidates(waId: string): string[] {
  const digits = normalizeWaId(waId);
  if (!digits) return [];
  const candidates = new Set<string>([digits, `+${digits}`]);
  // Common Yemen (+967) and KSA (+966) local formats for linking existing Customer records.
  for (const prefix of ['967', '966']) {
    if (digits.startsWith(prefix) && digits.length > prefix.length) {
      const local = digits.slice(prefix.length);
      candidates.add(local);
      if (!local.startsWith('0')) candidates.add(`0${local}`);
    }
  }
  return [...candidates];
}

function mapStatus(status: string): NormalizedStatusEvent['status'] | null {
  switch (status.toLowerCase()) {
    case 'sent':
      return 'SENT';
    case 'delivered':
      return 'DELIVERED';
    case 'read':
      return 'READ';
    case 'failed':
      return 'FAILED';
    default:
      return null;
  }
}

export function parseWebhookEvents(payload: MetaWebhookPayload | undefined): NormalizedWebhookEvent[] {
  if (!payload || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    return [];
  }
  const events: NormalizedWebhookEvent[] = [];
  for (const entry of payload.entry) {
    if (!Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const val = change.value;
      if (!val) continue;
      const phoneNumberId = val.metadata?.phone_number_id;
      const contacts = new Map<string, string>();
      for (const c of val.contacts ?? []) {
        const id = c.wa_id ? normalizeWaId(c.wa_id) : '';
        if (id && c.profile?.name) contacts.set(id, c.profile.name.trim());
      }

      for (const msg of val.messages ?? []) {
        const waId = normalizeWaId(msg.from ?? '');
        if (!msg.id || !waId) continue;
        const msgType = (msg.type ?? 'text').toLowerCase();
        let normalizedType: NormalizedInboundEvent['messageType'] = 'SYSTEM';
        let textBody = '';
        let mediaId: string | undefined;
        let mediaMimeType: string | undefined;
        let interactiveId: string | undefined;
        let interactiveTitle: string | undefined;

        if (msgType === 'text') {
          normalizedType = 'TEXT';
          textBody = msg.text?.body?.trim() ?? '';
        } else if (msgType === 'image') {
          normalizedType = 'IMAGE';
          mediaId = msg.image?.id;
          mediaMimeType = msg.image?.mime_type;
          textBody = msg.image?.caption?.trim() ?? '';
        } else if (msgType === 'interactive') {
          normalizedType = 'INTERACTIVE';
          const btn = msg.interactive?.button_reply;
          const list = msg.interactive?.list_reply;
          interactiveId = btn?.id ?? list?.id;
          interactiveTitle = btn?.title ?? list?.title;
          textBody = interactiveTitle ?? interactiveId ?? '';
        } else if (msgType === 'button') {
          normalizedType = 'INTERACTIVE';
          interactiveId = msg.button?.payload;
          interactiveTitle = msg.button?.text;
          textBody = interactiveTitle ?? interactiveId ?? '';
        }

        events.push({
          kind: 'message',
          dedupKey: `msg:${msg.id}`,
          externalMessageId: msg.id,
          waId,
          profileName: contacts.get(waId),
          phoneNumberId,
          messageType: normalizedType,
          textBody,
          mediaId,
          mediaMimeType,
          interactiveId,
          interactiveTitle,
          timestamp: msg.timestamp,
          raw: msg,
        });
      }

      for (const st of val.statuses ?? []) {
        const mapped = st.status ? mapStatus(st.status) : null;
        if (!st.id || !mapped) continue;
        const firstErr = st.errors?.[0];
        events.push({
          kind: 'status',
          dedupKey: `status:${st.id}:${mapped}:${st.timestamp ?? '0'}`,
          externalMessageId: st.id,
          waId: st.recipient_id ? normalizeWaId(st.recipient_id) : undefined,
          status: mapped,
          timestamp: st.timestamp,
          errorCode: firstErr?.code !== undefined ? String(firstErr.code) : undefined,
          errorMessage: firstErr?.error_data?.details ?? firstErr?.message ?? firstErr?.title,
          raw: st,
        });
      }
    }
  }
  return events;
}
