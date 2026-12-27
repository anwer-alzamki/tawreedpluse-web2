import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiConfig } from '../../config/configuration';

export interface ChatCompletionInlinePart {
  mimeType: string;
  data: string;
}

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  inlineParts?: ChatCompletionInlinePart[];
}

export interface ChatCompletionResult {
  content: string;
  finishReason: string | null;
  usage: { promptTokens?: number; completionTokens?: number };
}

/** Why a Cloudflare call failed. Only this classification leaves the client; raw error bodies never do. */
export type AiProviderErrorKind = 'timeout' | 'quota' | 'rate_limited' | 'auth' | 'unavailable' | 'bad_response';

export class AiProviderError extends Error {
  constructor(
    readonly kind: AiProviderErrorKind,
    readonly status?: number,
    readonly providerCode?: number,
  ) {
    super(`Cloudflare Workers AI request failed: ${kind}${status ? ` (HTTP ${status})` : ''}${providerCode ? ` code ${providerCode}` : ''}`);
    this.name = 'AiProviderError';
  }
}

/** Cloudflare error code returned when the account's daily free Workers AI allocation is used up. */
const QUOTA_CODES = new Set([4006]);
const QUOTA_TEXT = /neuron|allocation|quota|exceeded your/i;
const RETRYABLE = new Set<AiProviderErrorKind>(['unavailable', 'rate_limited', 'auth']);
const RETRY_DELAY_MS = 400;

/**
 * Thin client for the Workers AI OpenAI-compatible Chat Completions endpoint:
 *   POST {baseUrl}/accounts/{accountId}/ai/v1/chat/completions
 *
 * Logs model, status, latency and token counts only: never prompts, completions or the token.
 */
@Injectable()
export class CloudflareAiClient {
  private readonly logger = new Logger('CloudflareAI');

  constructor(private readonly config: ConfigService) {}

  get settings(): AiConfig {
    return this.config.get<AiConfig>('ai')!;
  }

  get enabled(): boolean {
    const s = this.settings;
    return s.enabled && !!s.accountId && !!s.apiToken && !!s.model;
  }

  get model(): string {
    return this.settings.model;
  }

  /**
   * One request, retried once for transient failures (5xx, network, capacity 429, Cloudflare's
   * sporadic 401 "code 10000") while at least half of the timeout budget is left. Timeouts,
   * quota exhaustion and unusable output are never retried.
   */
  async chat(messages: ChatCompletionMessage[], opts: { maxTokens?: number; temperature?: number } = {}): Promise<ChatCompletionResult> {
    if (!this.enabled) throw new AiProviderError('unavailable');
    const budget = this.settings.timeoutMs;
    const started = Date.now();
    try {
      return await this.attempt(messages, opts, budget);
    } catch (e) {
      const elapsed = Date.now() - started;
      if (!(e instanceof AiProviderError) || !RETRYABLE.has(e.kind) || elapsed > budget / 2) throw e;
      this.logger.warn(`retrying once after ${e.kind}`);
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      return this.attempt(messages, opts, budget - elapsed - RETRY_DELAY_MS);
    }
  }

  private async attempt(messages: ChatCompletionMessage[], opts: { maxTokens?: number; temperature?: number }, timeoutMs: number): Promise<ChatCompletionResult> {
    const s = this.settings;
    const url = `${s.baseUrl}/accounts/${encodeURIComponent(s.accountId)}/ai/v1/chat/completions`;
    const started = Date.now();
    let status = 0;
    let raw: string;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${s.apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: s.model,
          messages,
          max_tokens: opts.maxTokens ?? s.maxTokens,
          temperature: opts.temperature ?? 0.3,
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
      });
      status = res.status;
      raw = await res.text();
    } catch (e) {
      const name = (e as Error).name;
      const kind: AiProviderErrorKind = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unavailable';
      this.logger.warn(`model=${s.model} ${kind} after ${Date.now() - started}ms`);
      throw new AiProviderError(kind, status || undefined);
    }

    const ms = Date.now() - started;
    let body: CfBody | undefined;
    try {
      body = JSON.parse(raw) as CfBody;
    } catch {
      body = undefined;
    }

    if (status < 200 || status >= 300) {
      const err = classify(status, body);
      this.logger.warn(`model=${s.model} status=${status} kind=${err.kind} code=${err.providerCode ?? '-'} ${ms}ms`);
      throw err;
    }

    const choice = body?.choices?.[0];
    const content = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
    const usage = { promptTokens: body?.usage?.prompt_tokens, completionTokens: body?.usage?.completion_tokens };
    this.logger.log(
      `model=${s.model} status=${status} ${ms}ms tokens=${usage.promptTokens ?? '?'}+${usage.completionTokens ?? '?'} finish=${choice?.finish_reason ?? '-'}`,
    );
    if (!content) throw new AiProviderError('bad_response', status);
    return { content, finishReason: choice?.finish_reason ?? null, usage };
  }
}

interface CfBody {
  choices?: { message?: { content?: unknown }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  errors?: { code?: number; message?: string }[];
  error?: { code?: number | string; message?: string } | string;
}

export function classify(status: number, body: CfBody | undefined): AiProviderError {
  const errors = body?.errors ?? [];
  const code = errors.find((e) => typeof e.code === 'number')?.code;
  const text = [...errors.map((e) => e.message ?? ''), typeof body?.error === 'string' ? body.error : body?.error?.message ?? ''].join(' ');
  if ((code !== undefined && QUOTA_CODES.has(code)) || (status === 429 && QUOTA_TEXT.test(text))) {
    return new AiProviderError('quota', status, code);
  }
  if (status === 429) return new AiProviderError('rate_limited', status, code);
  if (status === 401 || status === 403) return new AiProviderError('auth', status, code);
  if (status === 408 || status === 504) return new AiProviderError('timeout', status, code);
  return new AiProviderError('unavailable', status, code);
}
