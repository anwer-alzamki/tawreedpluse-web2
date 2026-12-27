import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cfError, completion } from '../../../test/ai-assistant.fixtures';
import { AiProviderError, CloudflareAiClient } from './cloudflare-ai.client';

const settings = {
  enabled: true,
  accountId: '0123456789abcdef0123456789abcdef',
  apiToken: 'secret-token-value',
  model: '@cf/meta/llama-4-scout-17b-16e-instruct',
  maxTokens: 700,
  timeoutMs: 50,
  baseUrl: 'https://api.cloudflare.test/client/v4',
  rateLimitPerMinute: 5,
  rateLimitPerDay: 50,
};
const client = (over: Partial<typeof settings> = {}) => new CloudflareAiClient({ get: () => ({ ...settings, ...over }) } as unknown as ConfigService);
const messages = [{ role: 'user' as const, content: 'private customer text' }];

describe('CloudflareAiClient', () => {
  let fetchMock: jest.SpyInstance;
  let logs: string[];

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('calls the OpenAI-compatible endpoint with the configured model, token and limits', async () => {
    fetchMock.mockResolvedValue(completion({ answer: 'hi', recommendations: [] }));
    const out = await client().chat(messages);
    expect(JSON.parse(out.content).answer).toBe('hi');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.cloudflare.test/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions');
    expect(init.headers).toEqual({ Authorization: 'Bearer secret-token-value', 'Content-Type': 'application/json' });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: settings.model, max_tokens: 700, response_format: { type: 'json_object' }, messages });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('never logs the token or message contents', async () => {
    fetchMock.mockResolvedValue(completion({ answer: 'private answer', recommendations: [] }));
    await client().chat(messages);
    fetchMock.mockImplementation(async () => cfError(500, 1000, 'boom private customer text'));
    await client().chat(messages).catch(() => undefined);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toMatch(/secret-token-value|private customer text|private answer/);
  });

  it('classifies exhausted daily free allocation as quota', async () => {
    fetchMock.mockResolvedValue(cfError(429, 4006, 'you have used up your daily free allocation of 10,000 neurons'));
    await expect(client().chat(messages)).rejects.toMatchObject({ kind: 'quota', status: 429, providerCode: 4006 });
  });

  it('classifies other errors without exposing provider text (after one retry)', async () => {
    const cases: [() => Response, string][] = [
      [() => cfError(429, 3040, 'Capacity temporarily exceeded'), 'rate_limited'],
      [() => cfError(401, 10000, 'Authentication error'), 'auth'],
      [() => cfError(403, 10000, 'Forbidden'), 'auth'],
      [() => cfError(500, 1000, 'Internal'), 'unavailable'],
      [() => new Response('<html>bad gateway</html>', { status: 502 }), 'unavailable'],
    ];
    for (const [res, kind] of cases) {
      fetchMock.mockReset().mockImplementation(async () => res());
      const err = await client({ timeoutMs: 5_000 }).chat(messages).catch((e) => e);
      expect(err).toBeInstanceOf(AiProviderError);
      expect(err.kind).toBe(kind);
      expect(err.message).not.toMatch(/Capacity|Authentication|Forbidden|bad gateway/);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  });

  it('recovers from one transient failure', async () => {
    fetchMock.mockResolvedValueOnce(cfError(401, 10000, 'Authentication error')).mockResolvedValueOnce(completion({ answer: 'ok', recommendations: [] }));
    const out = await client({ timeoutMs: 5_000 }).chat(messages);
    expect(JSON.parse(out.content).answer).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry quota exhaustion or unusable output', async () => {
    fetchMock.mockImplementation(async () => cfError(429, 4006, 'daily free allocation'));
    await expect(client({ timeoutMs: 5_000 }).chat(messages)).rejects.toMatchObject({ kind: 'quota' });
    fetchMock.mockImplementation(async () => completion(''));
    await expect(client({ timeoutMs: 5_000 }).chat(messages)).rejects.toMatchObject({ kind: 'bad_response' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('times out after CLOUDFLARE_AI_TIMEOUT_MS', async () => {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    await expect(client({ timeoutMs: 20 }).chat(messages)).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('treats an empty completion (e.g. reasoning-only output) as a bad response', async () => {
    fetchMock.mockResolvedValue(completion(''));
    await expect(client().chat(messages)).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('refuses to call Cloudflare when disabled or not configured', async () => {
    await expect(client({ enabled: false }).chat(messages)).rejects.toBeInstanceOf(AiProviderError);
    await expect(client({ apiToken: '' }).chat(messages)).rejects.toBeInstanceOf(AiProviderError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
