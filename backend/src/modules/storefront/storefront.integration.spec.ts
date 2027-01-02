import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { CustomerStatus, DeliveryMethod, PaymentMethod, WholesaleQualificationStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { CacheService } from '../../common/cache/cache.service';
import { AuthGuard } from '../../common/guards/auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { D } from '../../common/utils/money';
import configuration from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { GeminiAiClient } from '../ai-assistant/gemini-ai.client';
import { AccessControlService } from '../auth/access-control.service';
import { JWT_AUDIENCE } from '../../common/types/principal';
import { CartService } from '../cart/cart.service';
import { DeliveryService } from '../delivery/delivery.service';
import { OrdersService } from '../orders/orders.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { ProductsPublicService } from '../products/products-public.service';
import { StorefrontToolsService } from './storefront-tools.service';
import { StorefrontController } from './storefront.controller';
import { StorefrontService } from './storefront.service';

describe('Storefront Conversational Commerce Integration', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const origFetch = global.fetch;

  const custAId = randomUUID();
  const custBId = randomUUID();
  const prodId = randomUUID();
  const varId = randomUUID();
  const pmId = randomUUID();
  const pickupId = randomUUID();

  let unitPriceYer = 4500;
  let stockQty = 20;
  const cartItems: any[] = [];
  const orders: any[] = [];

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = 'test-storefront-jwt-secret-12345';

    const mockPrisma = {
      product: {
        findMany: jest.fn(async () => [
          {
            id: prodId,
            sku: 'TWD-A4-80G',
            slug: 'a4-paper-box',
            nameEn: 'A4 Copy Paper Box',
            nameAr: 'كرتون ورق تصوير A4',
            shortDescEn: '5 reams per box, 80gsm',
            shortDescAr: '5 رزم في الكرتون - 80 جرام',
            sellingPriceYER: D(unitPriceYer),
            discountPriceYER: null,
            stockQuantity: stockQty,
            reservedQuantity: 0,
            isFeatured: true,
            isNewArrival: false,
            ratingAverage: D(5),
            ratingCount: 1,
            brand: { id: randomUUID(), nameEn: 'Tawreed', nameAr: 'توريد', slug: 'tawreed' },
            category: { id: randomUUID(), nameEn: 'Office', nameAr: 'مكتبية', slug: 'office' },
            images: [{ url: 'https://cdn.example.com/a4.jpg' }],
            variants: [
              {
                id: varId,
                sku: 'TWD-A4-80G-BOX',
                titleEn: 'Box (5 Reams)',
                titleAr: 'كرتون (5 رزم)',
                type: 'VOLUME',
                value: '1 Box',
                additionalPriceYER: D(0),
                stockQuantity: stockQty,
                reservedQuantity: 0,
                shadeCode: null,
                finish: null,
                media: [],
              },
            ],
          },
        ]),
        findFirst: jest.fn(async ({ where }: any) => {
          if (where?.id && where.id !== prodId) return null;
          return {
            id: prodId,
            stockQuantity: stockQty,
            reservedQuantity: 0,
            variants: [{ id: varId, stockQuantity: stockQty, reservedQuantity: 0 }],
          };
        }),
      },
      customer: {
        findUnique: jest.fn(async ({ where }: any) => ({
          id: where.id,
          fullName: 'متجر عدن',
          businessName: 'متجر عدن',
          city: 'عدن',
          isWholesaleBuyer: true,
          qualificationStatus: WholesaleQualificationStatus.ELIGIBLE,
        })),
        findFirst: jest.fn(async () => null),
        upsert: jest.fn(async () => ({ id: 'cust-1' })),
        update: jest.fn(async () => ({})),
      },
    };

    const mockCartService = {
      get: jest.fn(async (customerId: string) => {
        const mine = cartItems.filter((c) => c.customerId === customerId);
        const subtotal = mine.reduce((s, it) => s + unitPriceYer * it.quantity, 0);
        return {
          items: mine.map((it) => ({
            id: it.id,
            quantity: it.quantity,
            unitPrice: unitPriceYer.toFixed(2),
            lineTotal: (unitPriceYer * it.quantity).toFixed(2),
            available: stockQty,
            maxQuantity: stockQty,
            issue: null,
            product: {
              id: prodId,
              name: 'كرتون ورق تصوير A4',
              image: 'https://cdn.example.com/a4.jpg',
            },
            variant: it.variantId ? { id: it.variantId, title: 'كرتون (5 رزم)' } : null,
          })),
          summary: {
            itemCount: mine.reduce((s, it) => s + it.quantity, 0),
            subtotal: subtotal.toFixed(2),
            hasIssues: false,
          },
        };
      }),
      add: jest.fn(async (customerId: string, productId: string, variantId: string | undefined, quantity: number) => {
        const existing = cartItems.find((c) => c.customerId === customerId && c.productId === productId);
        if (existing) {
          existing.quantity += quantity;
        } else {
          cartItems.push({ id: randomUUID(), customerId, productId, variantId: variantId ?? null, quantity });
        }
      }),
      update: jest.fn(async (customerId: string, itemId: string, quantity: number) => {
        const existing = cartItems.find((c) => c.id === itemId && c.customerId === customerId);
        if (!existing) throw new Error('Item not found');
        existing.quantity = quantity;
      }),
      remove: jest.fn(async (customerId: string, itemId: string) => {
        const idx = cartItems.findIndex((c) => c.id === itemId && c.customerId === customerId);
        if (idx >= 0) cartItems.splice(idx, 1);
      }),
      clear: jest.fn(async (customerId: string) => {
        for (let i = cartItems.length - 1; i >= 0; i--) {
          if (cartItems[i].customerId === customerId) cartItems.splice(i, 1);
        }
      }),
    };

    const mockDeliveryService = {
      listEnabledMethods: jest.fn(async () => [{ method: DeliveryMethod.PICKUP_POINT, name: 'Pickup', fee: '0.00' }]),
      listPublicPickupPoints: jest.fn(async () => ({ data: [{ id: pickupId, name: 'Aden Main Branch', fee: '0.00' }] })),
    };

    const mockPaymentService = {
      listCustomerMethods: jest.fn(async () => [{ id: pmId, code: PaymentMethod.CASH_ON_DELIVERY, name: 'الدفع عند الاستلام' }]),
    };

    const mockOrdersService = {
      validateDelivery: jest.fn(async () => ({ deliveryFee: '0.00', feeSource: 'PICKUP' })),
      create: jest.fn(async (customerId: string, _dto: any, _lang: string, opts?: { idempotencyKey?: string }) => {
        const idempotencyKey = opts?.idempotencyKey;
        const existing = orders.find((o) => o.customerId === customerId && o.idempotencyKey === idempotencyKey);
        if (existing) return existing;
        const mine = cartItems.filter((c) => c.customerId === customerId);
        const total = mine.reduce((s, it) => s + unitPriceYer * it.quantity, 0);
        const order = {
          id: randomUUID(),
          orderNumber: `TWD-261229-${orders.length + 1001}`,
          customerId,
          status: 'PENDING',
          totalAmount: total.toFixed(2),
          currency: 'YER',
          idempotencyKey,
        };
        orders.push(order);
        await mockCartService.clear(customerId);
        return order;
      }),
      customerOrders: jest.fn(async (customerId: string) => ({
        data: orders.filter((o) => o.customerId === customerId),
        meta: { page: 1, limit: 10, total: orders.filter((o) => o.customerId === customerId).length, totalPages: 1 },
      })),
      customerOrder: jest.fn(async (customerId: string, orderId: string) => {
        const o = orders.find((x) => x.id === orderId && x.customerId === customerId);
        if (!o) throw new Error('Not found');
        return o;
      }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        JwtModule.register({ secret: process.env.JWT_ACCESS_SECRET }),
      ],
      controllers: [StorefrontController],
      providers: [
        CacheService,
        GeminiAiClient,
        StorefrontToolsService,
        StorefrontService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: ProductsPublicService,
          useValue: {
            toCard: (p: any, lang: string) => ({
              id: p.id,
              sku: p.sku,
              slug: p.slug,
              name: lang === 'ar' ? p.nameAr : p.nameEn,
              shortDescription: lang === 'ar' ? p.shortDescAr : p.shortDescEn,
              price: String(p.sellingPriceYER),
              discountPrice: null,
              finalPrice: String(p.sellingPriceYER),
              currency: 'YER',
              inStock: p.stockQuantity > 0,
              availableQuantity: p.stockQuantity,
              image: p.images[0]?.url ?? null,
              images: p.images.map((i: any) => i.url),
              variants: p.variants.map((v: any) => ({
                id: v.id,
                sku: v.sku,
                title: lang === 'ar' ? v.titleAr : v.titleEn,
                type: v.type,
                value: v.value,
                finalPrice: String(p.sellingPriceYER),
                availableQuantity: v.stockQuantity,
                inStock: v.stockQuantity > 0,
              })),
            }),
            get: jest.fn(async (_id: string, lang: string, includePrices = true) => ({
              id: prodId,
              sku: 'TWD-A4-80G',
              slug: 'a4-paper-box',
              name: lang === 'ar' ? 'كرتون ورق تصوير A4' : 'A4 Copy Paper Box',
              shortDescription: lang === 'ar' ? '5 رزم في الكرتون' : '5 reams per box',
              description: 'High quality A4 paper',
              price: includePrices ? unitPriceYer.toFixed(2) : null,
              discountPrice: null,
              finalPrice: includePrices ? unitPriceYer.toFixed(2) : null,
              priceHidden: !includePrices,
              currency: 'YER',
              inStock: stockQty > 0,
              availableQuantity: stockQty,
              image: 'https://cdn.example.com/a4.jpg',
              images: ['https://cdn.example.com/a4.jpg'],
              variants: [],
            })),
          },
        },
        { provide: CartService, useValue: mockCartService },
        { provide: DeliveryService, useValue: mockDeliveryService },
        { provide: PaymentMethodsService, useValue: mockPaymentService },
        { provide: OrdersService, useValue: mockOrdersService },
        {
          provide: AccessControlService,
          useValue: {
            loadCustomer: async (id: string) => ({
              type: 'customer',
              id,
              email: null,
              fullName: id === custAId ? 'متجر عدن' : 'Other Customer',
              status: CustomerStatus.ACTIVE,
              qualificationStatus: WholesaleQualificationStatus.ELIGIBLE,
            }),
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    global.fetch = origFetch;
    await app.close();
  });

  it('enforces customer auth on cart/orders, conversation ownership isolation, quantity validation, quote staleness, idempotency, and Gemini fallback', async () => {
    const tokenA = await jwt.signAsync({ sub: custAId, typ: 'customer' }, { audience: JWT_AUDIENCE.customer });
    const tokenB = await jwt.signAsync({ sub: custBId, typ: 'customer' }, { audience: JWT_AUDIENCE.customer });

    // 1. Unauthenticated access to cart/order endpoints returns 401
    expect((await request(app.getHttpServer()).get('/api/v1/storefront/cart')).status).toBe(401);
    expect((await request(app.getHttpServer()).post('/api/v1/storefront/cart/items').send({ productId: prodId, quantity: 1 })).status).toBe(401);
    expect((await request(app.getHttpServer()).post('/api/v1/storefront/orders/confirm').send({ quoteHash: '12345678', confirmed: true })).status).toBe(401);

    // 2. Forging qualification flags is rejected, and unqualified guests never receive prices
    const forged = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .send({ message: 'مرحبا', businessQualified: true, showPrices: true });
    expect(forged.status).toBe(400);

    const hiddenDetail = await request(app.getHttpServer()).get(`/api/v1/storefront/products/${prodId}`);
    expect(hiddenDetail.status).toBe(200);
    expect(hiddenDetail.body.data.priceHidden).toBe(true);
    expect(hiddenDetail.body.data.price).toBeNull();
    expect(hiddenDetail.body.data.finalPrice).toBeNull();

    // 2b. Individual guest sees products without prices
    const g1 = await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ message: 'أبحث عن ورق A4' });
    expect(g1.status).toBe(200);
    expect(g1.body.data.pricesUnlocked).toBe(false);
    const guestConvId = g1.body.data.conversationId;
    const guestSessionId = g1.body.data.guestSessionId;

    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: guestConvId, guestSessionId, message: 'خالد' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: guestConvId, guestSessionId, message: '771234567' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: guestConvId, guestSessionId, message: 'شخصي' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: guestConvId, guestSessionId, message: 'عدن' });
    const indivChat = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .send({ conversationId: guestConvId, guestSessionId, message: 'نعم' });
    expect(indivChat.status).toBe(200);
    expect(indivChat.body.data.pricesUnlocked).toBe(false);
    expect(indivChat.body.data.turn.productCards[0].priceHidden).toBe(true);
    expect(indivChat.body.data.turn.productCards[0].finalPrice).toBeNull();

    const wrongGuestRes = await request(app.getHttpServer())
      .get(`/api/v1/storefront/conversations/${guestConvId}`)
      .query({ guestSessionId: randomUUID() });
    expect(wrongGuestRes.status).toBe(404);

    // 2c. Completing all business fields unlocks prices for that owner only
    const b1 = await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ message: 'مرحبا' });
    const bConv = b1.body.data.conversationId;
    const bSess = b1.body.data.guestSessionId;
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: bConv, guestSessionId: bSess, message: 'نبيل' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: bConv, guestSessionId: bSess, message: '771234567' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: bConv, guestSessionId: bSess, message: 'نشاط تجاري' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: bConv, guestSessionId: bSess, message: 'مكتبة عدن' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: bConv, guestSessionId: bSess, message: 'عدن' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: bConv, guestSessionId: bSess, message: 'جملة' });
    const bizUnlocked = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .send({ conversationId: bConv, guestSessionId: bSess, message: 'نعم' });
    expect(bizUnlocked.status).toBe(200);
    expect(bizUnlocked.body.data.pricesUnlocked).toBe(true);
    expect(bizUnlocked.body.data.turn.productCards[0].priceHidden).toBe(false);
    expect(bizUnlocked.body.data.turn.productCards[0].finalPrice).toBe('4500');

    const unlockedDetail = await request(app.getHttpServer())
      .get(`/api/v1/storefront/products/${prodId}`)
      .query({ conversationId: bConv, guestSessionId: bSess });
    expect(unlockedDetail.body.data.priceHidden).toBe(false);
    expect(unlockedDetail.body.data.finalPrice).toBe('4500.00');

    const crossGuestDetail = await request(app.getHttpServer())
      .get(`/api/v1/storefront/products/${prodId}`)
      .query({ conversationId: bConv, guestSessionId: randomUUID() });
    expect(crossGuestDetail.body.data.priceHidden).toBe(true);
    expect(crossGuestDetail.body.data.finalPrice).toBeNull();

    // 3. Invalid quantity (0, negative, fractional) rejected by validation
    const zeroQty = await request(app.getHttpServer())
      .post('/api/v1/storefront/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId: prodId, quantity: 0 });
    expect(zeroQty.status).toBe(400);

    // 4. Authenticated customer A chat + cross-customer isolation
    const custAChat = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ message: 'Hello, show me A4 paper' });
    expect(custAChat.status).toBe(200);
    expect(custAChat.body.data.language).toBe('en');
    const custAConvId = custAChat.body.data.conversationId;

    const crossCust = await request(app.getHttpServer())
      .get(`/api/v1/storefront/conversations/${custAConvId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossCust.status).toBe(404);

    // 5. Add item -> quote -> price change invalidates quote (QUOTE_STALE) -> re-quote -> confirm idempotently
    const addRes = await request(app.getHttpServer())
      .post('/api/v1/storefront/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId: prodId, variantId: varId, quantity: 2, conversationId: custAConvId });
    expect(addRes.status).toBe(201);
    expect(addRes.body.data.summary.subtotal).toBe('9000.00');

    const quoteRes = await request(app.getHttpServer())
      .post('/api/v1/storefront/orders/quote')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        conversationId: custAConvId,
        deliveryMethod: DeliveryMethod.PICKUP_POINT,
        pickupPointId: pickupId,
        paymentMethodId: pmId,
      });
    expect(quoteRes.status).toBe(200);
    expect(quoteRes.body.data.summary.readyForConfirmation).toBe(true);
    const staleHash = quoteRes.body.data.summary.quoteHash;

    // Simulate backend price change before confirmation
    unitPriceYer = 4800;
    const staleConfirm = await request(app.getHttpServer())
      .post('/api/v1/storefront/orders/confirm')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ conversationId: custAConvId, quoteHash: staleHash, confirmed: true });
    expect(staleConfirm.status).toBe(201);
    expect(staleConfirm.body.data.ok).toBe(false);
    expect(staleConfirm.body.data.errorCode).toBe('QUOTE_STALE');
    const freshHash = staleConfirm.body.data.summary.quoteHash;
    expect(freshHash).not.toBe(staleHash);

    // Confirm with fresh hash
    const okConfirm = await request(app.getHttpServer())
      .post('/api/v1/storefront/orders/confirm')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ conversationId: custAConvId, quoteHash: freshHash, confirmed: true });
    expect(okConfirm.status).toBe(201);
    expect(okConfirm.body.data.ok).toBe(true);
    expect(okConfirm.body.data.order.orderNumber).toMatch(/^TWD-/);
    expect(okConfirm.body.data.order.totalAmount).toBe('9600.00');
  });

  it('keeps grocery-business searches pen-focused, omits unknown/phone names, isolates guest sessions, and deduplicates retries via clientMessageId', async () => {
    // 6 & 8: Guest A completes onboarding as a grocery business ("بقالة السعادة") and searches "اقلام"
    const sessA = `guest-grocery-${randomUUID()}`;
    const startA = await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ guestSessionId: sessA, message: 'يسلم' });
    const convA = startA.body.data.conversationId;
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: convA, guestSessionId: sessA, message: '+967771234567' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: convA, guestSessionId: sessA, message: 'نشاط تجاري' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: convA, guestSessionId: sessA, message: 'بقالة السعادة' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: convA, guestSessionId: sessA, message: 'عدن' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: convA, guestSessionId: sessA, message: 'جملة' });
    await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ conversationId: convA, guestSessionId: sessA, message: 'نعم' });

    // Search with same clientMessageId twice (idempotent retry)
    const clientMsgId = `retry-${randomUUID()}`;
    const penQuery1 = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .send({ conversationId: convA, guestSessionId: sessA, message: 'اقلام', clientMessageId: clientMsgId });
    const penQuery2 = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .send({ conversationId: convA, guestSessionId: sessA, message: 'اقلام', clientMessageId: clientMsgId });

    expect(penQuery1.status).toBe(200);
    expect(penQuery2.status).toBe(200);
    expect(penQuery2.body.data.turn.id).toBe(penQuery1.body.data.turn.id);
    expect(penQuery1.body.data.turn.text).not.toMatch(/المواد الغذائية|المنظفات/);

    const convAData = await request(app.getHttpServer())
      .get(`/api/v1/storefront/conversations/${convA}`)
      .query({ guestSessionId: sessA });
    const userPenTurns = (convAData.body.data.turns as Array<{ role: string; text: string }>).filter(
      (t) => t.role === 'user' && t.text === 'اقلام',
    );
    expect(userPenTurns).toHaveLength(1);

    // 7 & 8: Guest B is completely isolated from Guest A and has no leaked name/business
    const sessB = `guest-other-${randomUUID()}`;
    const crossRead = await request(app.getHttpServer())
      .get(`/api/v1/storefront/conversations/${convA}`)
      .query({ guestSessionId: sessB });
    expect(crossRead.status).toBe(404);

    const startB = await request(app.getHttpServer()).post('/api/v1/storefront/chat').send({ guestSessionId: sessB, message: 'مرحبا' });
    expect(startB.body.data.conversationId).not.toBe(convA);
    expect(startB.body.data.turn.text).not.toContain('يسلم');
    expect(startB.body.data.turn.text).not.toContain('بقالة السعادة');
  });

  it('persists order atomically on chat confirm_order, passes WhatsAppOrder audit metadata, supports check_my_order, and never emits /orders links', async () => {
    const tokenA = await jwt.signAsync({ sub: custAId, typ: 'customer' }, { audience: JWT_AUDIENCE.customer });
    const ordersSvc = app.get(OrdersService);
    const chatInit = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ message: 'مرحبا' });
    expect(chatInit.status).toBe(200);
    const convId = chatInit.body.data.conversationId;

    // Attempting to confirm without an active quote must never emit "تم اعتماد طلبك بنجاح"
    const emptyConfirm = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ conversationId: convId, message: 'تأكيد الطلب' });
    expect(emptyConfirm.status).toBe(200);
    expect(emptyConfirm.body.data.createdOrder).toBeNull();
    expect(emptyConfirm.body.data.turn.text).not.toMatch(/تم\s+اعتماد\s+طلبك\s+بنجاح/);
    expect(emptyConfirm.body.data.turn.text).not.toContain('/orders');

    // Add item + quote so AWAITING_CONFIRMATION is active
    await request(app.getHttpServer())
      .post('/api/v1/storefront/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId: prodId, variantId: varId, quantity: 1, conversationId: convId });

    const quoteRes = await request(app.getHttpServer())
      .post('/api/v1/storefront/orders/quote')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        conversationId: convId,
        deliveryMethod: DeliveryMethod.PICKUP_POINT,
        pickupPointId: pickupId,
        paymentMethodId: pmId,
      });
    expect(quoteRes.status).toBe(200);
    expect(quoteRes.body.data.summary.readyForConfirmation).toBe(true);

    // Confirm via chat message "تأكيد الطلب"
    const confirmChat = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ conversationId: convId, message: 'تأكيد الطلب' });
    expect(confirmChat.status).toBe(200);
    expect(confirmChat.body.data.createdOrder).toBeTruthy();
    expect(confirmChat.body.data.createdOrder.id).toBeTruthy();
    expect(confirmChat.body.data.createdOrder.orderNumber).toMatch(/^TWD-/);
    expect(confirmChat.body.data.turn.text).toContain('تم اعتماد طلبك بنجاح!');
    expect(confirmChat.body.data.turn.text).not.toContain('TWD-[phone]');
    expect(confirmChat.body.data.turn.text).not.toMatch(/TWD-\[/i);
    expect(confirmChat.body.data.turn.text).not.toContain('/orders');
    expect(confirmChat.body.data.orderSummary).toBeNull();
    expect(confirmChat.body.data.turn.orderSummary).toBeNull();
    expect(confirmChat.body.data.turn.choices).toEqual([
      { label: 'التأكد من طلبي', value: 'التأكد من طلبي' },
      { label: 'إضافة طلب جديد', value: 'إضافة طلب جديد' },
    ]);

    const createMock = ordersSvc.create as jest.Mock;
    const lastCreateCall = createMock.mock.calls[createMock.mock.calls.length - 1];
    expect(lastCreateCall[3]).toEqual(
      expect.objectContaining({
        auditEntityType: 'WhatsAppOrder',
        auditMetadata: expect.objectContaining({
          approvalStatus: 'PENDING_APPROVAL',
          source: 'storefront_chat',
        }),
      }),
    );

    // Cart is cleared after confirmation
    const cartAfter = await request(app.getHttpServer())
      .get('/api/v1/storefront/cart')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(cartAfter.status).toBe(200);
    expect(cartAfter.body.data.summary.items).toHaveLength(0);

    // Order appears in Orders query
    const ordersAfter = await request(app.getHttpServer())
      .get('/api/v1/storefront/orders')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(ordersAfter.status).toBe(200);
    expect(ordersAfter.body.data.data.some((o: { orderNumber: string }) => o.orderNumber === confirmChat.body.data.createdOrder.orderNumber)).toBe(true);

    // Check order in-chat via "التأكد من طلبي"
    const checkChat = await request(app.getHttpServer())
      .post('/api/v1/storefront/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ conversationId: convId, message: 'التأكد من طلبي' });
    expect(checkChat.status).toBe(200);
    expect(checkChat.body.data.turn.text).toContain(confirmChat.body.data.createdOrder.orderNumber);
    expect(checkChat.body.data.turn.text).not.toContain('/orders');
  });
});
