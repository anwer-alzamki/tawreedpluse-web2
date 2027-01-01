import { createHmac, timingSafeEqual } from 'crypto';
import type { DeliveryMethod, PaymentMethod } from '@prisma/client';

export interface MetaWebhookContact {
  wa_id?: string;
  profile?: { name?: string };
}

export interface MetaWebhookLocation {
  latitude?: number;
  longitude?: number;
  name?: string;
  address?: string;
}

export interface MetaWebhookMessage {
  id: string;
  from: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  image?: { id?: string; mime_type?: string; sha256?: string; caption?: string };
  location?: MetaWebhookLocation;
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

export interface WhatsAppLocationData {
  latitude: number;
  longitude: number;
  name?: string;
  address?: string;
}

export interface NormalizedInboundEvent {
  kind: 'message';
  dedupKey: string;
  externalMessageId: string;
  waId: string;
  profileName?: string;
  phoneNumberId?: string;
  messageType: 'TEXT' | 'IMAGE' | 'INTERACTIVE' | 'LOCATION' | 'SYSTEM';
  rawMessageType: string;
  supported: boolean;
  textBody: string;
  mediaId?: string;
  mediaMimeType?: string;
  location?: WhatsAppLocationData;
  interactiveId?: string;
  interactiveTitle?: string;
  timestamp?: string;
  timestampIso?: string;
  raw: MetaWebhookMessage;
}

export interface NormalizedStatusEvent {
  kind: 'status';
  dedupKey: string;
  externalMessageId: string;
  waId?: string;
  status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  timestamp?: string;
  timestampIso?: string;
  errorCode?: string;
  errorMessage?: string;
  raw: MetaWebhookStatus;
}

export type NormalizedWebhookEvent = NormalizedInboundEvent | NormalizedStatusEvent;

export type WhatsAppOrderState =
  | 'IDLE'
  | 'CART_BUILDING'
  | 'CART_CONFIRMATION'
  | 'AWAITING_ADDRESS'
  | 'AWAITING_PAYMENT_METHOD'
  | 'AWAITING_CONFIRMATION'
  | 'SUBMITTED_FOR_APPROVAL'
  | 'CONFIRMED'
  | 'CANCELLED';

export type WhatsAppPaymentMethodCode = 'COD' | 'KURAIMI' | 'BANK_TRANSFER';

export interface WhatsAppCartSnapshotItem {
  productId: string;
  sku: string;
  quantity: number;
  unitPrice: string;
}

export interface WhatsAppDraftCheckout {
  orderState?: WhatsAppOrderState;
  cartSnapshot?: WhatsAppCartSnapshotItem[];
  deliveryMethod?: DeliveryMethod;
  addressId?: string;
  pickupPointId?: string;
  deliveryAddressText?: string;
  deliveryLocation?: WhatsAppLocationData;
  deliveryDetails?: Record<string, unknown>;
  paymentMethodId?: string;
  paymentMethodCode?: WhatsAppPaymentMethodCode;
  legacyPaymentMethod?: PaymentMethod;
  couponCode?: string;
  notes?: string;
  draftOrderId?: string;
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
  if (!appSecret || !rawBody || !rawBody.length || !signatureHeader) return false;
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

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function safeTrimmedString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

export function parseMetaTimestamp(raw: unknown): { timestamp?: string; timestampIso?: string } {
  const str = typeof raw === 'number' && Number.isFinite(raw) ? String(Math.trunc(raw)) : typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{9,13}$/.test(str)) return {};
  const numeric = Number(str);
  const ms = str.length <= 10 ? numeric * 1000 : numeric;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 2015 || date.getUTCFullYear() > 2100) {
    return {};
  }
  return { timestamp: str, timestampIso: date.toISOString() };
}

export function isValidMetaPayloadShape(payload: unknown): payload is MetaWebhookPayload {
  if (!isPlainObject(payload)) return false;
  if (payload.object !== 'whatsapp_business_account') return false;
  if (payload.entry !== undefined && !Array.isArray(payload.entry)) return false;
  return true;
}

export function parseWebhookEvents(payload: MetaWebhookPayload | undefined): NormalizedWebhookEvent[] {
  if (!isValidMetaPayloadShape(payload) || !Array.isArray(payload.entry)) {
    return [];
  }
  const events: NormalizedWebhookEvent[] = [];
  for (const entry of payload.entry) {
    if (!isPlainObject(entry) || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      if (!isPlainObject(change)) continue;
      if (change.field !== undefined && change.field !== 'messages') continue;
      const val = change.value;
      if (!isPlainObject(val)) continue;
      if (val.messaging_product !== undefined && val.messaging_product !== 'whatsapp') continue;

      const metadata = isPlainObject(val.metadata) ? val.metadata : undefined;
      const phoneNumberId = safeTrimmedString(metadata?.phone_number_id, 64);
      const contacts = new Map<string, string>();
      if (Array.isArray(val.contacts)) {
        for (const c of val.contacts) {
          if (!isPlainObject(c)) continue;
          const id = typeof c.wa_id === 'string' ? normalizeWaId(c.wa_id) : '';
          const profile = isPlainObject(c.profile) ? c.profile : undefined;
          const name = safeTrimmedString(profile?.name, 160);
          if (/^\d{7,15}$/.test(id) && name) contacts.set(id, name);
        }
      }

      if (Array.isArray(val.messages)) {
        for (const msg of val.messages) {
          if (!isPlainObject(msg)) continue;
          const messageId = safeTrimmedString(msg.id, 256);
          const waId = typeof msg.from === 'string' ? normalizeWaId(msg.from) : '';
          if (!messageId || !/^\d{7,15}$/.test(waId)) continue;

          const rawMessageType = safeTrimmedString(msg.type, 40)?.toLowerCase() ?? 'text';
          let normalizedType: NormalizedInboundEvent['messageType'] = 'SYSTEM';
          let supported = false;
          let textBody = '';
          let mediaId: string | undefined;
          let mediaMimeType: string | undefined;
          let location: WhatsAppLocationData | undefined;
          let interactiveId: string | undefined;
          let interactiveTitle: string | undefined;

          if (rawMessageType === 'text') {
            normalizedType = 'TEXT';
            supported = true;
            const textObj = isPlainObject(msg.text) ? msg.text : undefined;
            textBody = safeTrimmedString(textObj?.body, 4096) ?? '';
          } else if (rawMessageType === 'image') {
            normalizedType = 'IMAGE';
            supported = true;
            const imageObj = isPlainObject(msg.image) ? msg.image : undefined;
            mediaId = safeTrimmedString(imageObj?.id, 256);
            mediaMimeType = safeTrimmedString(imageObj?.mime_type, 128);
            textBody = safeTrimmedString(imageObj?.caption, 1024) ?? '';
          } else if (rawMessageType === 'location') {
            const locObj = isPlainObject(msg.location) ? msg.location : undefined;
            const lat = typeof locObj?.latitude === 'number' && Number.isFinite(locObj.latitude) ? locObj.latitude : undefined;
            const lng = typeof locObj?.longitude === 'number' && Number.isFinite(locObj.longitude) ? locObj.longitude : undefined;
            if (lat !== undefined && lng !== undefined && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
              normalizedType = 'LOCATION';
              supported = true;
              const locName = safeTrimmedString(locObj?.name, 256);
              const locAddr = safeTrimmedString(locObj?.address, 512);
              location = {
                latitude: lat,
                longitude: lng,
                ...(locName ? { name: locName } : {}),
                ...(locAddr ? { address: locAddr } : {}),
              };
              textBody = locAddr || locName || `${lat},${lng}`;
            }
          } else if (rawMessageType === 'interactive') {
            normalizedType = 'INTERACTIVE';
            supported = true;
            const interactiveObj = isPlainObject(msg.interactive) ? msg.interactive : undefined;
            const btn = isPlainObject(interactiveObj?.button_reply) ? interactiveObj.button_reply : undefined;
            const list = isPlainObject(interactiveObj?.list_reply) ? interactiveObj.list_reply : undefined;
            interactiveId = safeTrimmedString(btn?.id ?? list?.id, 256);
            interactiveTitle = safeTrimmedString(btn?.title ?? list?.title, 256);
            textBody = interactiveTitle ?? interactiveId ?? '';
          } else if (rawMessageType === 'button') {
            normalizedType = 'INTERACTIVE';
            supported = true;
            const buttonObj = isPlainObject(msg.button) ? msg.button : undefined;
            interactiveId = safeTrimmedString(buttonObj?.payload, 256);
            interactiveTitle = safeTrimmedString(buttonObj?.text, 256);
            textBody = interactiveTitle ?? interactiveId ?? '';
          }

          const { timestamp, timestampIso } = parseMetaTimestamp(msg.timestamp);

          events.push({
            kind: 'message',
            dedupKey: `msg:${messageId}`,
            externalMessageId: messageId,
            waId,
            profileName: contacts.get(waId),
            phoneNumberId,
            messageType: normalizedType,
            rawMessageType,
            supported,
            textBody,
            mediaId,
            mediaMimeType,
            location,
            interactiveId,
            interactiveTitle,
            timestamp,
            timestampIso,
            raw: msg as unknown as MetaWebhookMessage,
          });
        }
      }

      if (Array.isArray(val.statuses)) {
        for (const st of val.statuses) {
          if (!isPlainObject(st)) continue;
          const statusMsgId = safeTrimmedString(st.id, 256);
          const rawStatus = safeTrimmedString(st.status, 32);
          const mapped = rawStatus ? mapStatus(rawStatus) : null;
          if (!statusMsgId || !mapped) continue;

          const { timestamp, timestampIso } = parseMetaTimestamp(st.timestamp);
          const firstErr = Array.isArray(st.errors) && isPlainObject(st.errors[0]) ? st.errors[0] : undefined;
          const errData = isPlainObject(firstErr?.error_data) ? firstErr.error_data : undefined;
          const recipientWaId = typeof st.recipient_id === 'string' ? normalizeWaId(st.recipient_id) : '';

          events.push({
            kind: 'status',
            dedupKey: `status:${statusMsgId}:${mapped}:${timestamp ?? '0'}`,
            externalMessageId: statusMsgId,
            waId: /^\d{7,15}$/.test(recipientWaId) ? recipientWaId : undefined,
            status: mapped,
            timestamp,
            timestampIso,
            errorCode: firstErr?.code !== undefined ? String(firstErr.code) : undefined,
            errorMessage: safeTrimmedString(errData?.details ?? firstErr?.message ?? firstErr?.title, 500),
            raw: st as unknown as MetaWebhookStatus,
          });
        }
      }
    }
  }
  return events;
}
