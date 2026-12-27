import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProviderError } from './cloudflare-ai.client';
import { GeminiAiClient } from './gemini-ai.client';

const settings = {
  enabled: true,
  apiKey: 'secret-gemini-api-key',
  project: 'projects/741426337206',
  model: 'gemini-flash-lite-latest',
  maxTokens: 1024,
  timeoutMs: 500,
  baseUrl: 'https://generativelanguage.test/v1beta',
};

const makeClient = (over: Partial<typeof settings> = {}) =>
  new GeminiAiClient({ get: () => ({ gemini: { ...settings, ...over } }) } as unknown as ConfigService);

const geminiReply = (parts: Array<{ text?: string; thought?: boolean }>, status = 200) =>
  new Response(
    JSON.stringify({
      candidates: [{ content: { parts }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 60 },
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );

const geminiError = (status: number, errStatus: string, message: string) =>
  new Response(
    JSON.stringify({ error: { code: status, status: errStatus, message } }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );

describe('GeminiAiClient', () => {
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

  it('calls generateContent with x-goog-api-key, systemInstruction, JSON mimeType and skips thinking parts', async () => {
    fetchMock.mockResolvedValue(
      geminiReply([
        { text: 'internal reasoning trace', thought: true },
        { text: JSON.stringify({ answer: 'Try Glow Blush.', recommendations: [] }) },
      ]),
    );

    const out = await makeClient().chat([
      { role: 'system', content: 'System rules' },
      { role: 'user', content: 'Recommend a blush' },
      { role: 'assistant', content: '{"answer":"Hi"}' },
      { role: 'user', content: 'Matte please' },
    ]);

    expect(JSON.parse(out.content).answer).toBe('Try Glow Blush.');
    expect(out.usage).toEqual({ promptTokens: 250, completionTokens: 60 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.test/v1beta/models/gemini-flash-lite-latest:generateContent');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'secret-gemini-api-key' });
    const body = JSON.parse(init.body);
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'System rules' }] });
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Recommend a blush' }] },
      { role: 'model', parts: [{ text: '{"answer":"Hi"}' }] },
      { role: 'user', parts: [{ text: 'Matte please' }] },
    ]);
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', maxOutputTokens: 1024 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('supports Vertex AI publisher path when configured with aiplatform.googleapis.com', async () => {
    fetchMock.mockResolvedValue(geminiReply([{ text: '{"answer":"ok","recommendations":[]}' }]));
    await makeClient({ baseUrl: 'https://aiplatform.googleapis.com/v1', model: 'models/gemini-flash-lite-latest' }).chat([
      { role: 'user', content: 'hi' },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-flash-lite-latest:generateContent',
    );
  });

  it('never logs the API key or customer text', async () => {
    fetchMock.mockResolvedValue(geminiReply([{ text: '{"answer":"private answer","recommendations":[]}' }]));
    await makeClient().chat([{ role: 'user', content: 'private customer question' }]);
    fetchMock.mockImplementation(async () => geminiError(500, 'INTERNAL', 'boom secret-gemini-api-key private customer question'));
    await makeClient().chat([{ role: 'user', content: 'private customer question' }]).catch(() => undefined);

    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toMatch(/secret-gemini-api-key|private customer question|private answer/);
  });

  it('classifies quota vs rate_limited vs auth vs timeout vs bad_response and retries transient errors once', async () => {
    fetchMock.mockResolvedValueOnce(geminiError(429, 'RESOURCE_EXHAUSTED', 'Exceeded your current quota, per day limit reached'));
    await expect(makeClient({ timeoutMs: 5_000 }).chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ kind: 'quota', status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset().mockImplementation(async () => geminiError(429, 'RESOURCE_EXHAUSTED', 'Slow down temporarily'));
    await expect(makeClient({ timeoutMs: 5_000 }).chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ kind: 'rate_limited', status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset().mockImplementation(async () => geminiError(403, 'PERMISSION_DENIED', 'API key invalid'));
    await expect(makeClient({ timeoutMs: 5_000 }).chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ kind: 'auth', status: 403 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    await expect(makeClient({ timeoutMs: 20 }).chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ kind: 'timeout' });

    fetchMock.mockReset().mockImplementation(async () => geminiReply([{ text: 'thinking...', thought: true }]));
    await expect(makeClient().chat([{ role: 'user', content: 'hi' }])).rejects.toBeInstanceOf(AiProviderError);
    await expect(makeClient().chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('is disabled cleanly when config lacks an ai.gemini block', () => {
    const emptyClient = new GeminiAiClient({ get: () => undefined } as unknown as ConfigService);
    expect(emptyClient.enabled).toBe(false);
    expect(emptyClient.model).toBe('');
  });

  it('executes tool calls across rounds while preserving thoughtSignature and summing token usage', async () => {
    const jsonRes = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

    fetchMock
      .mockReset()
      .mockResolvedValueOnce(
        jsonRes({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { thought: true, thoughtSignature: 'sig-abc-123' },
                  { functionCall: { name: 'get_anonymized_cart_details', args: {} } },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
        }),
      )
      .mockResolvedValueOnce(
        jsonRes({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: '{"answer":"Total is 50 YER","recommendations":[]}' }],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 30, totalTokenCount: 180 },
        }),
      );

    const executeTool = jest.fn().mockResolvedValue({ itemCount: 1, total: '50.00 YER' });
    const res = await makeClient().chat([{ role: 'user', content: 'Check my total' }], {
      tools: [
        {
          name: 'get_anonymized_cart_details',
          description: 'Get anonymized cart',
          parameters: { type: 'OBJECT', properties: {} },
        },
      ],
      executeTool,
    });

    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(executeTool).toHaveBeenCalledWith('get_anonymized_cart_details', {});
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(firstBody.tools).toHaveLength(1);

    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    const modelTurn = secondBody.contents.find((c: { role: string }) => c.role === 'model');
    expect(modelTurn.parts[0].thoughtSignature).toBe('sig-abc-123');
    const fnTurn = secondBody.contents[secondBody.contents.length - 1];
    expect(fnTurn.parts[0].functionResponse).toEqual({
      name: 'get_anonymized_cart_details',
      response: { result: { itemCount: 1, total: '50.00 YER' } },
    });

    expect(res.content).toBe('{"answer":"Total is 50 YER","recommendations":[]}');
    expect(res.usage).toEqual({ promptTokens: 250, completionTokens: 50 });
  });

  it('omits tools on the final round when maxToolRounds is reached', async () => {
    const jsonRes = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

    fetchMock
      .mockReset()
      .mockResolvedValueOnce(
        jsonRes({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'search_store_products', args: { query: 'blush' } } }],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonRes({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: '{"answer":"Final answer","recommendations":[]}' }],
              },
            },
          ],
        }),
      );

    const executeTool = jest.fn().mockResolvedValue({ products: [] });
    const res = await makeClient().chat([{ role: 'user', content: 'Find blush' }], {
      maxToolRounds: 1,
      tools: [
        {
          name: 'search_store_products',
          description: 'Search catalog',
          parameters: { type: 'OBJECT', properties: { query: { type: 'STRING', description: 'Search query' } } },
        },
      ],
      executeTool,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(firstBody.tools).toBeDefined();
    expect(secondBody.tools).toBeUndefined();
    expect(res.content).toBe('{"answer":"Final answer","recommendations":[]}');
  });
});
