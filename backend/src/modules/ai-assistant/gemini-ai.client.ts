import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiConfig, GeminiAiConfig } from '../../config/configuration';
import { AiProviderError, type AiProviderErrorKind, type ChatCompletionMessage, type ChatCompletionResult } from './cloudflare-ai.client';

const QUOTA_TEXT = /quota|daily|free tier|per day|billing|exceeded your current quota/i;
const RETRYABLE = new Set<AiProviderErrorKind>(['unavailable', 'rate_limited']);
const RETRY_DELAY_MS = 400;
const DEFAULT_MAX_TOOL_ROUNDS = 3;

export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, { type: string; description: string; enum?: string[]; items?: { type: string } }>;
    required?: string[];
  };
}

export type AiToolExecutor = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export interface GeminiChatOptions {
  model?: string;
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
  tools?: AiToolDefinition[];
  executeTool?: AiToolExecutor;
  maxToolRounds?: number;
}

interface GeminiFunctionCall {
  name: string;
  args?: Record<string, unknown>;
  id?: string;
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: GeminiFunctionCall;
  functionResponse?: { name: string; id?: string; response: { result: Record<string, unknown> } };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiBody {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string | null }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { code?: number; status?: string; message?: string };
}

/**
 * Client for the Google Gemini generateContent REST API:
 *   POST {baseUrl}/models/{model}:generateContent
 *
 * Authenticates strictly via the `x-goog-api-key` header, supports multi-round function calling,
 * and never logs prompts, responses, PII, or API keys.
 */
@Injectable()
export class GeminiAiClient {
  private readonly logger = new Logger('GeminiAI');

  constructor(private readonly config: ConfigService) {}

  get settings(): GeminiAiConfig {
    return this.config?.get<AiConfig>('ai')?.gemini as GeminiAiConfig;
  }

  get enabled(): boolean {
    const s = this.settings;
    return !!s && s.enabled && !!s.apiKey && !!s.model;
  }

  get model(): string {
    return this.settings?.model ?? '';
  }

  async chat(messages: ChatCompletionMessage[], opts: GeminiChatOptions = {}): Promise<ChatCompletionResult> {
    if (!this.enabled) throw new AiProviderError('unavailable');
    const budget = opts.timeoutMs ?? this.settings.timeoutMs;
    const modelOverride = opts.model?.trim().replace(/^models\//, '');
    const started = Date.now();
    const systemTexts = messages.filter((m) => m.role === 'system').map((m) => m.content).filter(Boolean);
    const contents: GeminiContent[] = messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        const parts: GeminiPart[] = [{ text: m.content }];
        if (m.inlineParts?.length) {
          for (const part of m.inlineParts) {
            parts.push({ inlineData: { mimeType: part.mimeType, data: part.data } });
          }
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts,
        };
      });

    const maxRounds = opts.tools?.length && opts.executeTool ? (opts.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS) : 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let sawUsage = false;

    for (let round = 0; round <= maxRounds; round++) {
      const includeTools = round < maxRounds && !!opts.tools?.length && !!opts.executeTool;
      const payload = {
        ...(systemTexts.length ? { systemInstruction: { parts: [{ text: systemTexts.join('\n\n') }] } } : {}),
        contents,
        ...(includeTools ? { tools: [{ functionDeclarations: opts.tools }] } : {}),
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: opts.maxTokens ?? this.settings.maxTokens,
          temperature: opts.temperature ?? 0.3,
        },
      };

      const { body, status } = await this.invokeWithRetry(payload, budget, started, modelOverride);
      if (body.usageMetadata?.promptTokenCount !== undefined || body.usageMetadata?.candidatesTokenCount !== undefined) {
        sawUsage = true;
        totalPromptTokens += body.usageMetadata?.promptTokenCount ?? 0;
        totalCompletionTokens += body.usageMetadata?.candidatesTokenCount ?? 0;
      }

      const candidate = body.candidates?.[0];
      const parts = candidate?.content?.parts ?? [];
      const calls = parts.filter((p): p is GeminiPart & { functionCall: GeminiFunctionCall } => !!p.functionCall && typeof p.functionCall.name === 'string');

      if (calls.length > 0 && includeTools && opts.executeTool) {
        // Preserve full model parts (including any thoughtSignature required by thinking models).
        contents.push({ role: 'model', parts });
        const responseParts: GeminiPart[] = await Promise.all(
          calls.map(async (part) => {
            const fc = part.functionCall;
            let result: Record<string, unknown>;
            try {
              result = await opts.executeTool!(fc.name, fc.args ?? {});
            } catch {
              result = { error: 'Tool unavailable' };
            }
            return {
              functionResponse: {
                name: fc.name,
                ...(fc.id ? { id: fc.id } : {}),
                response: { result },
              },
            };
          }),
        );
        contents.push({ role: 'user', parts: responseParts });
        continue;
      }

      const content = parts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text)
        .join('')
        .trim();
      const usage = sawUsage ? { promptTokens: totalPromptTokens, completionTokens: totalCompletionTokens } : {};
      if (!content) throw new AiProviderError('bad_response', status);
      return { content, finishReason: candidate?.finishReason ?? null, usage };
    }

    throw new AiProviderError('bad_response');
  }

  private async invokeWithRetry(
    payload: Record<string, unknown>,
    budget: number,
    chatStarted: number,
    modelOverride?: string,
  ): Promise<{ body: GeminiBody; status: number }> {
    try {
      return await this.requestOnce(payload, Math.max(1, budget - (Date.now() - chatStarted)), modelOverride);
    } catch (e) {
      const elapsed = Date.now() - chatStarted;
      if (!(e instanceof AiProviderError) || !RETRYABLE.has(e.kind) || elapsed > budget / 2) throw e;
      this.logger.warn(`retrying once after ${e.kind}`);
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      return this.requestOnce(payload, Math.max(1, budget - (Date.now() - chatStarted)), modelOverride);
    }
  }

  private async requestOnce(
    payload: Record<string, unknown>,
    timeoutMs: number,
    modelOverride?: string,
  ): Promise<{ body: GeminiBody; status: number }> {
    const s = this.settings;
    const activeModel = (modelOverride || s.model).replace(/^models\//, '');
    const modelSlug = encodeURIComponent(activeModel);
    const pathPrefix = s.baseUrl.includes('aiplatform.googleapis.com') ? '/publishers/google/models' : '/models';
    const url = `${s.baseUrl}${pathPrefix}/${modelSlug}:generateContent`;

    const started = Date.now();
    let status = 0;
    let raw: string;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': s.apiKey,
        },
        body: JSON.stringify(payload),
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
    let body: GeminiBody | undefined;
    try {
      body = JSON.parse(raw) as GeminiBody;
    } catch {
      body = undefined;
    }

    if (status < 200 || status >= 300) {
      const err = classifyGemini(status, body);
      this.logger.warn(`model=${s.model} status=${status} kind=${err.kind} code=${err.providerCode ?? '-'} ${ms}ms`);
      throw err;
    }

    const candidate = body?.candidates?.[0];
    this.logger.log(
      `model=${s.model} status=${status} ${ms}ms tokens=${body?.usageMetadata?.promptTokenCount ?? '?'}+${body?.usageMetadata?.candidatesTokenCount ?? '?'} finish=${candidate?.finishReason ?? '-'}`,
    );
    return { body: body ?? {}, status };
  }
}

export function classifyGemini(status: number, body: GeminiBody | undefined): AiProviderError {
  const err = body?.error;
  const code = typeof err?.code === 'number' ? err.code : status;
  const msg = `${err?.status ?? ''} ${err?.message ?? ''}`;
  if (status === 429) {
    return new AiProviderError(QUOTA_TEXT.test(msg) ? 'quota' : 'rate_limited', status, code);
  }
  if (status === 401 || status === 403) return new AiProviderError('auth', status, code);
  if (status === 408 || status === 504) return new AiProviderError('timeout', status, code);
  return new AiProviderError('unavailable', status, code);
}
