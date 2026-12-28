import { createHmac, timingSafeEqual } from 'crypto';
import {
  normalizeWaId,
  parseMetaTimestamp,
  type MetaWebhookMessage,
  type MetaWebhookPayload,
  type MetaWebhookStatus,
  type NormalizedInboundEvent,
  type NormalizedStatusEvent,
  type NormalizedWebhookEvent,
} from './whatsapp.types';

export type SendZenWebhookPayload = MetaWebhookPayload;

export interface SendZenUnsupportedEvent {
  field: string;
  entryId?: string;
}

export interface SendZenParsedWebhook {
  events: NormalizedWebhookEvent[];
  unsupportedEvents: SendZenUnsupportedEvent[];
}

/**
 * Verifies SendZen webhook HMAC-SHA256 signature (`X-Hub-Signature-256: sha256=<hex>`)
 * against the exact raw request body bytes using timing-safe comparison.
 */
export function verifySendZenSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  webhookSecret: string,
): boolean {
  if (!webhookSecret || !rawBody || !rawBody.length || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith('sha256=')) return false;
  const providedHex = trimmed.slice('sha256='.length).trim();
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) return false;

  const expectedHex = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(providedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function safeTrimmedString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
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

export function isValidSendZenPayloadShape(payload: unknown): payload is SendZenWebhookPayload {
  if (!isPlainObject(payload)) return false;
  if (payload.object !== 'whatsapp_business_account') return false;
  if (payload.entry !== undefined && !Array.isArray(payload.entry)) return false;
  return true;
}

/**
 * Normalizes documented SendZen WhatsApp webhook payloads into internal WhatsApp events.
 * Uses `sendzen:`-prefixed dedup keys so webhook deduplication never collides with Meta events.
 */
export function parseSendZenWebhookEvents(payload: SendZenWebhookPayload | undefined): SendZenParsedWebhook {
  if (!isValidSendZenPayloadShape(payload) || !Array.isArray(payload.entry)) {
    return { events: [], unsupportedEvents: [] };
  }

  const events: NormalizedWebhookEvent[] = [];
  const unsupportedEvents: SendZenUnsupportedEvent[] = [];

  for (const entry of payload.entry) {
    if (!isPlainObject(entry) || !Array.isArray(entry.changes)) continue;
    const entryId = safeTrimmedString(entry.id, 64);

    for (const change of entry.changes) {
      if (!isPlainObject(change)) continue;
      const field = safeTrimmedString(change.field, 64);
      if (field !== undefined && field !== 'messages') {
        unsupportedEvents.push({ field, entryId });
        continue;
      }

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
            mediaId = safeTrimmedString(imageObj?.id ?? imageObj?.url, 512);
            mediaMimeType = safeTrimmedString(imageObj?.mime_type, 128);
            textBody = safeTrimmedString(imageObj?.caption, 1024) ?? '';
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
            dedupKey: `sendzen:msg:${messageId}`,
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
            dedupKey: `sendzen:status:${statusMsgId}:${mapped}:${timestamp ?? '0'}`,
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

  return { events, unsupportedEvents };
}
