/**
 * HTTP integration test of the AI assistant: the real controller, global AuthGuard, validation
 * pipe, response envelope, exception filter, rate-limit guard, services and Cloudflare client.
 * Only Prisma, the customer lookup and the network (`fetch`) are mocked: no database and no
 * Cloudflare token are needed.
 */
import { INestApplication, Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AI_ENV, cfError, completion, IDS, prismaMock, settingsMock } from '../../../test/ai-assistant.fixtures';
import { CacheService } from '../../common/cache/cache.service';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { AuthGuard } from '../../common/guards/auth.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { JWT_AUDIENCE } from '../../common/types/principal';
import configuration from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { SettingsService } from '../app-content/settings.service';
import { AccessControlService } from '../auth/access-control.service';
import { CartService } from '../cart/cart.service';
import { ProductsPublicService } from '../products/products-public.service';
import { AiAssistantProductService } from './ai-assistant-product.service';
import { AiAssistantRateLimitGuard } from './ai-assistant-rate-limit.guard';
import { AiAssistantController } from './ai-assistant.controller';
import { AiAssistantService } from './ai-assistant.service';
import { CloudflareAiClient } from './cloudflare-ai.client';
import { GeminiAiClient } from './gemini-ai.client';

const JWT_SECRET = 'integration-test-secret';

async function createApp(env: Record<string, string>, cartRows: unknown[] = []) {
  const saved = { ...process.env };
  Object.assign(process.env, {
    DATABASE_URL: 'postgresql://unused@localhost/unused',
    JWT_ACCESS_SECRET: JWT_SECRET,
    REDIS_URL: '',
    CLOUDFLARE_AI_ENABLED: 'false',
    GEMINI_AI_ENABLED: 'false',
    GEMINI_API_KEY: '',
    GOOGLE_API_KEY: '',
    GEMINI_AI_MODEL: '',
    GEMINI_AI_BASE_URL: '',
    ...env,
  });
  try {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [configuration], cache: false }),
        JwtModule.register({
          global: true,
          secret: JWT_SECRET,
          signOptions: { issuer: 'shely-api', algorithm: 'HS256' },
          verifyOptions: { issuer: 'shely-api', algorithms: ['HS256'] },
        }),
      ],
      controllers: [AiAssistantController],
      providers: [
        CacheService,
        GeminiAiClient,
        CloudflareAiClient,
        AiAssistantProductService,
        AiAssistantService,
        AiAssistantRateLimitGuard,
        ProductsPublicService,
        CartService,
        { provide: PrismaService, useValue: prismaMock(undefined, cartRows) },
        { provide: SettingsService, useValue: settingsMock() },
        {
          provide: AccessControlService,
          useValue: {
            loadCustomer: async (id: string) => (id.startsWith('disabled') ? null : { type: 'customer', id, email: `${id}@shely.test`, fullName: 'Test' }),
            loadAdmin: async () => null,
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    await app.init();
    await app.listen(0, '127.0.0.1');
    return { app, jwt: moduleRef.get(JwtService) };
  } finally {
    process.env = saved;
  }
}

describe('AI assistant HTTP API (integration)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let fetchMock: jest.SpyInstance;
  let customerSeq = 0;

  const token = (sub: string, typ: 'customer' | 'admin' = 'customer') =>
    jwt.signAsync({ sub, typ, email: `${sub}@shely.test` }, { audience: JWT_AUDIENCE[typ], expiresIn: '5m' });
  /** A fresh customer per test keeps the per-customer rate limit independent. */
  const newCustomer = async () => `Bearer ${await token(`cust-${++customerSeq}`)}`;
  const post = (path: string, auth?: string) => {
    const r = request(app.getHttpServer()).post(`/api/v1/ai-assistant/${path}`);
    return auth ? r.set('Authorization', auth) : r;
  };

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    ({ app, jwt } = await createApp({ ...AI_ENV, AI_ASSISTANT_RATE_LIMIT_PER_MINUTE: '3', AI_ASSISTANT_RATE_LIMIT_PER_DAY: '50' }));
  });
  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });
  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  /** Reads the candidate refs the backend sent to Cloudflare in the last request. */
  const shownRefs = () => {
    const body = JSON.parse(fetchMock.mock.calls.at(-1)![1].body);
    const system: string = body.messages[0].content;
    const lines = system.slice(system.indexOf('<candidate_products>') + 20, system.indexOf('</candidate_products>')).trim().split('\n');
    return Object.fromEntries(lines.filter((l) => l.startsWith('{')).map((l) => [JSON.parse(l).name, JSON.parse(l)]));
  };
  /** Mocks Cloudflare: the reply is built from the candidates actually sent in the request. */
  const cloudflareReplies = (build: (c: Record<string, { ref: string; options?: { ref: string }[] }>) => unknown) =>
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      const system: string = JSON.parse(init.body as string).messages[0].content;
      const lines = system.slice(system.indexOf('<candidate_products>') + 20, system.indexOf('</candidate_products>')).trim().split('\n');
      const c = Object.fromEntries(lines.filter((l) => l.startsWith('{')).map((l) => [JSON.parse(l).name, JSON.parse(l)]));
      return completion(build(c));
    });

  describe('authentication', () => {
    it('requires a customer token on both endpoints', async () => {
      await post('chat').send({ message: 'hi' }).expect(401);
      await post('recommendations').send({ goal: 'natural makeup' }).expect(401);
      await post('chat', 'Bearer not-a-jwt').send({ message: 'hi' }).expect(401);
      await post('chat', `Bearer ${await token('staff-1', 'admin')}`).send({ message: 'hi' }).expect(401);
      await post('chat', `Bearer ${await token('disabled-1')}`).send({ message: 'hi' }).expect(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    it('rejects bad payloads before any AI call', async () => {
      const auth = await newCustomer();
      const bad = [
        ['chat', {}],
        ['chat', { message: '' }],
        ['chat', { message: 'x'.repeat(1001) }],
        ['chat', { message: 'hi', conversationId: 'not-a-uuid' }],
        ['chat', { message: 'hi', language: 'fr' }],
        ['chat', { message: 'hi', apiToken: 'smuggled' }],
        ['recommendations', { goal: 'natural', productTypes: ['SPACESHIP'] }],
        ['recommendations', { goal: 'natural', skinTone: 'OLIVE' }],
      ] as const;
      for (const [path, body] of bad.slice(0, 3)) {
        const res = await post(path, auth).send(body).expect(400);
        expect(res.body).toMatchObject({ success: false, statusCode: 400, message: 'Validation failed' });
      }
      // Fresh customers so the 3/min limit does not mask validation errors.
      for (const [path, body] of bad.slice(3)) await post(path, await newCustomer()).send(body).expect(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('chat', () => {
    it('answers in English with validated products inside the standard envelope', async () => {
      cloudflareReplies((c) => ({
        answer: 'For a natural party look, Glow Blush in Peach is lovely.',
        recommendations: [
          { ref: c['Glow Blush'].ref, optionRef: c['Glow Blush'].options![0].ref, reason: 'Soft satin flush' },
          { ref: 'P42', reason: 'hallucinated' },
        ],
        followUpQuestion: 'Matte or dewy?',
      }));
      const res = await post('chat', await newCustomer()).send({ message: 'I need a natural makeup look for a party', conversationId: null, language: 'en' }).expect(200);

      expect(res.body).toMatchObject({ success: true, statusCode: 200, message: 'OK' });
      expect(res.body.data).toMatchObject({
        language: 'en',
        answer: 'For a natural party look, Glow Blush in Peach is lovely.',
        followUpQuestion: 'Matte or dewy?',
        safetyNotice: null,
        recommendations: [
          {
            productId: IDS.blush,
            variantId: IDS.peach,
            reason: 'Soft satin flush',
            product: { id: IDS.blush, finalPrice: '65.00', currency: 'YER', image: 'https://cdn.shely.test/blush.png' },
            variant: { id: IDS.peach, inStock: true },
          },
        ],
      });
      expect(res.body.data.conversationId).toMatch(/^[0-9a-f-]{36}$/);

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${AI_ENV.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`);
      expect(init.headers.Authorization).toBe(`Bearer ${AI_ENV.CLOUDFLARE_API_TOKEN}`);
      const sent = JSON.parse(init.body);
      expect(sent).toMatchObject({ model: AI_ENV.CLOUDFLARE_AI_MODEL, max_tokens: 700 });
      // No auth data or customer identity leaves the server.
      expect(init.body).not.toMatch(/Bearer|cust-|@shely\.test/);
      // Credentials never reach the customer.
      expect(JSON.stringify(res.body)).not.toContain(AI_ENV.CLOUDFLARE_API_TOKEN);
      expect(JSON.stringify(res.body)).not.toContain(AI_ENV.CLOUDFLARE_ACCOUNT_ID);
    });

    it('answers in Arabic and continues the conversation', async () => {
      const auth = await newCustomer();
      cloudflareReplies((c) => ({
        answer: 'أنصحكِ بأحمر الشفاه المخملي بدرجة نود وردي.',
        recommendations: [{ ref: c['أحمر شفاه مخملي مطفي'].ref, optionRef: c['أحمر شفاه مخملي مطفي'].options![0].ref, reason: 'لون طبيعي' }],
        followUpQuestion: 'هل تفضّلين لمسة مطفية أم لامعة؟',
      }));
      const first = await post('chat', auth).set('Accept-Language', 'ar').send({ message: 'أبغى أحمر شفاه ناعم لحفلة الليلة' }).expect(200);
      expect(first.body.data).toMatchObject({
        language: 'ar',
        recommendations: [{ productId: IDS.lipstick, variantId: IDS.roseNude, product: { name: 'أحمر شفاه مخملي مطفي' } }],
      });

      cloudflareReplies(() => ({ answer: 'نعم، هذا اللون مطفي.', recommendations: [] }));
      await post('chat', auth).send({ message: 'هل هو مطفي؟', conversationId: first.body.data.conversationId }).expect(200);
      const history = JSON.parse(fetchMock.mock.calls[1][1].body).messages;
      expect(history.map((m: { role: string }) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
      expect(Object.keys(shownRefs())).toEqual(['أحمر شفاه مخملي مطفي']);
    });
  });

  describe('recommendations', () => {
    it('returns real catalogue products for the requested types', async () => {
      cloudflareReplies((c) => ({
        answer: 'Glow Blush suits a natural look.',
        recommendations: [{ ref: c['Glow Blush'].ref, optionRef: c['Glow Blush'].options![0].ref, reason: 'Satin finish' }],
      }));
      const res = await post('recommendations', await newCustomer())
        .send({ goal: 'natural makeup', skinTone: 'LIGHT', productTypes: ['FOUNDATION', 'BLUSH'], language: 'en' })
        .expect(200);
      expect(res.body.data).toMatchObject({ conversationId: null, recommendations: [{ productId: IDS.blush, variantId: IDS.peach }] });
      expect(Object.keys(shownRefs())).toEqual(['Glow Blush']); // the only foundation is out of stock
    });

    it('answers without calling Cloudflare when no available product matches', async () => {
      const res = await post('recommendations', await newCustomer()).send({ goal: 'foundation', productTypes: ['FOUNDATION'], language: 'en' }).expect(200);
      expect(res.body.data.recommendations).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('Cloudflare failures', () => {
    it('maps quota exhaustion, timeouts and invalid JSON to friendly 503s without provider details', async () => {
      const auth = await newCustomer();
      fetchMock.mockResolvedValueOnce(completion('I think you should buy lipstick'));
      const invalid = await post('chat', auth).send({ message: 'lipstick?' }).expect(503);
      expect(invalid.body).toMatchObject({ success: false, errors: { code: 'AI_INVALID_RESPONSE', browseCatalog: true } });

      fetchMock.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
      const timeout = await post('chat', auth).send({ message: 'lipstick?' }).expect(503);
      expect(timeout.body.errors.code).toBe('AI_TIMEOUT');

      fetchMock.mockResolvedValueOnce(cfError(429, 4006, 'you have used up your daily free allocation of 10,000 neurons'));
      const quota = await post('chat', await newCustomer()).send({ message: 'lipstick?' }).expect(503);
      expect(quota.body.errors.code).toBe('AI_QUOTA_EXHAUSTED');
      expect(JSON.stringify(quota.body)).not.toMatch(/neurons|4006|allocation/);

      // Paused until the quota resets: no further Cloudflare calls.
      const again = await post('recommendations', await newCustomer()).send({ goal: 'blush', language: 'en' }).expect(503);
      expect(again.body.errors.code).toBe('AI_QUOTA_EXHAUSTED');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      await app.get(CacheService).del('ai:quota-exhausted');
    });
  });

  describe('rate limiting', () => {
    it('limits each customer separately and returns 429 with Retry-After', async () => {
      const auth = await newCustomer();
      fetchMock.mockImplementation(async () => completion({ answer: 'ok', recommendations: [] }));
      for (let i = 0; i < 3; i++) await post('chat', auth).send({ message: 'hello' }).expect(200);
      const limited = await post('chat', auth).set('Accept-Language', 'en').send({ message: 'hello' }).expect(429);
      expect(limited.body).toMatchObject({ success: false, errors: { code: 'AI_RATE_LIMITED' } });
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(fetchMock).toHaveBeenCalledTimes(3);

      await post('chat', await newCustomer()).send({ message: 'hello' }).expect(200);
    });
  });

  describe('AI disabled', () => {
    it('returns AI_DISABLED and still requires authentication', async () => {
      const disabled = await createApp({ CLOUDFLARE_AI_ENABLED: 'false' });
      try {
        const api = () => request(disabled.app.getHttpServer());
        await api().post('/api/v1/ai-assistant/chat').send({ message: 'hi' }).expect(401);
        const auth = `Bearer ${await disabled.jwt.signAsync({ sub: 'cust-x', typ: 'customer', email: 'x@shely.test' }, { audience: JWT_AUDIENCE.customer })}`;
        const res = await api().post('/api/v1/ai-assistant/chat').set('Authorization', auth).set('Accept-Language', 'ar').send({ message: 'مرحبا' }).expect(503);
        expect(res.body).toMatchObject({ success: false, statusCode: 503, errors: { code: 'AI_DISABLED', browseCatalog: true } });
        expect(res.body.message).toContain('كتالوج SHELY');
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        await disabled.app.close();
      }
    });

    it('falls back to catalogue recommendations when fallback is enabled', async () => {
      const fallbackApp = await createApp({ CLOUDFLARE_AI_ENABLED: 'false', CLOUDFLARE_AI_FALLBACK: 'true' });
      try {
        const api = () => request(fallbackApp.app.getHttpServer());
        const auth = `Bearer ${await fallbackApp.jwt.signAsync({ sub: 'cust-x', typ: 'customer', email: 'x@shely.test' }, { audience: JWT_AUDIENCE.customer })}`;
        const res = await api().post('/api/v1/ai-assistant/chat').set('Authorization', auth).set('Accept-Language', 'ar').send({ message: 'أريد روج' }).expect(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.language).toBe('ar');
        expect(res.body.data.recommendations.length).toBeGreaterThan(0);
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        await fallbackApp.app.close();
      }
    });
  });

  describe('cart analysis and comparisons', () => {
    it('loads live customer cart rows, excludes cart items from cross-sells, and supports product comparisons', async () => {
      const prisma = prismaMock();
      const rows = await prisma.product.findMany({ where: { productType: { in: ['LIPSTICK'] } } });
      const lipstick = rows[0];
      const cartRow = {
        id: 'cart-row-1',
        customerId: 'cust-cart',
        productId: lipstick.id,
        variantId: lipstick.variants[0].id,
        quantity: 1,
        product: { ...lipstick, deletedAt: null, status: 'ACTIVE', category: { ...lipstick.category, isActive: true } },
        variant: { ...lipstick.variants[0], isActive: true },
      };

      const cartApp = await createApp({ ...AI_ENV }, [cartRow]);
      try {
        const api = () => request(cartApp.app.getHttpServer());
        const auth = `Bearer ${await cartApp.jwt.signAsync({ sub: 'cust-cart', typ: 'customer', email: 'cart@shely.test' }, { audience: JWT_AUDIENCE.customer })}`;

        cloudflareReplies((c) => ({
          answer: 'Since Velvet Matte Lipstick is in your cart, Glow Blush pairs nicely with it.',
          recommendations: [{ ref: c['Glow Blush'].ref, optionRef: c['Glow Blush'].options![0].ref, reason: 'Matching cheek flush' }],
          followUpQuestion: null,
        }));
        const cartRes = await api().post('/api/v1/ai-assistant/chat').set('Authorization', auth).send({ message: 'Analyze my cart please', language: 'en' }).expect(200);
        expect(cartRes.body.data.recommendations.map((r: { productId: string }) => r.productId)).toEqual([IDS.blush]);

        const cartSystem: string = JSON.parse(fetchMock.mock.calls.at(-1)![1].body).messages[0].content;
        expect(cartSystem).toContain('CART_SUMMARY: 1 item(s), subtotal 89.00 YER');
        expect(shownRefs()['Velvet Matte Lipstick']).toBeUndefined();

        cloudflareReplies((c) => ({
          answer: '• Velvet Matte Lipstick: 89.00 YER (MATTE)\n• Glow Blush: 65.00 YER (SATIN)',
          recommendations: [
            { ref: c['Velvet Matte Lipstick'].ref, reason: 'In cart already' },
            { ref: c['Glow Blush'].ref, reason: 'Complementary blush' },
          ],
          followUpQuestion: null,
        }));
        const cmpRes = await api()
          .post('/api/v1/ai-assistant/chat')
          .set('Authorization', auth)
          .send({ message: 'Compare Velvet Matte Lipstick vs Glow Blush', language: 'en' })
          .expect(200);
        expect(cmpRes.body.data.answer).toContain('89.00 YER');
        expect(cmpRes.body.data.answer).toContain('65.00 YER');
        expect(cmpRes.body.data.recommendations.map((r: { productId: string }) => r.productId)).toEqual([IDS.blush]);
      } finally {
        await cartApp.app.close();
      }
    });
  });

  describe('Google Gemini primary and Cloudflare failover', () => {
    it('routes /chat through Gemini with x-goog-api-key and fails over to Cloudflare on 503', async () => {
      const geminiApp = await createApp({
        ...AI_ENV,
        GEMINI_AI_ENABLED: 'true',
        GEMINI_API_KEY: 'gemini-integration-secret',
        GEMINI_AI_MODEL: 'gemini-flash-lite-latest',
      });
      try {
        const api = () => request(geminiApp.app.getHttpServer());
        const auth = `Bearer ${await geminiApp.jwt.signAsync({ sub: 'cust-gem', typ: 'customer', email: 'gem@shely.test' }, { audience: JWT_AUDIENCE.customer })}`;

        fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
          const payload = JSON.parse(init.body as string);
          const system: string = payload.systemInstruction.parts[0].text;
          const lines = system.slice(system.indexOf('<candidate_products>') + 20, system.indexOf('</candidate_products>')).trim().split('\n');
          const c = Object.fromEntries(lines.filter((l) => l.startsWith('{')).map((l) => [JSON.parse(l).name, JSON.parse(l)]));
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      { text: 'internal thought', thought: true },
                      {
                        text: JSON.stringify({
                          answer: 'Glow Blush fits your 80 YER budget cleanly.',
                          recommendations: [{ ref: c['Glow Blush'].ref, optionRef: c['Glow Blush'].options![0].ref, reason: 'Under budget at 65 YER' }],
                          followUpQuestion: null,
                        }),
                      },
                    ],
                  },
                  finishReason: 'STOP',
                },
              ],
              usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 40 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        });

        const gemRes = await api().post('/api/v1/ai-assistant/chat').set('Authorization', auth).send({ message: 'makeup under 80 YER', language: 'en' }).expect(200);
        expect(gemRes.body.data.recommendations[0]).toMatchObject({ productId: IDS.blush, variantId: IDS.peach });
        expect(JSON.stringify(gemRes.body)).not.toContain('gemini-integration-secret');
        const [gemUrl, gemInit] = fetchMock.mock.calls[0];
        expect(gemUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent');
        expect((gemInit.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-integration-secret');

        // Fail over cleanly to Cloudflare when Gemini returns 503 on both attempts.
        fetchMock
          .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'busy' } }), { status: 503 }))
          .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'busy' } }), { status: 503 }))
          .mockImplementationOnce(async (_url: string, init: RequestInit) => {
            const system: string = JSON.parse(init.body as string).messages[0].content;
            const lines = system.slice(system.indexOf('<candidate_products>') + 20, system.indexOf('</candidate_products>')).trim().split('\n');
            const c = Object.fromEntries(lines.filter((l) => l.startsWith('{')).map((l) => [JSON.parse(l).name, JSON.parse(l)]));
            return completion({
              answer: 'Served by Cloudflare backup: Glow Blush.',
              recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Satin glow' }],
              followUpQuestion: null,
            });
          });

        const cfFailoverRes = await api().post('/api/v1/ai-assistant/chat').set('Authorization', auth).send({ message: 'blush please', language: 'en' }).expect(200);
        expect(cfFailoverRes.body.data.answer).toContain('Served by Cloudflare backup');
        expect(fetchMock.mock.calls.at(-1)![0]).toContain('api.cloudflare.com');

        // Gemini multi-round tool calling over HTTP /chat (zero PII, preserves thoughtSignature, no Cloudflare fallback).
        fetchMock
          .mockReset()
          .mockResolvedValueOnce(
            new Response(
              JSON.stringify({
                candidates: [
                  {
                    content: {
                      role: 'model',
                      parts: [
                        { thought: true, thoughtSignature: 'sig-http-1' },
                        { functionCall: { name: 'get_anonymized_cart_details', args: {} } },
                        { functionCall: { name: 'search_store_products', args: { query: 'Hydra Cream' } } },
                      ],
                    },
                  },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          )
          .mockImplementationOnce(async (_url, init) => {
            const payload = JSON.parse(String(init?.body)) as {
              contents: Array<{
                role: string;
                parts: Array<{
                  thoughtSignature?: string;
                  functionResponse?: { name: string; response: { result: Record<string, unknown> } };
                }>;
              }>;
            };
            const modelTurn = payload.contents.find((c) => c.role === 'model');
            expect(modelTurn?.parts[0]?.thoughtSignature).toBe('sig-http-1');

            const fnParts = payload.contents[payload.contents.length - 1]?.parts ?? [];
            const cartFn = fnParts.find((p) => p.functionResponse?.name === 'get_anonymized_cart_details');
            const searchFn = fnParts.find((p) => p.functionResponse?.name === 'search_store_products');
            expect(cartFn).toBeDefined();
            expect(searchFn).toBeDefined();
            expect(JSON.stringify(cartFn!.functionResponse!.response.result)).not.toMatch(/customerId|email|phone|address/i);

            const products = (searchFn!.functionResponse!.response.result.products ?? []) as Array<{
              ref: string;
              name: string;
            }>;
            expect(products.length).toBeGreaterThan(0);

            return new Response(
              JSON.stringify({
                candidates: [
                  {
                    content: {
                      role: 'model',
                      parts: [
                        {
                          text: JSON.stringify({
                            answer: `Checked your cart and found ${products[0].name} for sara@example.com [email].`,
                            recommendations: [{ ref: products[0].ref, reason: 'Found by tool for sara@example.com [phone]' }],
                          }),
                        },
                      ],
                    },
                  },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          });

        const toolChatRes = await api()
          .post('/api/v1/ai-assistant/chat')
          .set('Authorization', auth)
          .send({ message: 'What is in my cart? My email is sara@example.com, find Hydra Cream', language: 'en' })
          .expect(200);

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls.every(([url]) => String(url).includes('generativelanguage.googleapis.com'))).toBe(true);
        expect(toolChatRes.body.data.answer).not.toMatch(/sara@example\.com|\[email\]/);
        expect(toolChatRes.body.data.recommendations.length).toBeGreaterThan(0);
        expect(toolChatRes.body.data.recommendations[0].reason).not.toMatch(/sara@example\.com|\[phone\]/);
      } finally {
        await geminiApp.app.close();
      }
    });
  });
});
