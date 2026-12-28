import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig, SendZenConfig } from '../../config/configuration';
import type { WhatsAppInteractiveButton, WhatsAppSendResult } from './whatsapp.client';
import { normalizeWaId } from './whatsapp.types';

const DEFAULT_TIMEOUT_MS = 12_000;

/**
 * Isolated SendZen WhatsApp API client (`https://api.sendzen.io`).
 * Uses Bearer token authentication (`Authorization: Bearer <SENDZEN_API_KEY>`).
 * Fail-closed when disabled or missing API key; never logs tokens or secrets.
 */
@Injectable()
export class SendZenClient {
  private readonly logger = new Logger(SendZenClient.name);

  constructor(private readonly config: ConfigService) {}

  get settings(): SendZenConfig {
    return (this.config?.get<AppConfig['sendzen']>('sendzen') ?? {
      enabled: false,
      sandboxMode: true,
      testRecipients: [],
      apiKey: '',
      webhookSecret: '',
      baseUrl: 'https://api.sendzen.io',
      processingMode: 'auto',
      requestTimeoutMs: DEFAULT_TIMEOUT_MS,
    }) as SendZenConfig;
  }

  get hasApiKey(): boolean {
    return Boolean(this.settings.apiKey?.trim());
  }

  get canSend(): boolean {
    const s = this.settings;
    return Boolean(s.enabled && s.apiKey?.trim() && s.fromNumber?.trim());
  }

  isSandboxRecipientAllowed(waId: string): boolean {
    const s = this.settings;
    if (s.sandboxMode === false) return true;
    const normalized = normalizeWaId(waId);
    if (!normalized) return false;
    return Array.isArray(s.testRecipients) && s.testRecipients.includes(normalized);
  }

  async verifyCredentials(): Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }> {
    const s = this.settings;
    if (!s.enabled) {
      return { ok: false, errorCode: 'SENDZEN_DISABLED', errorMessage: 'SendZen integration is disabled' };
    }
    if (!s.apiKey?.trim()) {
      return { ok: false, errorCode: 'MISSING_API_KEY', errorMessage: 'SENDZEN_API_KEY is missing' };
    }

    try {
      const res = await fetch(`${s.baseUrl}/v1/auth/api_key`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${s.apiKey}`,
        },
        signal: AbortSignal.timeout(s.requestTimeoutMs || DEFAULT_TIMEOUT_MS),
      });
      if (res.ok) return { ok: true };
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: { code?: string; details?: string } };
      return {
        ok: false,
        errorCode: body.error?.code ?? String(res.status),
        errorMessage: body.error?.details ?? body.message ?? `SendZen auth check failed with HTTP ${res.status}`,
      };
    } catch (err) {
      return { ok: false, errorCode: 'NETWORK_ERROR', errorMessage: (err as Error).message };
    }
  }

  async sendText(toWaId: string, body: string, previewUrl = false): Promise<WhatsAppSendResult> {
    const trimmed = body.trim();
    if (!trimmed) return { externalMessageId: null, status: 'FAILED', errorMessage: 'Empty message body' };
    return this.postMessage({
      from: this.settings.fromNumber ?? '',
      to: normalizeWaId(toWaId),
      type: 'text',
      text: { body: trimmed.slice(0, 4096), preview_url: previewUrl },
    });
  }

  async sendImage(toWaId: string, imageUrl: string, caption?: string): Promise<WhatsAppSendResult> {
    if (!isPublicHttpsUrl(imageUrl)) {
      return { externalMessageId: null, status: 'FAILED', errorCode: 'INVALID_IMAGE_URL', errorMessage: 'Image URL must be public HTTPS' };
    }
    return this.postMessage({
      from: this.settings.fromNumber ?? '',
      to: normalizeWaId(toWaId),
      type: 'image',
      image: {
        link: imageUrl,
        ...(caption?.trim() ? { caption: caption.trim().slice(0, 1024) } : {}),
      },
    });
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
    return this.postMessage({
      from: this.settings.fromNumber ?? '',
      to: normalizeWaId(toWaId),
      type: 'interactive',
      interactive: {
        type: 'button',
        ...(opts?.headerText ? { header: { type: 'text', text: opts.headerText.slice(0, 60) } } : {}),
        body: { text: bodyText.trim().slice(0, 1024) },
        ...(opts?.footerText ? { footer: { text: opts.footerText.slice(0, 60) } } : {}),
        action: { buttons: safeButtons },
      },
    });
  }

  async downloadMedia(phoneNumberId: string, mediaUrl: string): Promise<{ mimeType: string; base64: string } | null> {
    const s = this.settings;
    if (!s.enabled || !s.apiKey?.trim() || !phoneNumberId || !mediaUrl) return null;
    try {
      const endpoint = new URL(`${s.baseUrl}/v1/${encodeURIComponent(phoneNumberId)}/media`);
      endpoint.searchParams.set('url', mediaUrl);
      const res = await fetch(endpoint.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${s.apiKey}` },
        signal: AbortSignal.timeout(s.requestTimeoutMs || DEFAULT_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > 5 * 1024 * 1024) return null;
      return {
        mimeType: res.headers.get('content-type') || 'application/octet-stream',
        base64: buf.toString('base64'),
      };
    } catch {
      return null;
    }
  }

  private async postMessage(payload: Record<string, unknown>): Promise<WhatsAppSendResult> {
    const s = this.settings;
    if (!s.enabled) {
      return {
        externalMessageId: null,
        status: 'FAILED',
        errorCode: 'SENDZEN_DISABLED',
        errorMessage: 'SendZen integration is disabled',
      };
    }
    if (!s.apiKey?.trim()) {
      return {
        externalMessageId: null,
        status: 'FAILED',
        errorCode: 'MISSING_API_KEY',
        errorMessage: 'SENDZEN_API_KEY is missing',
      };
    }
    if (!s.fromNumber?.trim()) {
      return {
        externalMessageId: null,
        status: 'FAILED',
        errorCode: 'MISSING_FROM_NUMBER',
        errorMessage: 'SENDZEN_FROM_NUMBER is not configured',
      };
    }
    if (s.sandboxMode !== false && typeof payload.to === 'string' && !this.isSandboxRecipientAllowed(payload.to)) {
      this.logger.warn(JSON.stringify({ event: 'sendzen.sandbox.outbound_blocked', provider: 'sendzen' }));
      return {
        externalMessageId: null,
        status: 'FAILED',
        errorCode: 'SANDBOX_UNVERIFIED_RECIPIENT',
        errorMessage: 'Sandbox mode: recipient is not in SENDZEN_TEST_RECIPIENTS',
      };
    }

    const url = `${s.baseUrl}/v1/messages`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${s.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(s.requestTimeoutMs || DEFAULT_TIMEOUT_MS),
      });

      const json = (await res.json().catch(() => ({}))) as {
        message_id?: string;
        status?: string;
        message?: string;
        error?: { code?: string; message?: string; details?: string };
      };

      if (res.ok) {
        return {
          externalMessageId: json.message_id ?? null,
          status: 'SENT',
        };
      }

      const errCode = json.error?.code ?? String(res.status);
      const errMsg = json.error?.details ?? json.error?.message ?? json.message ?? `SendZen API error HTTP ${res.status}`;
      this.logger.warn(JSON.stringify({ event: 'sendzen.api.send_failed', status: res.status, errorCode: errCode }));
      return { externalMessageId: null, status: 'FAILED', errorCode: errCode, errorMessage: errMsg };
    } catch (err) {
      this.logger.warn(JSON.stringify({ event: 'sendzen.api.network_error', message: (err as Error).message }));
      return { externalMessageId: null, status: 'FAILED', errorCode: 'NETWORK_ERROR', errorMessage: (err as Error).message };
    }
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
