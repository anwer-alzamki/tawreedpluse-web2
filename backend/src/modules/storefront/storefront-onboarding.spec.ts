import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { CacheService } from '../../common/cache/cache.service';
import { GeminiAiClient } from '../ai-assistant/gemini-ai.client';
import { ProductsPublicService } from '../products/products-public.service';
import { PrismaService } from '../../database/prisma.service';
import { StorefrontService } from './storefront.service';
import { StorefrontToolsService } from './storefront-tools.service';
import { buildInitialOnboardingState, computeBusinessQualified, processOnboardingTurn } from './storefront-onboarding';

describe('Storefront Conversational Onboarding & Business Qualification', () => {
  let service: StorefrontService;
  let searchSpy: jest.Mock;
  let geminiChatSpy: jest.Mock;
  const cacheMap = new Map<string, unknown>();

  const makeCard = (pricesUnlocked: boolean) => ({
    productId: 'prod-1',
    sku: 'OFF-001',
    slug: 'a4-paper',
    name: 'كرتون ورق A4',
    shortDescription: 'ورق تصوير فاخر',
    price: pricesUnlocked ? '4500.00' : null,
    discountPrice: null,
    finalPrice: pricesUnlocked ? '4500.00' : null,
    priceHidden: !pricesUnlocked,
    currency: 'YER',
    inStock: true,
    availableQuantity: 40,
    imageUrl: 'https://cdn.example.com/a4.jpg',
    images: ['https://cdn.example.com/a4.jpg'],
    unitLabel: 'رزمة',
    variants: [],
  });

  beforeEach(async () => {
    cacheMap.clear();
    searchSpy = jest.fn(async (_args, ctx) => {
      const card = makeCard(ctx.pricesUnlocked);
      ctx.discoveredProducts.set(card.productId, card);
      return { ok: true, pricesHidden: !ctx.pricesUnlocked, products: [card] };
    });
    geminiChatSpy = jest.fn(async () => ({
      content: JSON.stringify({
        replyText: 'تفضل أستاذ نبيل، هذه المنتجات المتوفرة حالياً في الكتالوج.',
        productIdsToShow: ['prod-1'],
      }),
    }));

    const moduleRef = await Test.createTestingModule({
      providers: [
        StorefrontService,
        {
          provide: CacheService,
          useValue: {
            get: jest.fn(async (k: string) => cacheMap.get(k) ?? null),
            set: jest.fn(async (k: string, v: unknown) => {
              cacheMap.set(k, v);
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn(() => ({})) },
        },
        {
          provide: GeminiAiClient,
          useValue: { enabled: true, model: 'gemini-flash-lite-latest', chat: geminiChatSpy },
        },
        {
          provide: StorefrontToolsService,
          useValue: {
            searchProducts: searchSpy,
            executeTool: jest.fn(async (name, args, ctx) => {
              if (name === 'search_products') return searchSpy(args, ctx);
              return { ok: false };
            }),
            buildAuthoritativeSummary: jest.fn(async () => ({ ok: true, summary: null })),
          },
        },
        {
          provide: ProductsPublicService,
          useValue: { get: jest.fn() },
        },
        {
          provide: PrismaService,
          useValue: {
            customer: {
              findUnique: jest.fn(async () => null),
              update: jest.fn(async () => ({})),
            },
          },
        },
      ],
    }).compile();

    service = moduleRef.get(StorefrontService);
  });

  function countQuestionMarks(text: string): number {
    return (text.match(/[?؟]/g) ?? []).length;
  }

  it('1. New conversation starts by asking customer name', async () => {
    const res = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    expect(res.onboarding.stage).toBe('awaiting_customer_name');
    expect(res.pricesUnlocked).toBe(false);
    expect(res.turn.text).toContain('ما اسمك الكريم؟');
    expect(countQuestionMarks(res.turn.text)).toBe(1);
    expect(searchSpy).not.toHaveBeenCalled();
  });

  it('2. Business name is not requested before customer name is received', async () => {
    const r1 = await service.chat(null, null, { message: 'أريد عروض', language: 'ar' });
    expect(r1.onboarding.stage).toBe('awaiting_customer_name');
    expect(r1.turn.text).not.toContain('المحل التجاري');
    expect(countQuestionMarks(r1.turn.text)).toBe(1);
  });

  it('3. Location is not requested before business name is received', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    const r2 = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'أحمد علي',
      language: 'ar',
    });
    expect(r2.onboarding.stage).toBe('awaiting_business_name');
    expect(r2.turn.text).toContain('تشرفنا أستاذ أحمد علي');
    expect(r2.turn.text).not.toContain('في أي مدينة');
    expect(countQuestionMarks(r2.turn.text)).toBe(1);
  });

  it('4. Business activity and purchasing type are required before offers permission and price unlock', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'أحمد', language: 'ar' });
    const r3 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة النور', language: 'ar' });
    expect(r3.onboarding.stage).toBe('awaiting_business_location');
    expect(r3.pricesUnlocked).toBe(false);

    const r4 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
    expect(r4.onboarding.stage).toBe('awaiting_business_activity');
    expect(r4.pricesUnlocked).toBe(false);

    const r5 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'قرطاسية وأدوات مكتبية', language: 'ar' });
    expect(r5.onboarding.stage).toBe('awaiting_purchasing_type');
    expect(r5.pricesUnlocked).toBe(false);

    const r6 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'بالجملة', language: 'ar' });
    expect(r6.onboarding.stage).toBe('awaiting_offers_permission');
    expect(r6.onboarding.businessQualified).toBe(true);
    expect(r6.pricesUnlocked).toBe(true);
  });

  it('5. Only one question is asked per assistant message across all steps', async () => {
    const r1 = await service.chat(null, null, { message: 'السلام عليكم', language: 'ar' });
    const r2 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'خالد', language: 'ar' });
    const r3 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'شركة الوفاء', language: 'ar' });
    const r4 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن - المنصورة', language: 'ar' });
    const r5 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تجارة عامة', language: 'ar' });
    const r6 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'جملة', language: 'ar' });
    for (const r of [r1, r2, r3, r4, r5, r6]) {
      expect(countQuestionMarks(r.turn.text)).toBe(1);
    }
  });

  it('6. Returning conversations resume at the correct step after reload', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'سالم', language: 'ar' });

    const restored = await service.getConversation(`guest:${r1.guestSessionId}`, r1.conversationId, null);
    expect(restored.onboarding?.stage).toBe('awaiting_business_name');
    expect(restored.onboarding?.customerName).toBe('سالم');
    expect(restored.pricesUnlocked).toBe(false);
  });

  it('7. Customer can correct previous answers while preserving other collected fields', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'أحمد', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'متجر الأمل', language: 'ar' });
    const corrected = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'اسمي الصحيح طارق',
      language: 'ar',
    });
    expect(corrected.onboarding.customerName).toBe('طارق');
    expect(corrected.onboarding.businessName).toBe('متجر الأمل');
    expect(corrected.onboarding.stage).toBe('awaiting_business_location');
  });

  it('8. Individual customers do not receive an invented business identity and prices stay locked', async () => {
    geminiChatSpy.mockImplementationOnce(async (_msgs, opts) => {
      await opts.executeTool('search_products', { query: '', limit: 4 });
      return {
        content: JSON.stringify({
          replyText: 'إليك المنتجات المتوفرة حالياً بدون أسعار لأن عرض الأسعار يتطلب تسجيل بيانات نشاط تجاري.',
          productIdsToShow: ['prod-1'],
        }),
      };
    });

    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'فاطمة', language: 'ar' });
    const r3 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'استخدام شخصي', language: 'ar' });
    expect(r3.onboarding.customerType).toBe('individual');
    expect(r3.onboarding.businessName).toBeUndefined();
    expect(r3.onboarding.businessQualified).toBe(false);
    expect(r3.pricesUnlocked).toBe(false);

    const r4 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
    expect(r4.onboarding.stage).toBe('awaiting_offers_permission');
    expect(r4.pricesUnlocked).toBe(false);

    const r5 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نعم', language: 'ar' });
    expect(r5.pricesUnlocked).toBe(false);
    expect(r5.turn.productCards?.[0].priceHidden).toBe(true);
    expect(r5.turn.productCards?.[0].finalPrice).toBeNull();
  });

  it('9. English onboarding works naturally step by step and unlocks prices on completion', async () => {
    const r1 = await service.chat(null, null, { message: 'Hello', language: 'en' });
    expect(r1.language).toBe('en');
    expect(r1.onboarding.stage).toBe('awaiting_customer_name');

    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'My name is Omar', language: 'en' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Red Sea Trading', language: 'en' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Aden', language: 'en' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Office supplies', language: 'en' });
    const r6 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Wholesale', language: 'en' });
    expect(r6.onboarding.stage).toBe('awaiting_offers_permission');
    expect(r6.pricesUnlocked).toBe(true);
  });

  it('10. Declining offers completes onboarding respectfully without product recommendations', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'علي', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مؤسسة السعيد', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تعز', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مواد غذائية', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تجزئة', language: 'ar' });
    const r7 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'لا شكراً', language: 'ar' });
    expect(r7.onboarding.stage).toBe('onboarding_completed');
    expect(r7.onboarding.offersDeclined).toBe(true);
    expect(r7.turn.productCards).toBeUndefined();
    expect(searchSpy).not.toHaveBeenCalled();
  });

  it('11. Accepting offers after business qualification starts catalog discovery with unlocked prices', async () => {
    geminiChatSpy.mockImplementationOnce(async (_msgs, opts) => {
      await opts.executeTool('search_products', { query: '', limit: 4 });
      return {
        content: JSON.stringify({
          replyText: 'تفضل أستاذ نبيل، هذا المتوفر حالياً وأسعاره.',
          productIdsToShow: ['prod-1'],
        }),
      };
    });

    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نبيل', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة عدن', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة وقرطاسية', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'جملة', language: 'ar' });
    const r7 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نعم تفضل', language: 'ar' });
    expect(r7.onboarding.stage).toBe('onboarding_completed');
    expect(r7.pricesUnlocked).toBe(true);
    expect(r7.turn.productCards?.[0].priceHidden).toBe(false);
    expect(r7.turn.productCards?.[0].finalPrice).toBe('4500.00');
  });

  it('12. Incomplete or unclear answers keep businessQualified=false and do not advance state', () => {
    const s0 = buildInitialOnboardingState();
    expect(computeBusinessQualified(s0)).toBe(false);
    const res1 = processOnboardingTurn({ message: '12345', lang: 'ar', state: s0, isFirstTurn: false });
    expect(res1.nextState.stage).toBe('awaiting_customer_name');
    expect(res1.nextState.businessQualified).toBe(false);

    const s4 = { ...s0, stage: 'awaiting_purchasing_type' as const, customerType: 'business' as const, customerName: 'ياسر', businessName: 'شركة النجاح', businessLocation: 'عدن', businessActivity: 'قرطاسية', businessQualified: false };
    expect(computeBusinessQualified(s4)).toBe(false);
    const res2 = processOnboardingTurn({ message: '؟؟؟', lang: 'ar', state: s4, isFirstTurn: false });
    expect(res2.nextState.stage).toBe('awaiting_purchasing_type');
    expect(res2.nextState.businessQualified).toBe(false);
  });
});
