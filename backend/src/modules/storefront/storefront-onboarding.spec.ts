import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { CacheService } from '../../common/cache/cache.service';
import { GeminiAiClient } from '../ai-assistant/gemini-ai.client';
import { ProductsPublicService } from '../products/products-public.service';
import { PrismaService } from '../../database/prisma.service';
import { WhatsAppClient } from '../whatsapp/whatsapp.client';
import { StorefrontService } from './storefront.service';
import { StorefrontToolsService } from './storefront-tools.service';
import {
  buildInitialOnboardingState,
  computeBusinessQualified,
  inferBusinessActivityFromName,
  processOnboardingTurn,
} from './storefront-onboarding';
import { WhatsAppOtpService } from './whatsapp-otp.service';

describe('Storefront Conversational Onboarding & Business Qualification', () => {
  let service: StorefrontService;
  let searchSpy: jest.Mock;
  let geminiChatSpy: jest.Mock;
  let customerUpsertSpy: jest.Mock;
  let customerUpdateSpy: jest.Mock;
  let customerFindFirstSpy: jest.Mock;
  let sendTemplateSpy: jest.Mock;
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
    customerUpsertSpy = jest.fn(async () => ({ id: 'cust-persisted-1' }));
    customerUpdateSpy = jest.fn(async () => ({ id: 'cust-persisted-1' }));
    customerFindFirstSpy = jest.fn(async () => null);
    sendTemplateSpy = jest.fn(async () => ({ externalMessageId: 'wamid.otp-1', status: 'SENT' }));

    const moduleRef = await Test.createTestingModule({
      providers: [
        StorefrontService,
        WhatsAppOtpService,
        {
          provide: WhatsAppClient,
          useValue: {
            canSend: true,
            sendTemplate: sendTemplateSpy,
          },
        },
        {
          provide: CacheService,
          useValue: {
            get: jest.fn(async (k: string) => cacheMap.get(k) ?? null),
            set: jest.fn(async (k: string, v: unknown) => {
              cacheMap.set(k, v);
            }),
            del: jest.fn(async (k: string) => {
              cacheMap.delete(k);
            }),
            increment: jest.fn(async (k: string) => {
              const next = (Number(cacheMap.get(k) ?? 0) || 0) + 1;
              cacheMap.set(k, next);
              return next;
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key?: string) =>
              key === 'whatsapp'
                ? {
                    otpTemplateName: 'tawreed_otp_auth',
                    otpTemplateLanguage: 'ar',
                    otpTtlSeconds: 300,
                    otpMaxAttempts: 5,
                    otpResendCooldownSeconds: 60,
                  }
                : {},
            ),
          },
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
              findFirst: customerFindFirstSpy,
              upsert: customerUpsertSpy,
              update: customerUpdateSpy,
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

  it('3. Phone is requested after name, and location is not requested before business name is received', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    const r2 = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'أحمد علي',
      language: 'ar',
    });
    expect(r2.onboarding.stage).toBe('awaiting_customer_phone');
    expect(r2.turn.text).toContain('تشرفنا أستاذ أحمد علي');
    expect(r2.turn.text).not.toContain('في أي مدينة');

    const rPhone = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: '771234567',
      language: 'ar',
    });
    expect(rPhone.onboarding.stage).toBe('awaiting_customer_type');
    expect(rPhone.onboarding.customerPhone).toBe('+967771234567');
    expect(rPhone.pricesUnlocked).toBe(false);

    const rType = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'نشاط تجاري',
      language: 'ar',
    });
    expect(rType.onboarding.stage).toBe('awaiting_business_name');
    expect(countQuestionMarks(rType.turn.text)).toBe(1);
  });

  it('4. Inferred business activity and purchasing type are required before offers permission and price unlock', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'أحمد', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    const r3 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة النور', language: 'ar' });
    expect(r3.onboarding.businessName).toBe('مكتبة النور');
    expect(r3.onboarding.businessActivity).toBe('مكتبة وقرطاسية');
    expect(r3.onboarding.stage).toBe('awaiting_business_location');
    expect(r3.pricesUnlocked).toBe(false);

    const r4 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
    expect(r4.onboarding.stage).toBe('awaiting_purchasing_type');
    expect(r4.pricesUnlocked).toBe(false);

    const r6 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'بالجملة', language: 'ar' });
    expect(r6.onboarding.stage).toBe('awaiting_offers_permission');
    expect(r6.onboarding.businessQualified).toBe(true);
    expect(r6.pricesUnlocked).toBe(true);
  });

  it('5. Only one question is asked per assistant message across all steps', async () => {
    const r1 = await service.chat(null, null, { message: 'السلام عليكم', language: 'ar' });
    const r2 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'خالد', language: 'ar' });
    const r2p = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    const r2t = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    const r3 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'شركة الوفاء', language: 'ar' });
    const r4 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن - المنصورة', language: 'ar' });
    const r6 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'جملة', language: 'ar' });
    for (const r of [r1, r2, r2p, r2t, r3, r4, r6]) {
      expect(countQuestionMarks(r.turn.text)).toBeLessThanOrEqual(1);
    }
  });

  it('6. Returning conversations resume at the correct step after reload', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'سالم', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });

    const restored = await service.getConversation(`guest:${r1.guestSessionId}`, r1.conversationId, null);
    expect(restored.onboarding?.stage).toBe('awaiting_customer_type');
    expect(restored.onboarding?.customerName).toBe('سالم');
    expect(restored.onboarding?.customerPhone).toBe('+967771234567');
    expect(restored.pricesUnlocked).toBe(false);
  });

  it('7. Customer can correct previous answers while preserving other collected fields', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'أحمد', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة الأمل', language: 'ar' });
    const corrected = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'اسمي الصحيح طارق',
      language: 'ar',
    });
    expect(corrected.onboarding.customerName).toBe('طارق');
    expect(corrected.onboarding.customerPhone).toBe('+967771234567');
    expect(corrected.onboarding.businessName).toBe('مكتبة الأمل');
    expect(corrected.onboarding.businessActivity).toBe('مكتبة وقرطاسية');
    expect(corrected.onboarding.stage).toBe('awaiting_business_location');
  });

  it('8. Individual customers provide a valid phone, do not receive an invented business identity, and prices stay locked', async () => {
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
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '0771234567', language: 'ar' });
    const r3 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'استخدام شخصي', language: 'ar' });
    expect(r3.onboarding.customerType).toBe('individual');
    expect(r3.onboarding.customerPhone).toBe('+967771234567');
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

  it('9. English onboarding supports foreign numbers and unlocks prices on completion', async () => {
    const r1 = await service.chat(null, null, { message: 'Hello', language: 'en' });
    expect(r1.language).toBe('en');
    expect(r1.onboarding.stage).toBe('awaiting_customer_name');

    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'My name is Omar', language: 'en' });
    const rPhone = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '+966551234567', language: 'en' });
    expect(rPhone.onboarding.customerPhone).toBe('+966551234567');
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Business', language: 'en' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Red Sea Trading', language: 'en' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Aden', language: 'en' });
    const r6 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'Wholesale', language: 'en' });
    expect(r6.onboarding.stage).toBe('awaiting_offers_permission');
    expect(r6.pricesUnlocked).toBe(true);
  });

  it('10. Declining offers completes onboarding respectfully without product recommendations', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'علي', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مؤسسة السعيد', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تعز', language: 'ar' });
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
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة عدن', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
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

    const s4 = { ...s0, stage: 'awaiting_purchasing_type' as const, customerType: 'business' as const, customerName: 'ياسر', customerPhone: '+967771234567', businessName: 'شركة النجاح', businessLocation: 'عدن', businessActivity: 'قرطاسية', businessQualified: false };
    expect(computeBusinessQualified(s4)).toBe(false);
    const res2 = processOnboardingTurn({ message: '؟؟؟', lang: 'ar', state: s4, isFirstTurn: false });
    expect(res2.nextState.stage).toBe('awaiting_purchasing_type');
    expect(res2.nextState.businessQualified).toBe(false);
  });

  it('13. Returns structured two-option choices at customer type, purchasing type, and offers permission stages', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    expect(r1.turn.choices).toBeUndefined();
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نبيل', language: 'ar' });
    const rPhone = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    expect(rPhone.onboarding.stage).toBe('awaiting_customer_type');
    expect(rPhone.turn.choices).toEqual([
      { label: 'نشاط تجاري', value: 'نشاط تجاري' },
      { label: 'استخدام شخصي', value: 'استخدام شخصي' },
    ]);

    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة عدن', language: 'ar' });
    const r5 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
    expect(r5.onboarding.stage).toBe('awaiting_purchasing_type');
    expect(r5.turn.choices).toEqual([
      { label: 'جملة', value: 'جملة' },
      { label: 'تجزئة', value: 'تجزئة' },
    ]);

    const r6 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'جملة', language: 'ar' });
    expect(r6.onboarding.stage).toBe('awaiting_offers_permission');
    expect(r6.turn.choices).toEqual([
      { label: 'نعم، اعرض المنتجات والعروض', value: 'نعم، اعرض المنتجات والعروض' },
      { label: 'لا، شكراً', value: 'لا، شكراً' },
    ]);
  });

  it('14. Persists validated E.164 phone and separate guestSessionId once per session and updates on correction', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    expect(customerUpsertSpy).not.toHaveBeenCalled();

    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نبيل', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'مكتبة عدن', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
    expect(customerUpsertSpy).not.toHaveBeenCalled();

    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'جملة', language: 'ar' });
    expect(customerUpsertSpy).toHaveBeenCalledTimes(1);
    expect(customerUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { guestSessionId: r1.guestSessionId },
        create: expect.objectContaining({
          fullName: 'نبيل',
          phone: '+967771234567',
          guestSessionId: r1.guestSessionId,
          businessName: 'مكتبة عدن',
          city: 'عدن',
          isWholesaleBuyer: true,
          qualificationStatus: 'ELIGIBLE',
        }),
      }),
    );

    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'اسمي الصحيح طارق', language: 'ar' });
    expect(customerUpsertSpy).toHaveBeenCalledTimes(1);
    expect(customerUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cust-persisted-1' },
        data: expect.objectContaining({ fullName: 'طارق' }),
      }),
    );
  });

  it('15. Requires WhatsApp OTP verification before restoring returning business customer and unlocking prices', async () => {
    const mockCustomer = {
      id: 'cust-ret-1',
      fullName: 'Nabil Saleh',
      businessName: 'Aden Stationery',
      city: 'Aden',
      isWholesaleBuyer: true,
      qualificationNotes: JSON.stringify({ businessActivity: 'Stationery', purchasingType: 'wholesale' }),
    };
    customerFindFirstSpy.mockResolvedValue(mockCustomer);

    const r1 = await service.chat(null, null, { message: 'Returning customer', language: 'en' });
    expect(r1.onboarding.stage).toBe('awaiting_returning_name');

    const r2 = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'nabil saleh',
      language: 'en',
    });
    expect(r2.onboarding.stage).toBe('awaiting_returning_phone');

    const r3 = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: '771234567',
      language: 'en',
    });
    expect(customerFindFirstSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { phone: { in: expect.arrayContaining(['+967771234567']) }, deletedAt: null },
      }),
    );
    expect(sendTemplateSpy).not.toHaveBeenCalled();
    expect(r3.onboarding.stage).toBe('awaiting_returning_otp');
    expect(r3.pricesUnlocked).toBe(false);
    expect(r3.turn.text).not.toContain('Aden Stationery');
    expect(r3.turn.verificationUrl).toMatch(/^https:\/\/wa\.me\/15559838579\?text=VERIFY-[A-Z0-9]+$/);
    expect(r3.turn.waUrl).toBe(r3.turn.verificationUrl);
    expect(r3.turn.verificationPhoneDisplay).toBe('+1 (555) 983-8579');

    // Checking before webhook inbound message arrives keeps prices locked and preserves waUrl
    const pendingRes = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'I sent the message',
      language: 'en',
    });
    expect(pendingRes.onboarding.stage).toBe('awaiting_returning_otp');
    expect(pendingRes.pricesUnlocked).toBe(false);
    expect(pendingRes.turn.verificationUrl).toBe(r3.turn.verificationUrl);
    expect(pendingRes.turn.waUrl).toBe(r3.turn.verificationUrl);

    // Webhook auto-confirms inbound WhatsApp message -> "I sent the message" restores profile
    const shortToken = r3.turn.verificationUrl!.split('VERIFY-')[1];
    const confirmed = await (service as any).whatsAppOtp.confirmInboundVerificationFromWebhook(
      '+967771234567',
      `VERIFY-${shortToken}`,
    );
    expect(confirmed.matched).toBe(true);

    const okRes = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'I sent the message',
      language: 'en',
    });
    expect(customerUpsertSpy).not.toHaveBeenCalled();
    expect(okRes.onboarding.stage).toBe('onboarding_completed');
    expect(okRes.pricesUnlocked).toBe(true);
    expect(okRes.turn.text).toContain('Aden Stationery');
    expect(okRes.turn.choices).toHaveLength(3);
  });

  it('16. Returns identical generic OTP prompt on name mismatch or missing phone without revealing customer existence', async () => {
    customerFindFirstSpy.mockResolvedValueOnce({
      id: 'cust-ret-2',
      fullName: 'أحمد محمد',
      businessName: 'متجر السر',
      city: 'صنعاء',
      isWholesaleBuyer: true,
      qualificationNotes: JSON.stringify({ businessActivity: 'قرطاسية', purchasingType: 'wholesale' }),
    });

    const r1 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'خالد محمد', language: 'ar' });
    const mismatchRes = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: '0771234567',
      language: 'ar',
    });

    expect(sendTemplateSpy).not.toHaveBeenCalled();
    expect(mismatchRes.onboarding.stage).toBe('awaiting_returning_otp');
    expect(mismatchRes.pricesUnlocked).toBe(false);
    expect(mismatchRes.turn.text).not.toContain('متجر السر');
    expect(mismatchRes.turn.choices).toHaveLength(2);

    // Miss case produces identical generic text and zero OTP deliveries
    customerFindFirstSpy.mockResolvedValueOnce(null);
    const r2 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, { conversationId: r2.conversationId, guestSessionId: r2.guestSessionId, message: 'خالد محمد', language: 'ar' });
    const missRes = await service.chat(null, null, {
      conversationId: r2.conversationId,
      guestSessionId: r2.guestSessionId,
      message: '0779999999',
      language: 'ar',
    });
    expect(sendTemplateSpy).not.toHaveBeenCalled();
    expect(missRes.turn.text).toBe(mismatchRes.turn.text);
  });

  it('17. Rate-limits returning-customer identification after 5 lookup attempts', async () => {
    for (let i = 0; i < 5; i += 1) {
      const r = await service.chat(null, null, { guestSessionId: 'rate-limit-guest', message: 'عميل حالي', language: 'ar' });
      await service.chat(null, null, { conversationId: r.conversationId, guestSessionId: 'rate-limit-guest', message: 'طارق', language: 'ar' });
      await service.chat(null, null, { conversationId: r.conversationId, guestSessionId: 'rate-limit-guest', message: '771111111', language: 'ar' });
    }
    expect(customerFindFirstSpy).toHaveBeenCalledTimes(5);

    const r6 = await service.chat(null, null, { guestSessionId: 'rate-limit-guest', message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, { conversationId: r6.conversationId, guestSessionId: 'rate-limit-guest', message: 'طارق', language: 'ar' });
    const blocked = await service.chat(null, null, { conversationId: r6.conversationId, guestSessionId: 'rate-limit-guest', message: '771111111', language: 'ar' });
    expect(customerFindFirstSpy).toHaveBeenCalledTimes(5);
    expect(blocked.pricesUnlocked).toBe(false);
    expect(blocked.onboarding.stage).toBe('awaiting_returning_retry');
  });

  it('18. Isolates guest sessions, persists customer-conversation link across refresh, and keeps individual customers price-locked', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'سالم', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'استخدام شخصي', language: 'ar' });
    const r4 = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'المكلا', language: 'ar' });

    expect(r4.onboarding.stage).toBe('awaiting_offers_permission');
    expect(r4.pricesUnlocked).toBe(false);
    expect(customerUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          fullName: 'سالم',
          phone: '+967771234567',
          businessName: null,
          isWholesaleBuyer: false,
          qualificationStatus: 'NEW',
        }),
      }),
    );

    // Refresh restoration returns persistedCustomerId and onboarding state
    const restored = await service.getConversation(`guest:${r1.guestSessionId}`, r1.conversationId, null);
    expect(restored.persistedCustomerId).toBe('cust-persisted-1');
    expect(restored.onboarding?.customerName).toBe('سالم');
    expect(restored.onboarding?.customerPhone).toBe('+967771234567');
    expect(restored.pricesUnlocked).toBe(false);

    // Different guest session cannot access this conversation or customer record
    await expect(service.getConversation('guest:other-session-id', r1.conversationId, null)).rejects.toThrow('Conversation not found');
    await expect(
      service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: 'other-session-id', message: 'مرحبا', language: 'ar' }),
    ).rejects.toThrow('Conversation not found');
  });

  it('19. Rejects invalid phone numbers and routes existing customer phone to WhatsApp OTP without revealing details', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'أحمد', language: 'ar' });

    const invalid = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '123', language: 'ar' });
    expect(invalid.onboarding.stage).toBe('awaiting_customer_phone');
    expect(invalid.onboarding.customerPhone).toBeUndefined();

    // Existing customer matches the submitted phone -> pauses new onboarding and triggers OTP
    customerFindFirstSpy.mockResolvedValueOnce({
      id: 'cust-existing-9',
      fullName: 'أحمد القديم',
      businessName: 'متجر الهدى',
    });
    const existingHit = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: '771234567',
      language: 'ar',
    });
    expect(existingHit.onboarding.stage).toBe('awaiting_returning_otp');
    expect(existingHit.pricesUnlocked).toBe(false);
    expect(existingHit.turn.text).not.toContain('متجر الهدى');
    expect(existingHit.turn.verificationUrl).toMatch(/^https:\/\/wa\.me\/15559838579\?text=VERIFY-[A-Z0-9]+$/);
    expect(sendTemplateSpy).not.toHaveBeenCalled();
  });

  it('20. Infers business activity from Arabic and English business names automatically', () => {
    expect(inferBusinessActivityFromName('مؤسسة النور', 'ar')).toBe('مؤسسة تجارية / تجارة عامة');
    expect(inferBusinessActivityFromName('بقالة البركة', 'ar')).toBe('بقالة');
    expect(inferBusinessActivityFromName('مكتبة الأمل', 'ar')).toBe('مكتبة وقرطاسية');
    expect(inferBusinessActivityFromName('سوبر ماركت الوفاء', 'ar')).toBe('سوبر ماركت');
    expect(inferBusinessActivityFromName('صيدلية الشفاء', 'ar')).toBe('صيدلية');

    expect(inferBusinessActivityFromName('Noor Trading', 'en')).toBe('General trading');
    expect(inferBusinessActivityFromName('Al Baraka Grocery', 'en')).toBe('Grocery');
    expect(inferBusinessActivityFromName('Al Amal Bookshop', 'en')).toBe('Stationery / Bookshop');
    expect(inferBusinessActivityFromName('Al Wafaa Supermarket', 'en')).toBe('Supermarket');
    expect(inferBusinessActivityFromName('النور', 'ar')).toBeUndefined();
  });

  it('21. Asks one short clarification question for ambiguous business names and preserves businessName', async () => {
    const r1 = await service.chat(null, null, { message: 'مرحبا', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'سعيد', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    const rType = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'نشاط تجاري', language: 'ar' });
    expect(rType.turn.text).toContain('ما اسم نشاطك التجاري؟');

    const rAmbiguous = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'النور', language: 'ar' });
    expect(rAmbiguous.onboarding.businessName).toBe('النور');
    expect(rAmbiguous.onboarding.businessActivity).toBeUndefined();
    expect(rAmbiguous.onboarding.stage).toBe('awaiting_business_activity');
    expect(rAmbiguous.turn.text).toBe('تمام، وما طبيعة المنتجات اللي يوفرها نشاطكم؟');
    expect(rAmbiguous.pricesUnlocked).toBe(false);

    const rClarified = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'قرطاسية', language: 'ar' });
    expect(rClarified.onboarding.businessName).toBe('النور');
    expect(rClarified.onboarding.businessActivity).toBe('قرطاسية');
    expect(rClarified.onboarding.stage).toBe('awaiting_business_location');

    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'عدن', language: 'ar' });
    const rDone = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'جملة', language: 'ar' });
    expect(rDone.pricesUnlocked).toBe(true);
    expect(customerUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          businessName: 'النور',
          city: 'عدن',
          qualificationStatus: 'ELIGIBLE',
        }),
      }),
    );
  });

  it('22. Unlocks and rehydrates OFF-010 price after VERIFIED returning-customer confirmation without requiring a second business-activity prompt', async () => {
    // Returning customer in neondb with minimal profile (no qualificationNotes/businessActivity)
    customerFindFirstSpy.mockResolvedValue({
      id: 'cust-off010',
      fullName: 'سالم العامري',
      businessName: 'مكتبة السلام',
      city: null,
      isWholesaleBuyer: true,
      qualificationNotes: null,
    });

    const r1 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'سالم العامري',
      language: 'ar',
    });
    const rChallenge = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: '771234567',
      language: 'ar',
    });

    // Simulate OFF-010 previously cached with priceHidden=true before verification
    const convKey = `storefront:conv:guest:${r1.guestSessionId}:${r1.conversationId}`;
    const cachedConv = cacheMap.get(convKey) as Record<string, unknown>;
    cachedConv.recentProducts = [
      {
        productId: 'prod-off-010',
        sku: 'OFF-010',
        slug: 'off-010-tape',
        name: 'شريط لاصق شفاف',
        shortDescription: 'شريط لاصق شفاف',
        price: null,
        discountPrice: null,
        finalPrice: null,
        priceHidden: true,
        currency: 'YER',
        inStock: true,
        availableQuantity: 50,
        imageUrl: null,
        images: [],
        unitLabel: 'ROLL',
        variants: [],
      },
    ];
    cacheMap.set(convKey, cachedConv);

    // Mock productsPublic.get to return OFF-010 with price when includePrices=true
    (service as any).productsPublic.get = jest.fn(async (_idOrSlug: string, _lang: string, includePrices: boolean) => ({
      id: 'prod-off-010',
      sku: 'OFF-010',
      slug: 'off-010-tape',
      priceHidden: !includePrices,
      price: includePrices ? '850.00' : null,
      discountPrice: null,
      finalPrice: includePrices ? '850.00' : null,
      currency: 'YER',
    }));

    // Webhook confirms VERIFY-* token
    const shortToken = rChallenge.turn.verificationUrl!.split('VERIFY-')[1];
    const confirmed = await (service as any).whatsAppOtp.confirmInboundVerificationFromWebhook(
      '+967771234567',
      `VERIFY-${shortToken}`,
    );
    expect(confirmed.matched).toBe(true);

    // Customer taps "تحققت من الإرسال" -> prices unlock and OFF-010 is rehydrated with price
    const rVerified = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'تحققت من الإرسال',
      language: 'ar',
    });
    expect(rVerified.onboarding.stage).toBe('onboarding_completed');
    expect(rVerified.onboarding.phoneVerified).toBe(true);
    expect(rVerified.pricesUnlocked).toBe(true);
    expect(rVerified.recentProducts[0]).toMatchObject({
      sku: 'OFF-010',
      priceHidden: false,
      finalPrice: '850.00',
      currency: 'YER',
    });

    // Session hydration endpoint (getConversation) also returns unlocked prices + OFF-010 price
    const hydrated = await service.getConversation(`guest:${r1.guestSessionId}`, r1.conversationId, null);
    expect(hydrated.pricesUnlocked).toBe(true);
    expect(hydrated.recentProducts[0].priceHidden).toBe(false);
    expect(hydrated.recentProducts[0].finalPrice).toBe('850.00');
  });

  it('23. Emits fulfillment selection buttons on ready cart and single consistent subtotal + deliveryFee total in AWAITING_CONFIRMATION', async () => {
    customerFindFirstSpy.mockResolvedValue({
      id: 'cust-fulfill-1',
      fullName: 'سالم العامري',
      businessName: 'مكتبة السلام',
      city: 'عدن',
      isWholesaleBuyer: true,
      qualificationNotes: JSON.stringify({ businessActivity: 'قرطاسية', purchasingType: 'wholesale' }),
    });

    const r1 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'سالم العامري', language: 'ar' });
    const rChallenge = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    const shortToken = rChallenge.turn.verificationUrl!.split('VERIFY-')[1];
    await (service as any).whatsAppOtp.confirmInboundVerificationFromWebhook('+967771234567', `VERIFY-${shortToken}`);
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تحققت من الإرسال', language: 'ar' });

    // Mock non-empty cart summary
    (service as any).tools.buildAuthoritativeSummary = jest.fn(async () => ({
      ok: true,
      summary: {
        items: [
          {
            itemId: 'it-1',
            productId: 'prod-1',
            variantId: null,
            name: 'ورق A4',
            variantTitle: null,
            imageUrl: null,
            quantity: 2,
            unitPrice: '4000.00',
            lineTotal: '8000.00',
            inStock: true,
            availableQuantity: 20,
          },
        ],
        itemCount: 2,
        subtotal: '8000.00',
        discountAmount: '0.00',
        shippingFee: '25.00',
        taxAmount: '0.00',
        total: '8025.00',
        currency: 'YER',
        deliveryMethod: null,
        deliveryVerified: false,
        paymentMethodName: null,
        quoteHash: 'qh-1',
        readyForConfirmation: false,
        missingFields: [],
      },
    }));

    // "إكمال الطلب" -> CART_CONFIRMATION with fulfillment buttons
    const rCart = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'إكمال الطلب',
      language: 'ar',
    });
    expect(rCart.turn.orderState).toBe('CART_CONFIRMATION');
    expect(rCart.turn.actions?.map((a) => a.id)).toEqual(['delivery_home', 'pickup_point', 'add_more_items']);

    // "نقطة استلام" -> AWAITING_PAYMENT_METHOD with COD/KURAIMI/BANK_TRANSFER
    const rPickup = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'نقطة استلام',
      language: 'ar',
    });
    expect(rPickup.turn.orderState).toBe('AWAITING_PAYMENT_METHOD');
    expect(rPickup.turn.actions?.map((a) => a.id)).toEqual(['PAY_COD', 'PAY_KURAIMI', 'PAY_BANK_TRANSFER']);

    // Gemini turn in AWAITING_CONFIRMATION strips conflicting total and outputs single 8,000 + 25 = 8,025 ر.ي line
    const convKey = `storefront:conv:guest:${r1.guestSessionId}:${r1.conversationId}`;
    const convObj = cacheMap.get(convKey) as Record<string, any>;
    convObj.draftCheckout = { ...(convObj.draftCheckout ?? {}), orderState: 'AWAITING_CONFIRMATION', confirmationHash: 'ch-1' };
    cacheMap.set(convKey, convObj);

    (service as any).gemini.chatWithTools = jest.fn(async () => ({
      content: JSON.stringify({
        replyText: 'ملخص طلبك جاهز.\nالإجمالي: 9999 ر.ي\nالإجمالي النهائي: 8000 ر.ي',
        productIdsToShow: [],
      }),
    }));

    const rConfirmView = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'الكريمي',
      language: 'ar',
    });
    expect(rConfirmView.turn.orderState).toBe('AWAITING_CONFIRMATION');
    expect(rConfirmView.turn.text).toContain('الإجمالي النهائي: 8,000 + 25 = 8,025 ر.ي');
    expect(rConfirmView.turn.text).not.toContain('9999');
    expect(rConfirmView.turn.orderSummary?.total).toBe('8025.00');
    expect(rConfirmView.turn.orderSummary?.shippingFee).toBe('25.00');
    expect(rConfirmView.turn.actions).toEqual([
      { id: 'confirm_order', label: 'تأكيد الطلب', value: 'تأكيد الطلب' },
      { id: 'edit_address', label: 'تعديل العنوان', value: 'تعديل العنوان' },
      { id: 'change_payment', label: 'تغيير طريقة الدفع', value: 'تغيير طريقة الدفع' },
    ]);
    expect(rConfirmView.turn.text).toMatch(/8,025 ر\.ي$/);
  });

  it('24. Verifies returning customer (عميل حالي) انور + +967771918046 via inbound webhook, preserves wa.me on retry, and returns recovery buttons', async () => {
    customerFindFirstSpy.mockResolvedValue({
      id: 'cust-anwer-1',
      fullName: 'انور الزمكي',
      businessName: 'مؤسسة أنور التجارية',
      city: 'عدن',
      isWholesaleBuyer: true,
      qualificationNotes: JSON.stringify({ businessActivity: 'تجارة عامة', purchasingType: 'wholesale' }),
    });

    const r1 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'انور',
      language: 'ar',
    });
    const rChallenge = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: '+967771918046',
      language: 'ar',
    });

    expect(rChallenge.onboarding.stage).toBe('awaiting_returning_otp');
    expect(rChallenge.pricesUnlocked).toBe(false);
    expect(rChallenge.turn.verificationUrl).toMatch(/^https:\/\/wa\.me\/15559838579\?text=VERIFY-[A-Z0-9]+$/);
    const expectedUrl = rChallenge.turn.verificationUrl!;

    // Retry before webhook arrival keeps wa.me URL
    const rRetry = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'تحققت من الإرسال',
      language: 'ar',
    });
    expect(rRetry.pricesUnlocked).toBe(false);
    expect(rRetry.turn.text).toContain('لم تصلنا رسالة التحقق');
    expect(rRetry.turn.verificationUrl).toBe(expectedUrl);

    // Inbound webhook confirms VERIFY-* token
    const shortToken = expectedUrl.split('VERIFY-')[1];
    const confirmed = await (service as any).whatsAppOtp.confirmInboundVerificationFromWebhook(
      '00967771918046',
      `VERIFY-${shortToken}`,
    );
    expect(confirmed.matched).toBe(true);

    // Customer taps "تحققت من الإرسال" -> profile restored, prices unlocked, 3 recovery buttons returned
    const rVerified = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'تحققت من الإرسال',
      language: 'ar',
    });
    expect(rVerified.onboarding.stage).toBe('onboarding_completed');
    expect(rVerified.onboarding.phoneVerified).toBe(true);
    expect(rVerified.pricesUnlocked).toBe(true);
    expect(rVerified.turn.choices).toEqual([
      { label: 'طلباتي', value: 'طلباتي' },
      { label: 'سلتي', value: 'سلتي' },
      { label: 'حالة طلباتي', value: 'حالة طلباتي' },
    ]);
  });

  it('25. Never renders AWAITING_CONFIRMATION or orderSummary when cart is empty, and strips verbatim أؤكد الطلب echo', async () => {
    customerFindFirstSpy.mockResolvedValue({
      id: 'cust-empty-guard-1',
      fullName: 'أحمد صالح',
      businessName: 'مكتبة النور',
      city: 'عدن',
      isWholesaleBuyer: true,
      qualificationNotes: JSON.stringify({ businessActivity: 'قرطاسية', purchasingType: 'wholesale' }),
    });

    const r1 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'أحمد صالح', language: 'ar' });
    const rChallenge = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    const shortToken = rChallenge.turn.verificationUrl!.split('VERIFY-')[1];
    await (service as any).whatsAppOtp.confirmInboundVerificationFromWebhook('+967771234567', `VERIFY-${shortToken}`);
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تحققت من الإرسال', language: 'ar' });

    // Stale AWAITING_CONFIRMATION + confirmationHash in draftCheckout while cart is empty
    const convKey = `storefront:conv:guest:${r1.guestSessionId}:${r1.conversationId}`;
    const convObj = cacheMap.get(convKey) as Record<string, any>;
    convObj.draftCheckout = { orderState: 'AWAITING_CONFIRMATION', confirmationHash: 'stale-hash-21500' };
    cacheMap.set(convKey, convObj);

    (service as any).tools.buildAuthoritativeSummary = jest.fn(async () => ({
      ok: true,
      summary: {
        items: [],
        itemCount: 0,
        subtotal: '0.00',
        discountAmount: '0.00',
        shippingFee: null,
        taxAmount: '0.00',
        total: '0.00',
        currency: 'YER',
        deliveryMethod: null,
        deliveryVerified: false,
        paymentMethodName: null,
        quoteHash: null,
        readyForConfirmation: false,
        missingFields: ['cartItems'],
      },
    }));

    const rEmpty = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'مرحبا',
      language: 'ar',
    });
    expect(rEmpty.orderSummary).toBeNull();
    expect(rEmpty.turn.orderSummary).toBeNull();
    expect(rEmpty.turn.orderState).toBe('IDLE');
    expect(rEmpty.turn.actions).toBeUndefined();

    // Non-empty cart in AWAITING_CONFIRMATION strips verbatim "اكتب أؤكد الطلب" instruction
    (service as any).tools.buildAuthoritativeSummary = jest.fn(async () => ({
      ok: true,
      summary: {
        items: [{ itemId: 'i1', productId: 'p1', variantId: null, name: 'ورق', variantTitle: null, imageUrl: null, quantity: 1, unitPrice: '8000.00', lineTotal: '8000.00', inStock: true, availableQuantity: 5 }],
        itemCount: 1,
        subtotal: '8000.00',
        discountAmount: '0.00',
        shippingFee: '25.00',
        taxAmount: '0.00',
        total: '8025.00',
        currency: 'YER',
        deliveryMethod: 'HOME_DELIVERY',
        deliveryVerified: true,
        paymentMethodName: 'الكريمي',
        quoteHash: 'qh-nonempty',
        readyForConfirmation: true,
        missingFields: [],
      },
    }));
    (service as any).gemini.chat = jest.fn(async () => ({
      content: JSON.stringify({
        replyText: 'ملخص طلبك جاهز. اكتب "نعم متأكد" أو "أؤكد الطلب" لإتمام الطلب.',
        productIdsToShow: [],
      }),
    }));
    const convObj2 = cacheMap.get(convKey) as Record<string, any>;
    convObj2.draftCheckout = { orderState: 'AWAITING_CONFIRMATION', confirmationHash: 'qh-nonempty' };
    cacheMap.set(convKey, convObj2);

    const rConfirm = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'اعرض الملخص',
      language: 'ar',
    });
    expect(rConfirm.turn.orderState).toBe('AWAITING_CONFIRMATION');
    expect(rConfirm.turn.text).not.toMatch(/نعم\s+متأكد/);
    expect(rConfirm.turn.text).not.toMatch(/اكتب\s*[«"']?أؤكد الطلب/);
    expect(rConfirm.turn.text).toContain('اضغط على زر «تأكيد الطلب» أدناه');
    expect(rConfirm.turn.actions?.map((a) => a.id)).toEqual(['confirm_order', 'edit_address', 'change_payment']);
  });

  it('26. Suppresses offer re-display on add_to_cart, sets CART_BUILDING, and returns add_more_items + continue_checkout choices', async () => {
    customerFindFirstSpy.mockResolvedValue({
      id: 'cust-add-26',
      fullName: 'سالم العامري',
      businessName: 'مكتبة السلام',
      city: 'عدن',
      isWholesaleBuyer: true,
      qualificationNotes: JSON.stringify({ businessActivity: 'قرطاسية', purchasingType: 'wholesale' }),
    });

    const r1 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'سالم العامري', language: 'ar' });
    const rChallenge = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    const shortToken = rChallenge.turn.verificationUrl!.split('VERIFY-')[1];
    await (service as any).whatsAppOtp.confirmInboundVerificationFromWebhook('+967771234567', `VERIFY-${shortToken}`);
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تحققت من الإرسال', language: 'ar' });

    const convKey = `storefront:conv:guest:${r1.guestSessionId}:${r1.conversationId}`;
    const convObj = cacheMap.get(convKey) as Record<string, any>;
    convObj.recentProducts = [
      {
        productId: 'prod-off-001',
        sku: 'OFF-001',
        slug: 'off-001',
        name: 'ورق A4',
        shortDescription: 'ورق A4',
        price: '4500.00',
        discountPrice: null,
        finalPrice: '4500.00',
        priceHidden: false,
        currency: 'YER',
        inStock: true,
        availableQuantity: 10,
        imageUrl: null,
        images: [],
        unitLabel: 'BOX',
        variants: [],
      },
    ];
    cacheMap.set(convKey, convObj);

    (service as any).tools.executeTool = jest.fn(async (name: string) => {
      if (name === 'add_to_cart') return { ok: true, cart: { summary: { itemCount: 1, total: '4500.00', currency: 'YER' } } };
      return { ok: true };
    });
    (service as any).tools.buildAuthoritativeSummary = jest.fn(async () => ({
      ok: true,
      summary: {
        items: [{ itemId: 'i1', productId: 'prod-off-001', variantId: null, name: 'ورق A4', variantTitle: null, imageUrl: null, quantity: 1, unitPrice: '4500.00', lineTotal: '4500.00', inStock: true, availableQuantity: 10 }],
        itemCount: 1,
        subtotal: '4500.00',
        discountAmount: '0.00',
        shippingFee: null,
        taxAmount: '0.00',
        total: '4500.00',
        currency: 'YER',
        deliveryMethod: null,
        deliveryVerified: false,
        paymentMethodName: null,
        quoteHash: null,
        readyForConfirmation: false,
        missingFields: ['deliveryMethod'],
      },
    }));
    (service as any).gemini.chat = jest.fn(async (_msgs: unknown, opts: { executeTool: (n: string, a: Record<string, unknown>) => Promise<unknown> }) => {
      await opts.executeTool('add_to_cart', { productId: 'prod-off-001', quantity: 1 });
      return {
        content: JSON.stringify({
          replyText: 'تمت إضافة ورق A4 إلى السلة. لم توجد منتجات مشابهة حالياً.',
          productIdsToShow: ['prod-off-001'],
        }),
      };
    });

    const rAdd = await service.chat(null, null, {
      conversationId: r1.conversationId,
      guestSessionId: r1.guestSessionId,
      message: 'أضف ورق A4 للسلة',
      language: 'ar',
    });
    expect(rAdd.turn.orderState).toBe('CART_BUILDING');
    expect(rAdd.turn.productCards).toBeUndefined();
    expect(rAdd.turn.text).not.toContain('لم توجد منتجات مشابهة');
    expect(rAdd.turn.choices).toEqual([
      { label: 'إضافة منتج آخر', value: 'إضافة منتج آخر' },
      { label: 'إكمال الطلب', value: 'إكمال الطلب' },
    ]);
  });

  it('27. Checks saved address vs 3-field form on continue_checkout and branches COD vs AWAITING_TRANSFER_REF', async () => {
    customerFindFirstSpy.mockResolvedValue({
      id: 'cust-addr-27',
      fullName: 'سالم العامري',
      businessName: 'مكتبة السلام',
      city: 'عدن',
      isWholesaleBuyer: true,
      qualificationNotes: JSON.stringify({ businessActivity: 'قرطاسية', purchasingType: 'wholesale' }),
    });
    (service as any).prisma.customerAddress = {
      findFirst: jest.fn(async () => ({
        id: 'addr-saved-1',
        city: 'عدن',
        street: 'شارع التسعين',
        district: 'جولة كالتكس',
        notes: null,
      })),
      create: jest.fn(async () => ({ id: 'addr-new-2' })),
    };

    const r1 = await service.chat(null, null, { message: 'عميل حالي', language: 'ar' });
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'سالم العامري', language: 'ar' });
    const rChallenge = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '771234567', language: 'ar' });
    const shortToken = rChallenge.turn.verificationUrl!.split('VERIFY-')[1];
    await (service as any).whatsAppOtp.confirmInboundVerificationFromWebhook('+967771234567', `VERIFY-${shortToken}`);
    await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'تحققت من الإرسال', language: 'ar' });

    const sampleSummary = {
      items: [{ itemId: 'i1', productId: 'p1', variantId: null, name: 'ورق A4', variantTitle: null, imageUrl: null, quantity: 1, unitPrice: '4500.00', lineTotal: '4500.00', inStock: true, availableQuantity: 10 }],
      itemCount: 1,
      subtotal: '4500.00',
      discountAmount: '0.00',
      shippingFee: '25.00',
      taxAmount: '0.00',
      total: '4525.00',
      currency: 'YER',
      deliveryMethod: 'HOME_DELIVERY',
      deliveryVerified: true,
      paymentMethodName: null,
      quoteHash: 'qh-27',
      readyForConfirmation: true,
      missingFields: [],
    };
    (service as any).tools.buildAuthoritativeSummary = jest.fn(async () => ({ ok: true, summary: sampleSummary }));
    (service as any).tools.calculateCart = jest.fn(async (_args: unknown, ctx: any) => {
      ctx.draftCheckout.confirmationHash = 'qh-27';
      ctx.latestOrderSummary = sampleSummary;
      return { ok: true, summary: sampleSummary };
    });
    (service as any).tools.confirmOrder = jest.fn(async (_args: unknown, ctx: any) => {
      ctx.createdOrder = { id: 'ord-27', orderNumber: 'TWD-270102-00027', status: 'PENDING', totalAmount: '4525.00', currency: 'YER' };
      return { ok: true, orderId: 'ord-27', order: ctx.createdOrder };
    });

    // Saved address found -> use_saved_address + add_new_address
    const rCont = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'إكمال الطلب', language: 'ar' });
    expect(rCont.turn.orderState).toBe('AWAITING_ADDRESS');
    expect(rCont.turn.actions?.map((a) => a.id)).toEqual(['use_saved_address', 'add_new_address']);
    expect(rCont.turn.actions?.[0].label).toContain('اعتماد العنوان: عدن, شارع التسعين, جولة كالتكس');

    // Add new address -> addressFormRequired: true
    const rNewAddr = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'إضافة عنوان جديد', language: 'ar' });
    expect(rNewAddr.turn.addressFormRequired).toBe(true);

    // Submit 3-field address -> AWAITING_PAYMENT_METHOD with PAY_COD / PAY_KURAIMI / PAY_BANK_TRANSFER
    const rAddrSave = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'العنوان: عدن، خورمكسر، جولة العاقل', language: 'ar' });
    expect(rAddrSave.turn.orderState).toBe('AWAITING_PAYMENT_METHOD');
    expect(rAddrSave.turn.actions?.map((a) => a.id)).toEqual(['PAY_COD', 'PAY_KURAIMI', 'PAY_BANK_TRANSFER']);

    // Select PAY_KURAIMI -> AWAITING_TRANSFER_REF
    const rKuraimi = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: 'محفظة / الكريمي', language: 'ar' });
    expect(rKuraimi.turn.orderState).toBe('AWAITING_TRANSFER_REF');
    expect(rKuraimi.turn.transferRefRequired).toBe(true);

    // Submit transfer ref -> confirms Order & resets to IDLE
    const rRef = await service.chat(null, null, { conversationId: r1.conversationId, guestSessionId: r1.guestSessionId, message: '99887766', language: 'ar' });
    expect(rRef.createdOrder?.orderNumber).toBe('TWD-270102-00027');
    expect(rRef.turn.orderState).toBe('IDLE');
    expect(rRef.turn.text).toContain('99887766');
  });
});
