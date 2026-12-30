import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig, WhatsAppConfig } from '../../config/configuration';
import { normalizeWaId } from './whatsapp.types';

export interface WhatsAppSendResult {
  externalMessageId: string | null;
  status: 'SENT' | 'FAILED';
  errorCode?: string;
  errorMessage?: string;
}

export interface WhatsAppInteractiveButton {
  id: string;
  title: string;
}

export interface WhatsAppInteractiveListSection {
  title: string;
  rows: Array<{ id: string; title: string; description?: string }>;
}

const REQUEST_TIMEOUT_MS = 12_000;
const RETRY_DELAY_MS = 350;

/**
 * Meta WhatsApp Business Cloud API HTTP client.
 * Handles outgoing text, HTTPS product images with captions, interactive buttons/lists,
 * read receipts, and inbound media download without leaking access tokens.
 */
@Injectable()
export class WhatsAppClient {
  private readonly logger = new Logger(WhatsAppClient.name);

  constructor(private readonly config: ConfigService) {}

  get settings(): WhatsAppConfig {
    return (this.config?.get<AppConfig['whatsapp']>('whatsapp') ?? {
      enabled: false,
      autoReplyEnabled: false,
      sandboxMode: false,
      testRecipients: [],
      sandboxPhoneNumberIds: [],
      verifyToken: '',
      appSecret: '',
      accessToken: '',
      phoneNumberId: '',
      apiVersion: '',
      graphBaseUrl: 'https://graph.facebook.com',
      processingMode: 'auto',
      geminiModel: 'gemini-flash-lite-latest',
      geminiTimeoutMs: 18_000,
      geminiMaxTokens: 1400,
      maxToolRounds: 5,
      maxProductCards: 4,
      rateLimitPerMinute: 12,
      rateLimitPerDay: 150,
    }) as WhatsAppConfig;
  }

  get canSend(): boolean {
    const s = this.settings;
    return s.enabled && Boolean(s.accessToken && s.phoneNumberId && s.apiVersion);
  }

  get isSandboxMode(): boolean {
    return Boolean(this.settings?.sandboxMode);
  }

  isSandboxRecipientAllowed(waId: string): boolean {
    const s = this.settings;
    if (!s?.sandboxMode) return true;
    const normalized = normalizeWaId(waId);
    if (!normalized) return false;
    return Array.isArray(s.testRecipients) && s.testRecipients.includes(normalized);
  }

  private tagSandboxText(text: string): string {
    if (!this.isSandboxMode) return text;
    if (text.startsWith('[TEST MODE]')) return text;
    return `[TEST MODE]\n${text}`;
  }

  private tagSandboxInline(text: string): string {
    if (!this.isSandboxMode) return text;
    if (text.startsWith('[TEST MODE]')) return text;
    return `[TEST MODE] ${text}`;
  }

  private sandboxFooter(footerText?: string): string | undefined {
    if (!this.isSandboxMode) return footerText;
    if (footerText?.includes('TEST MODE')) return footerText;
    return footerText ? `TEST MODE · ${footerText}` : 'TEST MODE · tawreedpluse.ye';
  }

  async sendTemplate(
    toWaId: string,
    templateName: string,
    languageCode = 'en_US',
    components?: Array<Record<string, unknown>>,
  ): Promise<WhatsAppSendResult> {
    const name = templateName.trim();
    if (!name) return { externalMessageId: null, status: 'FAILED', errorMessage: 'Empty template name' };
    return this.sendGraphMessage({
      messaging_product: 'whatsapp',
      to: normalizeWaId(toWaId),
      type: 'template',
      template: {
        name,
        language: { code: languageCode },
        ...(components?.length ? { components } : {}),
      },
    });
  }

  async sendText(toWaId: string, body: string): Promise<WhatsAppSendResult> {
    const trimmed = body.trim();
    if (!trimmed) return { externalMessageId: null, status: 'FAILED', errorMessage: 'Empty message body' };
    const text = this.tagSandboxText(trimmed);
    const chunks = chunkText(text, 3900);
    let lastResult: WhatsAppSendResult = { externalMessageId: null, status: 'FAILED' };
    for (const chunk of chunks) {
      lastResult = await this.sendGraphMessage({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: normalizeWaId(toWaId),
        type: 'text',
        text: { preview_url: false, body: chunk },
      });
    }
    return lastResult;
  }

  async sendImage(toWaId: string, imageUrl: string, caption?: string): Promise<WhatsAppSendResult> {
    const taggedCaption = caption ? this.tagSandboxInline(caption) : undefined;
    if (!isPublicHttpsUrl(imageUrl)) {
      this.logger.warn(`Skipping non-HTTPS WhatsApp image URL`);
      return taggedCaption
        ? this.sendText(toWaId, taggedCaption)
        : { externalMessageId: null, status: 'FAILED', errorMessage: 'Invalid image URL' };
    }
    const res = await this.sendGraphMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizeWaId(toWaId),
      type: 'image',
      image: {
        link: imageUrl,
        ...(taggedCaption ? { caption: taggedCaption.slice(0, 1024) } : {}),
      },
    });
    if (res.status === 'FAILED' && res.errorCode !== 'SANDBOX_UNVERIFIED_RECIPIENT' && taggedCaption) {
      // Fall back to plain text if Meta rejects the remote image fetch so the customer still gets the product info.
      return this.sendText(toWaId, taggedCaption);
    }
    return res;
  }

  async sendInteractiveButtons(
    toWaId: string,
    bodyText: string,
    buttons: WhatsAppInteractiveButton[],
    opts?: { headerText?: string; footerText?: string },
  ): Promise<WhatsAppSendResult> {
    const safeButtons = buttons.slice(0, 3).map((b) => ({
      type: 'reply',
      reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) },
    }));
    if (!safeButtons.length) return this.sendText(toWaId, bodyText);
    const footer = this.sandboxFooter(opts?.footerText);
    return this.sendGraphMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizeWaId(toWaId),
      type: 'interactive',
      interactive: {
        type: 'button',
        ...(opts?.headerText ? { header: { type: 'text', text: opts.headerText.slice(0, 60) } } : {}),
        body: { text: this.tagSandboxText(bodyText).slice(0, 1024) },
        ...(footer ? { footer: { text: footer.slice(0, 60) } } : {}),
        action: { buttons: safeButtons },
      },
    });
  }

  async sendInteractiveList(
    toWaId: string,
    bodyText: string,
    buttonLabel: string,
    sections: WhatsAppInteractiveListSection[],
    opts?: { headerText?: string; footerText?: string },
  ): Promise<WhatsAppSendResult> {
    const safeSections = sections
      .filter((s) => s.rows.length > 0)
      .slice(0, 10)
      .map((s) => ({
        title: s.title.slice(0, 24),
        rows: s.rows.slice(0, 10).map((r) => ({
          id: r.id.slice(0, 200),
          title: r.title.slice(0, 24),
          ...(r.description ? { description: r.description.slice(0, 72) } : {}),
        })),
      }));
    if (!safeSections.length) return this.sendText(toWaId, bodyText);
    const footer = this.sandboxFooter(opts?.footerText);
    return this.sendGraphMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizeWaId(toWaId),
      type: 'interactive',
      interactive: {
        type: 'list',
        ...(opts?.headerText ? { header: { type: 'text', text: opts.headerText.slice(0, 60) } } : {}),
        body: { text: this.tagSandboxText(bodyText).slice(0, 1024) },
        ...(footer ? { footer: { text: footer.slice(0, 60) } } : {}),
        action: {
          button: buttonLabel.slice(0, 20),
          sections: safeSections,
        },
      },
    });
  }

  async uploadMedia(buffer: Buffer, filename: string, mimeType: string): Promise<string | null> {
    const s = this.settings;
    if (!this.canSend || !buffer.length) return null;
    try {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
      const res = await fetch(`${s.graphBaseUrl}/${s.apiVersion}/${encodeURIComponent(s.phoneNumberId)}/media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${s.accessToken}` },
        body: form,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const json = (await res.json().catch(() => ({}))) as { id?: string };
      return json.id ?? null;
    } catch {
      return null;
    }
  }

  async sendDocumentById(toWaId: string, mediaId: string, filename: string, caption?: string): Promise<WhatsAppSendResult> {
    const taggedCaption = caption ? this.tagSandboxInline(caption) : undefined;
    return this.sendGraphMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizeWaId(toWaId),
      type: 'document',
      document: {
        id: mediaId,
        filename: filename.slice(0, 120),
        ...(taggedCaption ? { caption: taggedCaption.slice(0, 1024) } : {}),
      },
    });
  }

  async sendDocumentByUrl(toWaId: string, documentUrl: string, filename: string, caption?: string): Promise<WhatsAppSendResult> {
    if (!isPublicHttpsUrl(documentUrl)) {
      return { externalMessageId: null, status: 'FAILED', errorMessage: 'Invalid document HTTPS URL' };
    }
    const taggedCaption = caption ? this.tagSandboxInline(caption) : undefined;
    return this.sendGraphMessage({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizeWaId(toWaId),
      type: 'document',
      document: {
        link: documentUrl,
        filename: filename.slice(0, 120),
        ...(taggedCaption ? { caption: taggedCaption.slice(0, 1024) } : {}),
      },
    });
  }

  async markAsRead(externalMessageId: string, senderWaId?: string): Promise<void> {
    if (!this.canSend || !externalMessageId) return;
    if (senderWaId && !this.isSandboxRecipientAllowed(senderWaId)) return;
    await this.sendGraphMessage({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: externalMessageId,
    }).catch(() => undefined);
  }

  /** Fetches inbound media bytes (for image messages) capped at 4 MB. */
  async downloadMedia(mediaId: string): Promise<{ mimeType: string; base64: string } | null> {
    if (!this.canSend || !mediaId) return null;
    const s = this.settings;
    try {
      const metaRes = await fetch(`${s.graphBaseUrl}/${s.apiVersion}/${encodeURIComponent(mediaId)}`, {
        headers: { Authorization: `Bearer ${s.accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!metaRes.ok) return null;
      const meta = (await metaRes.json()) as { url?: string; mime_type?: string; file_size?: number };
      if (!meta.url || (meta.file_size && meta.file_size > 4 * 1024 * 1024)) return null;

      const binRes = await fetch(meta.url, {
        headers: { Authorization: `Bearer ${s.accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!binRes.ok) return null;
      const buf = Buffer.from(await binRes.arrayBuffer());
      if (!buf.length || buf.length > 4 * 1024 * 1024) return null;
      return {
        mimeType: meta.mime_type || binRes.headers.get('content-type') || 'image/jpeg',
        base64: buf.toString('base64'),
      };
    } catch {
      return null;
    }
  }

  private async sendGraphMessage(payload: Record<string, unknown>): Promise<WhatsAppSendResult> {
    const s = this.settings;
    if (!this.canSend) {
      return { externalMessageId: null, status: 'FAILED', errorMessage: 'WhatsApp Cloud API is disabled or unconfigured' };
    }
    if (s.sandboxMode && typeof payload.to === 'string' && !this.isSandboxRecipientAllowed(payload.to)) {
      this.logger.warn('[TEST MODE] Blocked outbound WhatsApp message to unverified test recipient');
      return {
        externalMessageId: null,
        status: 'FAILED',
        errorCode: 'SANDBOX_UNVERIFIED_RECIPIENT',
        errorMessage: 'TEST MODE: recipient is not in WHATSAPP_TEST_RECIPIENTS',
      };
    }
    const url = `${s.graphBaseUrl}/${s.apiVersion}/${encodeURIComponent(s.phoneNumberId)}/messages`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${s.accessToken}`,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        const json = (await res.json().catch(() => ({}))) as {
          messages?: Array<{ id?: string }>;
          error?: { code?: number; message?: string; type?: string; error_subcode?: number; fbtrace_id?: string };
        };
        if (res.ok) {
          return {
            externalMessageId: json.messages?.[0]?.id ?? null,
            status: 'SENT',
          };
        }
        const errCode = json.error?.code !== undefined ? String(json.error.code) : String(res.status);
        const isDisplayNameUnapproved = errCode === '131037';
        const retryable = res.status === 429 && !isDisplayNameUnapproved;
        if (retryable && attempt === 0) {
          await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
          continue;
        }
        const errMsg = isDisplayNameUnapproved
          ? 'meta_131037_display_name_unapproved'
          : (json.error?.message ?? `WhatsApp Cloud API error HTTP ${res.status}`);
        this.logger.warn(
          JSON.stringify({
            event: 'whatsapp.send.meta_error',
            status: res.status,
            errorCode: errCode,
            reason: isDisplayNameUnapproved ? 'meta_131037_display_name_unapproved' : 'meta_api_error',
            metaError: json.error ?? json,
          }),
        );
        return { externalMessageId: null, status: 'FAILED', errorCode: errCode, errorMessage: errMsg };
      } catch (err) {
        // Never retry automatically on ambiguous network/timeout failures to avoid duplicate WhatsApp messages.
        this.logger.warn(`WhatsApp send ambiguous network/timeout error: ${(err as Error).message}`);
        return {
          externalMessageId: null,
          status: 'FAILED',
          errorCode: 'AMBIGUOUS_TIMEOUT',
          errorMessage: (err as Error).message,
        };
      }
    }
    return { externalMessageId: null, status: 'FAILED', errorMessage: 'Unknown send error' };
  }
}

function isPublicHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1';
  } catch {
    return false;
  }
}

function chunkText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxLen) {
    let splitAt = rest.lastIndexOf('\n', maxLen);
    if (splitAt < maxLen * 0.5) splitAt = maxLen;
    chunks.push(rest.slice(0, splitAt).trim());
    rest = rest.slice(splitAt).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}
