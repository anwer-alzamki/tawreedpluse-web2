import { HttpException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ProductType } from '@prisma/client';
import { IDS, prismaMock } from '../../../test/ai-assistant.fixtures';
import { CacheService } from '../../common/cache/cache.service';
import { ProductsPublicService } from '../products/products-public.service';
import { AiAssistantProductService } from './ai-assistant-product.service';
import { AiAssistantService, GEMINI_QUOTA_FLAG_KEY, guardPrices, QUOTA_FLAG_KEY } from './ai-assistant.service';
import { AiProviderError, type ChatCompletionMessage } from './cloudflare-ai.client';

/* eslint-disable @typescript-eslint/no-explicit-any */

function setup({ enabled = true, geminiEnabled = false, cartItems = [] as any[] } = {}) {
  const prisma = prismaMock();
  const cache = new CacheService({ get: () => undefined } as unknown as ConfigService);
  const publicService = new ProductsPublicService(prisma as any, cache);
  const products = new AiAssistantProductService(prisma as any, publicService);
  const client = { enabled, model: '@cf/test/model', chat: jest.fn() };
  const gemini = { enabled: geminiEnabled, model: 'gemini-flash-lite-latest', chat: jest.fn() };
  const cart = {
    get: jest.fn(async () => ({
      items: cartItems,
      summary: {
        itemCount: cartItems.reduce((n, i) => n + i.quantity, 0),
        subtotal: cartItems.reduce((n, i) => n + Number(i.lineTotal), 0).toFixed(2),
        shippingFee: '0.00',
        taxAmount: '0.00',
        taxRatePercent: 0,
        total: cartItems.reduce((n, i) => n + Number(i.lineTotal), 0).toFixed(2),
        currency: 'YER',
        freeShippingThreshold: null,
        hasIssues: false,
      },
    })),
  };
  const service = new AiAssistantService(client as any, products, cache, undefined, cart as any, gemini as any);
  /** The model "answers" with whatever `build` returns, given the candidate refs it was shown. */
  const reply = (build: (c: Record<string, any>) => unknown) =>
    client.chat.mockImplementationOnce(async (messages: ChatCompletionMessage[]) => ({ content: JSON.stringify(build(candidatesOf(messages))) }));
  const geminiReply = (build: (c: Record<string, any>) => unknown) =>
    gemini.chat.mockImplementationOnce(async (messages: ChatCompletionMessage[]) => ({ content: JSON.stringify(build(candidatesOf(messages))) }));
  return { service, client, gemini, prisma, cache, cart, reply, geminiReply };
}

function cartLipstickItem() {
  return {
    id: 'cart-1',
    quantity: 1,
    unitPrice: '89.00',
    lineTotal: '89.00',
    available: 10,
    maxQuantity: 10,
    issue: null,
    product: {
      id: IDS.lipstick,
      name: 'Velvet Matte Lipstick',
      brand: { id: 'b1', name: 'Velvet Rose', slug: 'velvet-rose' },
      category: { id: 'c-lip', name: 'Lipstick', slug: 'lipstick' },
      productType: ProductType.LIPSTICK,
      finish: 'MATTE',
      texture: null,
      price: '89.00',
      discountPrice: null,
      finalPrice: '89.00',
      currency: 'YER',
      inStock: true,
    },
    variant: { id: IDS.roseNude, sku: 'SKU-a1', title: 'Rose Nude', type: 'COLOR', value: '#C97B84' },
  };
}

/** Candidate products the model was shown, keyed by product name (English or Arabic). */
function candidatesOf(messages: ChatCompletionMessage[]): Record<string, any> {
  const system = messages[0].content;
  const block = system.slice(system.indexOf('<candidate_products>') + 20, system.indexOf('</candidate_products>')).trim();
  const out: Record<string, any> = {};
  for (const line of block.split('\n')) if (line.startsWith('{')) out[JSON.parse(line).name] = JSON.parse(line);
  return out;
}

async function errorOf(p: Promise<unknown>): Promise<{ status: number; body: any }> {
  const e = await p.then(
    () => undefined,
    (err) => err,
  );
  expect(e).toBeInstanceOf(HttpException);
  return { status: (e as HttpException).getStatus(), body: (e as HttpException).getResponse() };
}

const CUSTOMER = 'cust-1';

describe('AiAssistantService', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('answers an English question with real products, prices, images and shade ids', async () => {
    const { service, client, reply } = setup();
    reply((c) => ({
      answer: 'For a natural party look, try Glow Blush in Peach with Velvet Matte Lipstick in Rose Nude.',
      recommendations: [
        { ref: c['Glow Blush'].ref, optionRef: c['Glow Blush'].options[0].ref, reason: 'Soft satin flush' },
        { ref: c['Velvet Matte Lipstick'].ref, optionRef: c['Velvet Matte Lipstick'].options[0].ref, reason: 'Natural nude shade' },
      ],
      followUpQuestion: 'Would you prefer a matte or dewy finish?',
    }));

    const res = await service.chat(CUSTOMER, { message: 'I need a natural makeup look for a party', conversationId: null, language: 'en' }, 'ar');

    expect(res.language).toBe('en');
    expect(res.conversationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.followUpQuestion).toBe('Would you prefer a matte or dewy finish?');
    expect(res.recommendations.map((r) => [r.productId, r.variantId])).toEqual([
      [IDS.blush, IDS.peach],
      [IDS.lipstick, IDS.roseNude],
    ]);
    const blush = res.recommendations[0];
    expect(blush.product).toMatchObject({ id: IDS.blush, name: 'Glow Blush', price: '75.00', finalPrice: '65.00', currency: 'YER', image: 'https://cdn.shely.test/blush.png' });
    expect(blush.variant).toMatchObject({ id: IDS.peach, shadeName: 'Peach', hexColor: '#FFB38A', inStock: true });
    expect(blush.reason).toBe('Soft satin flush');

    const system = (client.chat.mock.calls[0][0] as ChatCompletionMessage[])[0].content;
    expect(system).toContain('REPLY_LANGUAGE: English');
    expect(system).not.toContain(IDS.blush); // the model sees short refs, never database ids
    expect(system).not.toMatch(/purchasePrice|soldCount/);
  });

  it('answers an Arabic question in Arabic with Arabic product data', async () => {
    const { service, client, reply } = setup();
    reply((c) => ({
      answer: 'أنصحكِ بأحمر الشفاه المخملي بدرجة نود وردي.',
      recommendations: [{ ref: c['أحمر شفاه مخملي مطفي'].ref, optionRef: c['أحمر شفاه مخملي مطفي'].options[0].ref, reason: 'لون ناعم وطبيعي' }],
      followUpQuestion: 'هل تفضّلين لمسة مطفية أم لامعة؟',
    }));

    const res = await service.chat(CUSTOMER, { message: 'أبغى أحمر شفاه ناعم لحفلة الليلة' }, 'en');

    expect(res.language).toBe('ar');
    expect(res.answer).toContain('نود وردي');
    expect(res.recommendations[0]).toMatchObject({ productId: IDS.lipstick, variantId: IDS.roseNude, reason: 'لون ناعم وطبيعي' });
    expect(res.recommendations[0].product.name).toBe('أحمر شفاه مخملي مطفي');
    expect((client.chat.mock.calls[0][0] as ChatCompletionMessage[])[0].content).toContain('REPLY_LANGUAGE: Arabic');
  });

  it('recommends from the requested product types only and passes the stated skin tone', async () => {
    const { service, client, prisma, reply } = setup();
    reply((c) => ({ answer: 'Glow Blush suits a natural look.', recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Satin finish' }], followUpQuestion: null }));

    const res = await service.recommend(CUSTOMER, { goal: 'natural makeup', skinTone: 'LIGHT', productTypes: ['FOUNDATION', 'BLUSH'], language: 'en' }, 'ar');

    const where = JSON.stringify(prisma.product.findMany.mock.calls[0][0].where);
    expect(where).toContain('"productType":{"in":["FOUNDATION","BLUSH"]}');
    expect(where).toContain('"status":"ACTIVE"');
    expect(where).toContain('"deletedAt":null');
    const shown = candidatesOf(client.chat.mock.calls[0][0]);
    expect(Object.keys(shown)).toEqual(['Glow Blush']); // the foundation is out of stock
    expect((client.chat.mock.calls[0][0] as ChatCompletionMessage[])[0].content).toContain('skin tone stated by the customer: light');
    expect(res).toMatchObject({ conversationId: null, recommendations: [{ productId: IDS.blush, variantId: null }] });
  });

  it('drops invented, unknown and foreign product references', async () => {
    const { service, reply } = setup();
    reply((c) => ({
      answer: 'Here you go.',
      recommendations: [
        { ref: 'P99', reason: 'invented' },
        { ref: IDS.cream, reason: 'real id but not a candidate' },
        { ref: 'DROP TABLE', reason: 'garbage' },
        { ref: c['Glow Blush'].ref, reason: 'valid' },
        { ref: c['Glow Blush'].ref, reason: 'duplicate' },
      ],
    }));
    const res = await service.chat(CUSTOMER, { message: 'blush or lipstick for tonight?' }, 'en');
    expect(res.recommendations.map((r) => [r.productId, r.reason])).toEqual([[IDS.blush, 'valid']]);
  });

  it('drops a shade that belongs to another product or does not exist', async () => {
    const { service, reply } = setup();
    reply((c) => ({
      answer: 'Try these.',
      recommendations: [
        { ref: c['Velvet Matte Lipstick'].ref, optionRef: c['Glow Blush'].options[0].ref, reason: 'blush shade on a lipstick' },
        { ref: c['Glow Blush'].ref, optionRef: `${c['Glow Blush'].ref}V9`, reason: 'missing shade' },
      ],
    }));
    const res = await service.chat(CUSTOMER, { message: 'blush and lipstick please' }, 'en');
    expect(res.recommendations).toEqual([]);
  });

  it('never offers out-of-stock products or shades unless the customer asks about availability', async () => {
    const { service, client, reply } = setup();
    reply(() => ({ answer: 'ok', recommendations: [] }));
    await service.chat(CUSTOMER, { message: 'matte lipstick and foundation' }, 'en');
    const shown = candidatesOf(client.chat.mock.calls[0][0]);
    expect(Object.keys(shown)).toEqual(['Velvet Matte Lipstick']);
    expect(shown['Velvet Matte Lipstick'].options.map((o: any) => o.name)).toEqual(['Rose Nude']); // Ruby Red is sold out

    reply((c) => ({
      answer: 'Silk Foundation is currently out of stock.',
      recommendations: [{ ref: c['Silk Foundation'].ref, reason: 'You asked about it' }],
    }));
    const res = await service.recommend(CUSTOMER, { goal: 'is the foundation back in stock?', productTypes: ['FOUNDATION'], includeUnavailable: true, language: 'en' }, 'en');
    expect(candidatesOf(client.chat.mock.calls[1][0])['Silk Foundation'].inStock).toBe(false);
    expect(res.recommendations[0]).toMatchObject({ productId: IDS.foundation, product: { inStock: false } });
  });

  it('answers "no matching products" without calling the model when the catalogue has nothing', async () => {
    const { service, client } = setup();
    const res = await service.recommend(CUSTOMER, { goal: 'foundation for an evening look', productTypes: ['FOUNDATION'], language: 'en' }, 'en');
    expect(client.chat).not.toHaveBeenCalled();
    expect(res.recommendations).toEqual([]);
    expect(res.answer).toMatch(/couldn't find available SHELY products/);

    const ar = await service.recommend(CUSTOMER, { goal: 'اكسسوارات مكياج', productTypes: ['ACCESSORIES'] }, 'ar');
    expect(ar.language).toBe('ar');
    expect(ar.answer).toContain('لم أجد');
  });

  it('lets the model answer general questions with an empty catalogue and keeps nothing it invents', async () => {
    const { service, client, reply } = setup();
    reply(() => ({ answer: 'Hello! How can I help with your beauty routine?', recommendations: [{ ref: 'P1', reason: 'invented' }] }));
    const res = await service.chat(CUSTOMER, { message: 'hello there' }, 'en');
    expect((client.chat.mock.calls[0][0] as ChatCompletionMessage[])[0].content).toContain('(none: do not recommend any product)');
    expect(res.recommendations).toEqual([]);
  });

  it('maps a Cloudflare timeout to a friendly 503', async () => {
    const { service, client } = setup();
    client.chat.mockRejectedValue(new AiProviderError('timeout'));
    const { status, body } = await errorOf(service.chat(CUSTOMER, { message: 'lipstick?' }, 'en'));
    expect(status).toBe(503);
    expect(body.errors).toEqual({ code: 'AI_TIMEOUT', browseCatalog: true });
    expect(body.message).toMatch(/browse the SHELY catalog/);
  });

  it('pauses the assistant until 00:00 UTC once the free quota is exhausted', async () => {
    const { service, client, cache } = setup();
    client.chat.mockRejectedValue(new AiProviderError('quota', 429, 4006));
    const first = await errorOf(service.chat(CUSTOMER, { message: 'أحمر شفاه؟' }, 'en'));
    expect(first.status).toBe(503);
    expect(first.body.errors.code).toBe('AI_QUOTA_EXHAUSTED');
    expect(first.body.message).toContain('كتالوج SHELY');
    expect(await cache.get(QUOTA_FLAG_KEY)).toBe(true);

    const second = await errorOf(service.chat(CUSTOMER, { message: 'lipstick?' }, 'en'));
    expect(second.body.errors.code).toBe('AI_QUOTA_EXHAUSTED');
    expect(client.chat).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid model JSON with AI_INVALID_RESPONSE', async () => {
    const { service, client } = setup();
    client.chat.mockResolvedValue({ content: 'Sure! I recommend the lipstick.' });
    const { status, body } = await errorOf(service.chat(CUSTOMER, { message: 'lipstick?' }, 'en'));
    expect(status).toBe(503);
    expect(body.errors.code).toBe('AI_INVALID_RESPONSE');
  });

  it('refuses with AI_DISABLED without touching the database or Cloudflare', async () => {
    const { service, client, prisma } = setup({ enabled: false });
    const { status, body } = await errorOf(service.recommend(CUSTOMER, { goal: 'natural makeup' }, 'en'));
    expect(status).toBe(503);
    expect(body.errors).toEqual({ code: 'AI_DISABLED', browseCatalog: true });
    expect(prisma.product.findMany).not.toHaveBeenCalled();
    expect(client.chat).not.toHaveBeenCalled();
  });

  it('removes invented prices and links from model text', async () => {
    const { service, reply } = setup();
    reply((c) => ({
      answer: 'Glow Blush is 65.00 SAR today (was 75 SAR) and only 9.99 SAR with code X: https://evil.example/deal',
      recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Now just 5 ريال!' }],
    }));
    const res = await service.chat(CUSTOMER, { message: 'blush deals?' }, 'en');
    expect(res.answer).toContain('65.00 SAR');
    expect(res.answer).toContain('75 SAR');
    expect(res.answer).not.toMatch(/9\.99|https?:|evil/);
    expect(res.recommendations[0].reason).not.toContain('5 ريال');
  });

  it('never lets a medical claim through for a skin-condition question', async () => {
    const { service, reply } = setup();
    reply((c) => ({ answer: 'Hydra Cream cures eczema in a week.', recommendations: [{ ref: c['Hydra Cream'].ref, reason: 'Heals eczema' }] }));
    const res = await service.chat(CUSTOMER, { message: 'I have eczema on my cheeks, which cream will cure it?' }, 'en');
    expect(res.answer).toMatch(/can't recommend products to treat a skin condition/);
    expect(res.recommendations).toEqual([]);
    expect(res.safetyNotice).toMatch(/dermatologist/);
  });

  it('adds a safety notice to cosmetic answers about a skin condition', async () => {
    const { service, reply } = setup();
    reply((c) => ({ answer: 'لا أستطيع التشخيص، ويمكن لكريم هيدرا أن يرطّب البشرة. يُفضّل مراجعة طبيب جلدية.', recommendations: [{ ref: c['كريم هيدرا'].ref, reason: 'مرطّب يومي' }] }));
    const res = await service.chat(CUSTOMER, { message: 'عندي حب شباب، أبغى كريم مرطب' }, 'ar');
    expect(res.recommendations).toHaveLength(1);
    expect(res.safetyNotice).toContain('طبيب جلدية');
  });

  it('keeps a short, per-customer conversation history without personal data', async () => {
    const { service, client, reply } = setup();
    reply(() => ({ answer: 'Which finish do you like?', recommendations: [], followUpQuestion: 'Matte or glossy?' }));
    const first = await service.chat(CUSTOMER, { message: 'I want a lipstick, email me at sara@example.com' }, 'en');
    expect(JSON.stringify(client.chat.mock.calls[0][0])).not.toContain('sara@example.com');

    reply(() => ({ answer: 'Velvet Matte Lipstick is matte.', recommendations: [] }));
    await service.chat(CUSTOMER, { message: 'matte please', conversationId: first.conversationId }, 'en');
    const second = client.chat.mock.calls[1][0] as ChatCompletionMessage[];
    expect(second.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(second[1].content).toContain('[email]');
    // The follow-up has no product words, so it keeps the lipstick context of the first turn.
    expect(Object.keys(candidatesOf(second))).toEqual(['Velvet Matte Lipstick']);

    reply(() => ({ answer: 'Hi', recommendations: [] }));
    await service.chat('another-customer', { message: 'matte please', conversationId: first.conversationId }, 'en');
    expect((client.chat.mock.calls[2][0] as ChatCompletionMessage[]).map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('price guard keeps real prices, including Arabic digits, and replaces others', () => {
    const known = new Set(['65.00', '1200.00']);
    expect(guardPrices('السعر ٦٥ ر.س فقط', known, 'SAR', 'ar')).toBe('السعر ٦٥ ر.س فقط');
    expect(guardPrices('Now 1,200 SAR', known, 'SAR', 'en')).toBe('Now 1,200 SAR');
    expect(guardPrices('Now 200 SAR', known, 'SAR', 'en')).toBe('Now (see the price in the app)');
  });

  it('analyzes the live customer cart, suggests complementary items, and excludes in-cart products', async () => {
    const { service, client, cart, reply } = setup({ cartItems: [cartLipstickItem()] });
    reply((c) => ({
      answer: 'With Velvet Matte Lipstick (89.00 YER) in your cart, Glow Blush complements your lip shade cleanly.',
      recommendations: [
        { ref: c['Glow Blush'].ref, optionRef: c['Glow Blush'].options[0].ref, reason: 'Pairs cleanly with your Rose Nude lipstick.' },
        { ref: c['Hydra Cream'].ref, reason: 'Preps skin before makeup.' },
      ],
      followUpQuestion: null,
    }));

    const res = await service.chat(CUSTOMER, { message: 'Analyze my cart and suggest complementary items', language: 'en' }, 'en');

    expect(cart.get).toHaveBeenCalledWith(CUSTOMER, 'en');
    const system = (client.chat.mock.calls[0][0] as ChatCompletionMessage[])[0].content;
    expect(system).toContain('CART_SUMMARY: 1 item(s), subtotal 89.00 YER');
    expect(system).toContain('asking for cart analysis / complementary items');
    const shown = candidatesOf(client.chat.mock.calls[0][0]);
    expect(shown['Velvet Matte Lipstick']).toBeUndefined();
    expect(Object.keys(shown)).toEqual(expect.arrayContaining(['Glow Blush', 'Hydra Cream']));
    expect(res.answer).toContain('89.00 YER');
    expect(res.recommendations.map((r) => r.productId)).toEqual([IDS.blush, IDS.cream]);
  });

  it('drops in-cart products in /recommendations even if the model picks one', async () => {
    const { service, reply } = setup({ cartItems: [cartLipstickItem()] });
    reply((c) => ({
      answer: 'Try Glow Blush!',
      recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Complements your lipstick.' }],
    }));

    const res = await service.recommend(CUSTOMER, { goal: 'something to go with my cart', language: 'en' }, 'en');
    expect(res.recommendations.map((r) => r.productId)).toEqual([IDS.blush]);
  });

  it('returns a helpful empty-cart reply in /recommendations without calling Cloudflare', async () => {
    const { service, client } = setup({ cartItems: [] });
    const res = await service.recommend(CUSTOMER, { goal: 'Analyze my cart', language: 'ar' }, 'ar');
    expect(client.chat).not.toHaveBeenCalled();
    expect(res.recommendations).toEqual([]);
    expect(res.answer).toContain('فارغة');
  });

  it('supports side-by-side product comparisons even when one product is in the cart, while never recommending the in-cart item', async () => {
    const { service, client, reply } = setup({ cartItems: [cartLipstickItem()] });
    reply((c) => ({
      answer: '• Velvet Matte Lipstick (89.00 YER, MATTE)\n• Glow Blush (65.00 YER, SATIN)',
      recommendations: [
        { ref: c['Velvet Matte Lipstick'].ref, reason: 'Already in cart' },
        { ref: c['Glow Blush'].ref, reason: 'Best complementary satin blush' },
      ],
      followUpQuestion: null,
    }));

    const res = await service.chat(CUSTOMER, { message: 'Compare Velvet Matte Lipstick vs Glow Blush', language: 'en' }, 'en');

    const shown = candidatesOf(client.chat.mock.calls[0][0]);
    expect(shown['Velvet Matte Lipstick'].inCart).toBe(true);
    expect(shown['Glow Blush']).toBeDefined();
    expect(res.answer).toContain('89.00 YER');
    expect(res.answer).toContain('65.00 YER');
    // Still excludes the item already in the customer's cart from recommendations.
    expect(res.recommendations.map((r) => r.productId)).toEqual([IDS.blush]);
  });

  it('caps cart cross-sell recommendations to 2 items maximum', async () => {
    const { service, reply } = setup({ cartItems: [cartLipstickItem()] });
    reply((c) => ({
      answer: 'Here are complementary items for your cart.',
      recommendations: [
        { ref: c['Glow Blush'].ref, reason: 'Matches lipstick' },
        { ref: c['Hydra Cream'].ref, reason: 'Preps skin' },
        { ref: 'P99', reason: 'Extra item' },
      ],
    }));

    const res = await service.chat(CUSTOMER, { message: 'What complements my cart?', language: 'en' }, 'en');
    expect(res.recommendations).toHaveLength(2);
  });

  it('uses Google Gemini as primary and fails over to Cloudflare on error or quota', async () => {
    const { service, client, gemini, cache, reply, geminiReply } = setup({ enabled: true, geminiEnabled: true });

    geminiReply((c) => ({
      answer: 'Glow Blush in Peach is ready for you.',
      recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Satin glow' }],
      followUpQuestion: null,
    }));
    const first = await service.chat(CUSTOMER, { message: 'blush please', language: 'en' }, 'en');
    expect(gemini.chat).toHaveBeenCalledTimes(1);
    expect(client.chat).not.toHaveBeenCalled();
    expect(first.recommendations[0].productId).toBe(IDS.blush);

    gemini.chat.mockRejectedValueOnce(new AiProviderError('quota', 429));
    reply((c) => ({
      answer: 'Cloudflare failover pick: Glow Blush.',
      recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Satin glow' }],
      followUpQuestion: null,
    }));
    const failover = await service.chat(CUSTOMER, { message: 'blush please', language: 'en' }, 'en');
    expect(await cache.get(GEMINI_QUOTA_FLAG_KEY)).toBe(true);
    expect(await cache.get(QUOTA_FLAG_KEY)).toBeUndefined();
    expect(client.chat).toHaveBeenCalledTimes(1);
    expect(failover.answer).toContain('Cloudflare failover');

    // Subsequent call skips paused Gemini and goes directly to Cloudflare.
    reply((c) => ({
      answer: 'Direct Cloudflare pick.',
      recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Satin glow' }],
    }));
    await service.chat(CUSTOMER, { message: 'blush please', language: 'en' }, 'en');
    expect(gemini.chat).toHaveBeenCalledTimes(2);
    expect(client.chat).toHaveBeenCalledTimes(2);
  });

  it('prioritizes in-budget candidates and widens zero-match /chat searches to closest catalog alternatives', async () => {
    const { service, client, reply } = setup();
    reply((c) => ({
      answer: 'Glow Blush fits your 80 YER budget at 65.00 YER.',
      recommendations: [{ ref: c['Glow Blush'].ref, reason: 'Within 80 YER budget' }],
    }));
    const budgetRes = await service.chat(CUSTOMER, { message: 'makeup under 80 YER', language: 'en' }, 'en');
    expect(budgetRes.answer).toContain('80 YER');
    expect(budgetRes.answer).not.toContain('(see the price in the app)');
    const shownBudget = candidatesOf(client.chat.mock.calls[0][0]);
    expect(shownBudget['Glow Blush'].withinBudget).toBe(true);
    expect(shownBudget['Velvet Matte Lipstick'].withinBudget).toBe(false);
    expect(shownBudget['Glow Blush'].ref).toBe('P1');
    expect((client.chat.mock.calls[0][0] as ChatCompletionMessage[])[0].content).toContain('USER_CONSTRAINTS: maxBudget 80 YER');

    // Zero-match category in /chat ("serum") widens to closest available skincare alternative ("Hydra Cream").
    reply((c) => ({
      answer: 'No serums are stocked right now, so Hydra Cream is the closest skincare option.',
      recommendations: [{ ref: c['Hydra Cream'].ref, reason: 'Closest hydrating skincare alternative' }],
    }));
    const alt = await service.chat(CUSTOMER, { message: 'serum under 100 YER', language: 'en' }, 'en');
    const shownAlt = candidatesOf(client.chat.mock.calls[1][0]);
    expect(shownAlt['Hydra Cream']).toBeDefined();
    expect(shownAlt['Hydra Cream'].withinBudget).toBe(false);
    expect((client.chat.mock.calls[1][0] as ChatCompletionMessage[])[0].content).toContain('no exact match was found');
    expect(alt.recommendations.map((r) => r.productId)).toEqual([IDS.cream]);
  });

  it('strips echoed PII placeholders/raw emails and supports "Check my total" cart intent', async () => {
    const { service, client, reply } = setup({ cartItems: [cartLipstickItem()] });
    reply((c) => {
      const target = c['Glow Blush'] ?? Object.values(c)[0];
      return {
        answer: 'Hello [name], your total is ready. Contact sara@example.com or [email] for details.',
        recommendations: [{ ref: target.ref, reason: 'Pairs nicely [phone] for sara@example.com' }],
        followUpQuestion: 'Need anything else at [address]?',
      };
    });

    const res = await service.chat(CUSTOMER, { message: 'Check my total', language: 'en' }, 'en');
    const systemPrompt = (client.chat.mock.calls[0][0] as ChatCompletionMessage[])[0].content;
    expect(systemPrompt).toContain('CART_SUMMARY:');
    expect(res.answer).not.toMatch(/\[name\]|\[email\]|sara@example\.com/);
    expect(res.recommendations[0].reason).not.toMatch(/\[phone\]|sara@example\.com/);
    expect(res.followUpQuestion).not.toContain('[address]');
  });

  it('executes Gemini tools (get_anonymized_cart_details & search_store_products) and resolves merged refs', async () => {
    const { service, gemini } = setup({ enabled: true, geminiEnabled: true, cartItems: [cartLipstickItem()] });
    gemini.chat.mockImplementationOnce(
      async (
        _messages: ChatCompletionMessage[],
        opts?: {
          tools?: Array<{ name: string }>;
          executeTool?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
        },
      ) => {
        expect(opts?.tools?.map((t) => t.name)).toEqual(
          expect.arrayContaining(['get_anonymized_cart_details', 'search_store_products']),
        );
        expect(opts?.executeTool).toBeDefined();

        const cart = (await opts!.executeTool!('get_anonymized_cart_details', {})) as Record<string, unknown>;
        expect(cart).toHaveProperty('itemCount', 1);
        expect(cart).toHaveProperty('subtotal', '89.00 YER');
        expect(cart).toHaveProperty('total', '89.00 YER');
        expect(JSON.stringify(cart)).not.toMatch(/customerId|email|phone|address/i);

        const found = (await opts!.executeTool!('search_store_products', { query: 'Hydra Cream' })) as {
          count: number;
          products: Array<{ ref: string; name: string }>;
        };
        const cream = found.products.find((p) => p.name === 'Hydra Cream') ?? found.products[0];
        expect(cream).toBeDefined();

        return {
          content: JSON.stringify({
            answer: `Found ${cream.name} for your routine.`,
            recommendations: [{ ref: cream.ref, reason: 'Discovered via catalog search tool' }],
          }),
        };
      },
    );

    const res = await service.chat(CUSTOMER, { message: 'blush please', language: 'en' }, 'en');
    expect(res.recommendations.map((r) => r.productId)).toEqual([IDS.cream]);
  });
});
