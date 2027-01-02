/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { DeliveryMethod, InvoiceDeliveryStatus, PaymentMethod, Prisma, WholesaleQualificationStatus } from '@prisma/client';
import { createHmac } from 'crypto';
import { JWT_ACCEPTED_AUDIENCES, JWT_ACCEPTED_ISSUERS, JWT_AUDIENCE, JWT_ISSUER } from '../../common/types/principal';
import { DEFAULT_DELIVERY_METHODS } from '../delivery/delivery.constants';
import { COMMERCE_SYSTEM_PROMPT, detectMessageLanguage, isExplicitConfirmationMessage } from './gemini-commerce.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppWebhookController } from './whatsapp.controller';
import { WhatsAppCommerceToolsService, type ToolExecutionContext } from './whatsapp-commerce.tools';
import { WhatsAppService, formatProductCaption } from './whatsapp.service';
import {
  isValidMetaPayloadShape,
  normalizeWaId,
  parseMetaTimestamp,
  parseWebhookEvents,
  verifyMetaSignature,
  waPhoneCandidates,
} from './whatsapp.types';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('WhatsApp helpers & signature verification', () => {
  it('verifies Meta HMAC-SHA256 webhook signatures strictly against rawBody', () => {
    const secret = 'test-app-secret-123';
    const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] }));
    const validSig = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

    expect(verifyMetaSignature(raw, validSig, secret)).toBe(true);
    expect(verifyMetaSignature(raw, 'sha256=' + '0'.repeat(64), secret)).toBe(false);
    expect(verifyMetaSignature(raw, undefined, secret)).toBe(false);
    expect(verifyMetaSignature(Buffer.from('tampered'), validSig, secret)).toBe(false);
    expect(verifyMetaSignature(raw, validSig, '')).toBe(false);
    const emptySig = `sha256=${createHmac('sha256', secret).update(Buffer.alloc(0)).digest('hex')}`;
    expect(verifyMetaSignature(Buffer.alloc(0), emptySig, secret)).toBe(false);
  });

  it('parses inbound text, image, interactive replies, and status updates with dedup keys', () => {
    const events = parseWebhookEvents({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '123456' },
                contacts: [{ wa_id: '+967 771 918 046', profile: { name: 'Anwer' } }],
                messages: [
                  { id: 'wamid.1', from: '967771918046', type: 'text', text: { body: 'أريد ورق A4' } },
                  {
                    id: 'wamid.2',
                    from: '967771918046',
                    type: 'interactive',
                    interactive: { type: 'button_reply', button_reply: { id: 'CONFIRM_ORDER:abc', title: 'تأكيد الطلب' } },
                  },
                  {
                    id: 'wamid.3',
                    from: '967771918046',
                    type: 'image',
                    image: { id: 'media-9', mime_type: 'image/jpeg', caption: 'هل يوجد مثله؟' },
                  },
                ],
                statuses: [
                  { id: 'wamid.out1', status: 'delivered', timestamp: '1700000100', recipient_id: '967771918046' },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(events).toHaveLength(4);
    expect(events[0]).toMatchObject({ kind: 'message', dedupKey: 'msg:wamid.1', profileName: 'Anwer', messageType: 'TEXT' });
    expect(events[1]).toMatchObject({ kind: 'message', interactiveId: 'CONFIRM_ORDER:abc', messageType: 'INTERACTIVE' });
    expect(events[2]).toMatchObject({ kind: 'message', mediaId: 'media-9', messageType: 'IMAGE' });
    expect(events[3]).toMatchObject({ kind: 'status', dedupKey: 'status:wamid.out1:DELIVERED:1700000100', status: 'DELIVERED' });
  });

  it('normalizes phone candidates and detects Arabic/English confirmation intent', () => {
    expect(normalizeWaId('+967-771-918-046')).toBe('967771918046');
    expect(waPhoneCandidates('967771918046')).toEqual(expect.arrayContaining(['967771918046', '+967771918046', '771918046', '0771918046']));
    expect(detectMessageLanguage('مرحبا أريد طلب')).toBe('ar');
    expect(detectMessageLanguage('Hello I want paper')).toBe('en');
    expect(isExplicitConfirmationMessage('نعم أؤكد الطلب')).toBe(true);
    expect(isExplicitConfirmationMessage('Confirm')).toBe(true);
    expect(isExplicitConfirmationMessage('كم سعر التوصيل؟')).toBe(false);
    expect(isExplicitConfirmationMessage('clicked', 'CONFIRM_ORDER:hash')).toBe(true);
  });

  it('formats Arabic and English product captions cleanly without exceeding WhatsApp limits', () => {
    const caption = formatProductCaption(
      {
        productId: 'p1',
        slug: 'a4-paper',
        nameEn: 'Double A Paper',
        nameAr: 'ورق تصوير A4',
        shortDescEn: '80gsm 500 sheets',
        shortDescAr: '80 جرام 500 ورقة',
        priceYER: '4500.00',
        originalPriceYER: '5000.00',
        discountPercent: 10,
        currency: 'YER',
        inStock: true,
        availableQuantity: 25,
        imageUrl: 'https://cdn.example.com/a4.png',
        variants: [],
      },
      'ar',
    );
    expect(caption).toContain('ورق تصوير A4');
    expect(caption).toContain('4500.00 ر.ي');
    expect(caption).toContain('25');
  });

  it('validates Meta payload shape, timestamps, messages subscription, unsupported types, and malformed entries safely', () => {
    expect(isValidMetaPayloadShape(null)).toBe(false);
    expect(isValidMetaPayloadShape([])).toBe(false);
    expect(isValidMetaPayloadShape({ object: 'instagram' })).toBe(false);
    expect(isValidMetaPayloadShape({ object: 'whatsapp_business_account', entry: 'bad' })).toBe(false);
    expect(isValidMetaPayloadShape({ object: 'whatsapp_business_account', entry: [] })).toBe(true);

    expect(parseMetaTimestamp('1735320000')).toEqual({
      timestamp: '1735320000',
      timestampIso: '2024-12-27T17:20:00.000Z',
    });
    expect(parseMetaTimestamp('not-a-timestamp')).toEqual({});

    const events = parseWebhookEvents({
      object: 'whatsapp_business_account',
      entry: [
        null as any,
        {
          changes: [
            null as any,
            { field: 'account_update', value: { messages: [{ id: 'wamid.ignored', from: '967771918046', type: 'text', text: { body: 'x' } }] } },
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                messages: [
                  null as any,
                  { id: 'wamid.badfrom', from: '123', type: 'text', text: { body: 'short' } },
                  { id: 'wamid.audio1', from: '967771918046', timestamp: '1735320000', type: 'audio', audio: { id: 'aud-1' } } as any,
                  { id: 'wamid.txt1', from: '+967 771 918 046', timestamp: 'invalid', type: 'text', text: { body: '  مرحبا  ' } },
                ],
                statuses: 'not-an-array' as any,
              },
            },
          ],
        },
      ],
    });

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      kind: 'message',
      externalMessageId: 'wamid.audio1',
      waId: '967771918046',
      messageType: 'SYSTEM',
      rawMessageType: 'audio',
      supported: false,
      textBody: '',
      timestamp: '1735320000',
      timestampIso: '2024-12-27T17:20:00.000Z',
    });
    expect(events[1]).toMatchObject({
      kind: 'message',
      externalMessageId: 'wamid.txt1',
      waId: '967771918046',
      messageType: 'TEXT',
      rawMessageType: 'text',
      supported: true,
      textBody: 'مرحبا',
      timestamp: undefined,
    });
  });
});

describe('WhatsAppClient media safety', () => {
  it('skips non-HTTPS image URLs and sends caption as text instead', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: 'wamid.text1' }] }),
    } as Response);

    const cfg = new ConfigService({
      whatsapp: {
        enabled: true,
        accessToken: 'token',
        phoneNumberId: '123456',
        apiVersion: 'v21.0',
        graphBaseUrl: 'https://graph.facebook.com',
      },
    });
    const client = new WhatsAppClient(cfg);
    const res = await client.sendImage('967771918046', 'http://localhost:4000/images/a.png', 'Product A - 1000 YER');

    expect(res.status).toBe('SENT');
    const body = JSON.parse(String((fetchSpy.mock.calls[0][1] as RequestInit).body));
    expect(body.type).toBe('text');
    expect(body.text.body).toBe('Product A - 1000 YER');
    fetchSpy.mockRestore();
  });

  it('enforces verified test recipients, tags TEST MODE, and sends hello_world templates in sandbox mode', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: 'wamid.sandbox.1' }] }),
    } as Response);

    const cfg = new ConfigService({
      whatsapp: {
        enabled: true,
        sandboxMode: true,
        testRecipients: ['967771918046'],
        accessToken: 'sandbox-token',
        phoneNumberId: '1526680273863603',
        apiVersion: 'v25.0',
        graphBaseUrl: 'https://graph.facebook.com',
      },
    });
    const client = new WhatsAppClient(cfg);

    // Unverified recipient is blocked before calling Meta Graph API
    const blocked = await client.sendText('967700000000', 'Hello');
    expect(blocked).toMatchObject({ status: 'FAILED', errorCode: 'SANDBOX_UNVERIFIED_RECIPIENT' });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Verified recipient receives hello_world template on v25.0
    const tplRes = await client.sendTemplate('967771918046', 'hello_world', 'en_US');
    expect(tplRes).toEqual({ externalMessageId: 'wamid.sandbox.1', status: 'SENT' });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/1526680273863603/messages',
      expect.objectContaining({ method: 'POST' }),
    );

    // Outbound text & interactive messages carry explicit TEST MODE markers
    await client.sendText('+967 771 918 046', 'Wholesale reply');
    const textPayload = JSON.parse(String((fetchSpy.mock.calls[1][1] as RequestInit).body));
    expect(textPayload.text.body).toBe('[TEST MODE]\nWholesale reply');

    await client.sendInteractiveButtons('967771918046', 'Choose option', [{ id: 'OPT_1', title: 'Yes' }]);
    const btnPayload = JSON.parse(String((fetchSpy.mock.calls[2][1] as RequestInit).body));
    expect(btnPayload.interactive.body.text).toContain('[TEST MODE]');
    expect(btnPayload.interactive.footer.text).toContain('TEST MODE');

    await client.sendInteractiveList('967771918046', 'Select payment method', 'Choose', [
      { title: 'Methods', rows: [{ id: 'PM_1', title: 'Cash on Delivery', description: 'Pay upon delivery' }] },
    ]);
    const listPayload = JSON.parse(String((fetchSpy.mock.calls[3][1] as RequestInit).body));
    expect(listPayload.interactive.type).toBe('list');
    expect(listPayload.interactive.body.text).toContain('[TEST MODE]');
    expect(listPayload.interactive.footer.text).toContain('TEST MODE');
    expect(listPayload.interactive.action.sections[0].rows[0].id).toBe('PM_1');

    fetchSpy.mockRestore();
  });
});

describe('WhatsAppCommerceToolsService safeguards', () => {
  const validProdId = '11111111-1111-4111-8111-111111111111';
  const validCustId = '22222222-2222-4222-8222-222222222222';
  const convId = '33333333-3333-4333-8333-333333333333';

  function buildTools(overrides: Record<string, any> = {}) {
    const logs: any[] = [];
    const prisma = {
      product: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      category: { findFirst: jest.fn().mockResolvedValue(null) },
      cartItem: { findMany: jest.fn().mockResolvedValue([]) },
      order: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      aiToolLog: { create: jest.fn(async ({ data }) => { logs.push(data); return data; }) },
      auditLog: { create: jest.fn(async ({ data }) => data) },
      ...(overrides.prisma ?? {}),
    };
    const tools = new WhatsAppCommerceToolsService(
      prisma as any,
      new ConfigService({ publicUrl: 'https://api.tawreedpluse.ye', storage: { driver: 'database' } }),
      overrides.productsPublic ?? ({ list: jest.fn(), get: jest.fn() } as any),
      overrides.cart ?? ({ get: jest.fn(), add: jest.fn(), update: jest.fn(), remove: jest.fn(), clear: jest.fn() } as any),
      overrides.delivery ?? ({ listEnabledMethods: jest.fn().mockResolvedValue([]), listPublicPickupPoints: jest.fn().mockResolvedValue({ data: [] }), resolveDeliverySelection: jest.fn() } as any),
      overrides.paymentMethods ?? ({ listCustomerMethods: jest.fn().mockResolvedValue([]), resolveForCheckout: jest.fn() } as any),
      overrides.coupons ?? ({ evaluate: jest.fn() } as any),
      overrides.settings ?? ({ getStore: jest.fn().mockResolvedValue({ defaultShippingFee: '0.00', freeShippingThreshold: null, taxRatePercent: 0, maxQuantityPerItem: 20 }) } as any),
      overrides.orders ?? ({ create: jest.fn() } as any),
      overrides.waCustomers ?? ({ updateConversationDraft: jest.fn() } as any),
      overrides.qualification ?? ({ assertEligible: jest.fn().mockResolvedValue({ id: validCustId }) } as any),
    );
    return { tools, logs, prisma };
  }

  function baseCtx(partial: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
    return {
      conversationId: convId,
      customerId: validCustId,
      lang: 'ar',
      model: 'gemini-flash-lite-latest',
      allowOrderConfirmation: false,
      discoveredProducts: new Map(),
      draftCheckout: {},
      ...partial,
    };
  }

  it('rejects invalid product IDs and unavailable products, and logs tool failures', async () => {
    const { tools, logs } = buildTools({
      cart: {
        add: jest.fn().mockRejectedValue(new NotFoundException('Product is not available')),
      },
    });

    const bad = await tools.executeTool('add_to_cart', { productId: 'not-a-uuid', quantity: 1 }, baseCtx());
    expect(bad).toMatchObject({ ok: false, errorCode: 'INVALID_PRODUCT_ID' });

    const unavailable = await tools.executeTool('check_inventory', { productId: validProdId }, baseCtx());
    expect(unavailable).toMatchObject({ ok: false, errorCode: 'PRODUCT_UNAVAILABLE' });

    const addUnavailable = await tools.executeTool('add_to_cart', { productId: validProdId, quantity: 1 }, baseCtx());
    expect(addUnavailable).toMatchObject({ ok: false, errorCode: 'HTTP_404' });

    expect(logs).toHaveLength(3);
    expect(logs.every((l) => l.success === false)).toBe(true);
  });

  it('rejects confirm_order without explicit confirmation and when prices/totals change since quote', async () => {
    const cartRow = {
      id: 'ci-1',
      customerId: validCustId,
      productId: validProdId,
      variantId: null,
      quantity: 2,
      product: {
        id: validProdId,
        sellingPriceYER: D('1500.00'),
        discountPriceYER: null,
        stockQuantity: 10,
        reservedQuantity: 0,
      },
      variant: null,
    };

    const { tools, prisma } = buildTools({
      prisma: {
        cartItem: { findMany: jest.fn().mockResolvedValue([cartRow]) },
      },
      cart: {
        get: jest.fn().mockResolvedValue({
          items: [
            {
              id: 'ci-1',
              quantity: 2,
              unitPrice: '1500.00',
              lineTotal: '3000.00',
              available: 10,
              issue: null,
              product: { id: validProdId, name: 'Product' },
              variant: null,
            },
          ],
          summary: { itemCount: 2, subtotal: '3000.00', shippingFee: '500.00', taxAmount: '0.00', total: '3500.00', currency: 'YER', freeShippingThreshold: null, hasIssues: false },
        }),
      },
      delivery: {
        listEnabledMethods: jest.fn().mockResolvedValue([]),
        listPublicPickupPoints: jest.fn().mockResolvedValue({ data: [] }),
        resolveDeliverySelection: jest.fn().mockResolvedValue({
          deliveryMethod: DeliveryMethod.HOME_DELIVERY,
          pickupPointId: null,
          deliveryFee: D('500.00'),
          legacyAddressMode: false,
          deliveryDetails: { city: 'Aden', area: 'Khormaksar', street: 'Airport Rd', buildingDetails: '1', contactPhone: '771918046' },
          pickupPoint: null,
          shippingAddressSnapshot: {},
          deliveryMethodSnapshot: {},
        }),
      },
      paymentMethods: {
        listCustomerMethods: jest.fn().mockResolvedValue([]),
        resolveForCheckout: jest.fn().mockResolvedValue({
          paymentMethodId: '50000000-0000-4000-8000-000000000001',
          legacyMethod: PaymentMethod.CASH_ON_DELIVERY,
          paymentFee: D('0.00'),
          snapshot: { code: 'cod', nameEn: 'Cash', nameAr: 'كاش', instructionsEn: null, instructionsAr: null },
        }),
      },
    });

    // 1. Cannot confirm when allowOrderConfirmation is false
    const denied = await tools.executeTool('confirm_order', { confirmed: true }, baseCtx({ allowOrderConfirmation: false }));
    expect(denied).toMatchObject({ ok: false, errorCode: 'EXPLICIT_CONFIRMATION_REQUIRED' });

    // 2. Calculate cart to produce a quote hash
    const ctx = baseCtx({ allowOrderConfirmation: true });
    const quoted = await tools.executeTool(
      'calculate_cart',
      { deliveryMethod: 'HOME_DELIVERY', city: 'Aden', area: 'Khormaksar', street: 'Airport Rd', buildingDetails: '1', contactPhone: '771918046', paymentMethodId: '50000000-0000-4000-8000-000000000001' },
      ctx,
    );
    expect(quoted.readyToConfirm).toBe(true);
    expect(ctx.draftCheckout.confirmationHash).toBeDefined();

    // 3. Price changes in DB before customer confirms!
    cartRow.product.sellingPriceYER = D('2000.00');
    const changed = await tools.executeTool('confirm_order', { confirmed: true }, ctx);
    expect(changed).toMatchObject({ ok: false, errorCode: 'QUOTE_CHANGED' });
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
  });

  it('scopes get_order_status strictly to customerId (customer isolation)', async () => {
    const { tools, prisma } = buildTools();
    const res = await tools.executeTool('get_order_status', { orderNumber: 'SHL-261227-99999' }, baseCtx());
    expect(res).toMatchObject({ ok: false, errorCode: 'ORDER_NOT_FOUND' });
    expect(prisma.order.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orderNumber: 'SHL-261227-99999', customerId: validCustId },
      }),
    );
  });

  it('surfaces insufficient stock errors cleanly when cart.add throws BadRequestException', async () => {
    const { tools } = buildTools({
      cart: {
        add: jest.fn().mockRejectedValue(new BadRequestException('Only 2 item(s) available')),
      },
    });
    const res = await tools.executeTool('add_to_cart', { productId: validProdId, quantity: 5 }, baseCtx());
    expect(res).toMatchObject({ ok: false, errorCode: 'HTTP_400', message: 'Only 2 item(s) available' });
  });

  it('blocks all commerce tools with HTTP_403 when customer fails wholesale qualification', async () => {
    const { tools, prisma } = buildTools({
      qualification: {
        assertEligible: jest.fn().mockRejectedValue(new ForbiddenException('Wholesale qualification required')),
      },
    });
    const res1 = await tools.executeTool('search_products', { query: 'paper' }, baseCtx());
    const res2 = await tools.executeTool('calculate_cart', {}, baseCtx());
    const res3 = await tools.executeTool('confirm_order', { confirmed: true }, baseCtx({ allowOrderConfirmation: true }));
    expect(res1).toMatchObject({ ok: false, errorCode: 'HTTP_403' });
    expect(res2).toMatchObject({ ok: false, errorCode: 'HTTP_403' });
    expect(res3).toMatchObject({ ok: false, errorCode: 'HTTP_403' });
    expect(prisma.product.findFirst).not.toHaveBeenCalled();
  });

  it('supports update_cart, remove_from_cart, and calculates subtotal + delivery_fee - discount = total', async () => {
    const itemId = '44444444-4444-4444-8444-444444444444';
    const pmId = '50000000-0000-4000-8000-000000000001';
    const cartRow = {
      id: itemId,
      customerId: validCustId,
      productId: validProdId,
      variantId: null,
      quantity: 3,
      product: {
        id: validProdId,
        sellingPriceYER: D('2000.00'),
        discountPriceYER: null,
        stockQuantity: 20,
        reservedQuantity: 0,
      },
      variant: null,
    };

    const cartMock = {
      get: jest.fn().mockResolvedValue({
        items: [
          {
            id: itemId,
            quantity: 3,
            unitPrice: '2000.00',
            lineTotal: '6000.00',
            available: 20,
            issue: null,
            product: { id: validProdId, name: 'Product' },
            variant: null,
          },
        ],
        summary: { itemCount: 3, subtotal: '6000.00', shippingFee: '0.00', taxAmount: '0.00', total: '6000.00', currency: 'YER', freeShippingThreshold: null, hasIssues: false },
      }),
      add: jest.fn(),
      update: jest.fn().mockResolvedValue({
        items: [{ id: itemId, quantity: 3, unitPrice: '2000.00', lineTotal: '6000.00', available: 20, issue: null, product: { id: validProdId, name: 'Product' }, variant: null }],
        summary: { itemCount: 3, subtotal: '6000.00', shippingFee: '0.00', taxAmount: '0.00', total: '6000.00', currency: 'YER', freeShippingThreshold: null, hasIssues: false },
      }),
      remove: jest.fn().mockResolvedValue({
        items: [],
        summary: { itemCount: 0, subtotal: '0.00', shippingFee: '0.00', taxAmount: '0.00', total: '0.00', currency: 'YER', freeShippingThreshold: null, hasIssues: false },
      }),
      clear: jest.fn().mockResolvedValue(undefined),
    };

    const { tools } = buildTools({
      prisma: { cartItem: { findMany: jest.fn().mockResolvedValue([cartRow]) } },
      cart: cartMock,
      coupons: {
        evaluate: jest.fn().mockResolvedValue({
          discount: D('500.00'),
          coupon: { code: 'SAVE500', discountType: 'FIXED', discountValue: D('500.00'), maxDiscount: null },
        }),
      },
      delivery: {
        listEnabledMethods: jest.fn().mockResolvedValue([]),
        listPublicPickupPoints: jest.fn().mockResolvedValue({ data: [] }),
        resolveDeliverySelection: jest.fn().mockResolvedValue({
          deliveryMethod: DeliveryMethod.HOME_DELIVERY,
          pickupPointId: null,
          deliveryFee: D('750.00'),
          legacyAddressMode: false,
          deliveryDetails: { city: 'Aden', area: 'Khormaksar', street: 'Airport Rd', buildingDetails: '1', contactPhone: '771918046' },
          pickupPoint: null,
          shippingAddressSnapshot: {},
          deliveryMethodSnapshot: {},
        }),
      },
      paymentMethods: {
        listCustomerMethods: jest.fn().mockResolvedValue([]),
        resolveForCheckout: jest.fn().mockResolvedValue({
          paymentMethodId: pmId,
          legacyMethod: PaymentMethod.CASH_ON_DELIVERY,
          paymentFee: D('0.00'),
          snapshot: { code: 'cod', nameEn: 'Cash', nameAr: 'كاش', instructionsEn: null, instructionsAr: null },
        }),
      },
    });

    const updated = await tools.executeTool('update_cart', { itemId, quantity: 3 }, baseCtx());
    expect(updated).toMatchObject({ ok: true });
    expect(cartMock.update).toHaveBeenCalledWith(validCustId, itemId, 3, 'ar');

    const quoted = await tools.executeTool(
      'calculate_cart',
      {
        deliveryMethod: 'HOME_DELIVERY',
        city: 'Aden',
        area: 'Khormaksar',
        street: 'Airport Rd',
        buildingDetails: '1',
        contactPhone: '771918046',
        paymentMethodId: pmId,
        couponCode: 'SAVE500',
      },
      baseCtx(),
    );
    expect(quoted.readyToConfirm).toBe(true);
    // 6000.00 subtotal + 750.00 delivery - 500.00 discount = 6250.00
    expect(quoted.quote).toMatchObject({
      subtotal: '6000.00',
      shippingFee: '750.00',
      discountAmount: '500.00',
      totalAmount: '6250.00',
      couponCode: 'SAVE500',
    });

    const removed = await tools.executeTool('remove_from_cart', { itemId }, baseCtx());
    expect(removed).toMatchObject({ ok: true });
    expect(cartMock.remove).toHaveBeenCalledWith(validCustId, itemId, 'ar');

    const cleared = await tools.executeTool('remove_from_cart', { clearAll: true }, baseCtx());
    expect(cleared).toMatchObject({ ok: true, cleared: true });
    expect(cartMock.clear).toHaveBeenCalledWith(validCustId);
  });
});

describe('Tawreed Plus branding, delivery defaults, JWT migration & PDF invoices', () => {
  it('uses tawreed-* JWT claims while preserving legacy shely-* compatibility and free default delivery', () => {
    expect(JWT_AUDIENCE).toEqual({ admin: 'tawreed-admin', customer: 'tawreed-customer' });
    expect(JWT_ISSUER).toBe('tawreed-api');
    expect(JWT_ACCEPTED_ISSUERS).toEqual(expect.arrayContaining(['tawreed-api', 'shely-api']));
    expect(JWT_ACCEPTED_AUDIENCES.admin).toEqual(expect.arrayContaining(['tawreed-admin', 'shely-admin']));
    expect(JWT_ACCEPTED_AUDIENCES.customer).toEqual(expect.arrayContaining(['tawreed-customer', 'shely-customer']));
    for (const def of DEFAULT_DELIVERY_METHODS) {
      expect(def.fee).toBe('0.00');
    }
  });

  it('generates a valid PDF invoice buffer and skips unconfigured admin WhatsApp safely without cancelling orders', async () => {
    const orderRow = {
      id: 'ord-1',
      orderNumber: 'TWD-261227-10001',
      placedAt: new Date('2026-12-27T10:00:00Z'),
      subtotal: D('9000.00'),
      discountAmount: D('500.00'),
      shippingFee: D('0.00'),
      taxAmount: D('0.00'),
      paymentFeeSnapshot: D('0.00'),
      totalAmount: D('8500.00'),
      currency: 'YER',
      deliveryMethod: 'HOME_DELIVERY',
      shippingAddress: { city: 'Aden', area: 'Khormaksar' },
      customer: {
        id: 'cust-1',
        fullName: 'Al-Amal Trading',
        phone: '+967771234567',
        email: null,
        businessName: 'Al-Amal Wholesale Shop',
        businessAddress: 'Aden - Khormaksar',
        qualificationStatus: WholesaleQualificationStatus.ELIGIBLE,
        whatsappAccount: { waId: '967771234567' },
      },
      items: [
        { productNameEn: 'Double A Paper', productNameAr: 'ورق تصوير', variantTitle: null, sku: 'A4-001', quantity: 2, unitPrice: D('4500.00'), totalPrice: D('9000.00') },
      ],
      pickupPoint: null,
    };

    const invoices: any[] = [];
    const prisma = {
      order: { findUnique: jest.fn(async () => orderRow) },
      appSetting: { findUnique: jest.fn(async () => null) }, // No admin WhatsApp configured yet
      orderInvoice: {
        findUnique: jest.fn(async () => invoices[0] ?? null),
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: 'inv-1',
            customerDeliveryStatus: InvoiceDeliveryStatus.PENDING,
            adminDeliveryStatus: InvoiceDeliveryStatus.PENDING,
            ...data,
          };
          invoices.push(row);
          return row;
        }),
        update: jest.fn(async ({ data }: any) => {
          Object.assign(invoices[0], data);
          return invoices[0];
        }),
      },
    };
    const cfg = new ConfigService({ publicUrl: 'https://api.tawreedpluse.ye', storage: { driver: 'database' } });
    const storage = { save: jest.fn(async () => ({ key: 'invoices/inv.pdf', url: '/uploads/invoices/inv.pdf' })) };
    const settings = { getStore: jest.fn(async () => ({ storeNameEn: 'Tawreed Plus', addressEn: 'Aden' })) };
    const waClient = {
      canSend: true,
      uploadMedia: jest.fn(async () => 'wa-media-1'),
      sendDocumentById: jest.fn(async () => ({ externalMessageId: 'wamid.doc.1', status: 'SENT' })),
      sendDocumentByUrl: jest.fn(),
    };

    const service = new InvoicePdfService(prisma as any, cfg, storage as any, settings as any, waClient as any);
    const pdf = await service.generatePdfBuffer('ord-1');
    expect(pdf.invoiceNumber).toBe('INV-TWD-261227-10001');
    expect(pdf.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const report = await service.generateAndDeliver('ord-1', '967771234567');
    expect(report).toMatchObject({
      invoiceNumber: 'INV-TWD-261227-10001',
      customerStatus: InvoiceDeliveryStatus.SENT,
      adminStatus: InvoiceDeliveryStatus.SKIPPED,
    });
    expect(waClient.sendDocumentById).toHaveBeenCalledTimes(1);

    // Calling again does not duplicate customer delivery
    await service.generateAndDeliver('ord-1', '967771234567');
    expect(waClient.sendDocumentById).toHaveBeenCalledTimes(1);
  });
});

describe('WhatsAppService.verifyWebhook GET verification', () => {
  const buildService = (verifyToken: string) =>
    new WhatsAppService(
      {} as any,
      new ConfigService({
        whatsapp: {
          enabled: false,
          autoReplyEnabled: false,
          sandboxMode: false,
          verifyToken,
        },
      }),
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

  it('succeeds when mode=subscribe, token matches via SHA-256 timingSafeEqual, and outbound flags are false', () => {
    const svc = buildService('super-secret-verify-token');
    expect(svc.verifyWebhook('subscribe', 'super-secret-verify-token', 'challenge-999')).toBe('challenge-999');
  });

  it('rejects missing params, invalid mode, missing config, missing challenge, mismatched token, and array values with safe logs', () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const svc = buildService('super-secret-verify-token');
      const unconfigured = buildService('');

      expect(() => svc.verifyWebhook(undefined, undefined, undefined)).toThrow(ForbiddenException);
      expect(() => svc.verifyWebhook('unsubscribe', 'super-secret-verify-token', 'ch-1')).toThrow(ForbiddenException);
      expect(() => unconfigured.verifyWebhook('subscribe', 'super-secret-verify-token', 'ch-1')).toThrow(ForbiddenException);
      expect(() => svc.verifyWebhook('subscribe', 'super-secret-verify-token', '')).toThrow(ForbiddenException);
      expect(() => svc.verifyWebhook('subscribe', 'wrong-token', 'ch-1')).toThrow(ForbiddenException);
      expect(() => svc.verifyWebhook('subscribe', ['super-secret-verify-token', 'extra'], 'ch-1')).toThrow(ForbiddenException);
      expect(() => svc.verifyWebhook('subscribe', 'super-secret-verify-token', ['ch-1', 'ch-2'])).toThrow(ForbiddenException);

      const events = warnSpy.mock.calls.map(([msg]) => JSON.parse(String(msg)));
      expect(events.map((e) => e.reason)).toEqual([
        'missing_query_params',
        'invalid_mode',
        'missing_verify_token_config',
        'missing_challenge',
        'token_mismatch',
        'token_mismatch',
        'missing_challenge',
      ]);
      for (const e of events) {
        expect(e).toMatchObject({ event: 'whatsapp.webhook.get_verification_failed' });
        expect(Object.keys(e).sort()).toEqual(['event', 'hasChallenge', 'hasMode', 'hasToken', 'reason']);
      }
      const serialized = warnSpy.mock.calls.flat().map(String).join('\n');
      expect(serialized).not.toContain('super-secret-verify-token');
      expect(serialized).not.toContain('wrong-token');
      expect(serialized).not.toContain('ch-1');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('documents hub.mode, sensitive hub.verify_token, and hub.challenge as required string query parameters in OpenAPI', async () => {
    const mod = await Test.createTestingModule({
      controllers: [WhatsAppWebhookController],
      providers: [{ provide: WhatsAppService, useValue: {} }],
    }).compile();
    const app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    try {
      const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('tawreed').setVersion('1.0').build());
      const getOp = doc.paths['/api/v1/whatsapp/webhook']?.get;
      expect(getOp).toBeDefined();
      const params = (getOp!.parameters ?? []) as Array<Record<string, any>>;
      expect(params).toHaveLength(3);

      const byName = Object.fromEntries(params.map((p) => [p.name, p]));
      expect(byName['hub.mode']).toMatchObject({
        name: 'hub.mode',
        in: 'query',
        required: true,
        schema: { type: 'string', example: 'subscribe' },
      });
      expect(byName['hub.verify_token']).toMatchObject({
        name: 'hub.verify_token',
        in: 'query',
        required: true,
        schema: { type: 'string', format: 'password' },
      });
      expect(byName['hub.verify_token'].example).toBeUndefined();
      expect(byName['hub.verify_token'].schema.example).toBeUndefined();
      expect(byName['hub.verify_token'].schema.default).toBeUndefined();
      expect(byName['hub.challenge']).toMatchObject({
        name: 'hub.challenge',
        in: 'query',
        required: true,
        schema: { type: 'string', example: '123456789' },
      });

      const postOp = doc.paths['/api/v1/whatsapp/webhook']?.post;
      expect(postOp).toBeDefined();
      const postParams = (postOp!.parameters ?? []) as Array<Record<string, any>>;
      expect(postParams).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'x-hub-signature-256',
            in: 'header',
            required: true,
          }),
        ]),
      );
      expect(postOp!.requestBody).toBeDefined();
      expect((postOp!.responses as Record<string, any>)['401']).toBeDefined();
    } finally {
      await app.close();
    }
  });

  it('parses valid Meta location messages and rejects out-of-range coordinates', () => {
    const events = parseWebhookEvents({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                messages: [
                  {
                    id: 'wamid.loc.ok',
                    from: '967771918046',
                    type: 'location',
                    location: {
                      latitude: 12.7855,
                      longitude: 45.0187,
                      name: 'Khormaksar',
                      address: 'Aden, Khormaksar',
                    },
                  },
                  {
                    id: 'wamid.loc.bad',
                    from: '967771918046',
                    type: 'location',
                    location: {
                      latitude: 999,
                      longitude: 45.0,
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      kind: 'message',
      messageType: 'LOCATION',
      supported: true,
      textBody: 'Aden, Khormaksar',
      location: {
        latitude: 12.7855,
        longitude: 45.0187,
        name: 'Khormaksar',
        address: 'Aden, Khormaksar',
      },
    });
    expect(events[1]).toMatchObject({
      kind: 'message',
      messageType: 'SYSTEM',
      supported: false,
    });
  });

  it('runs deterministic WhatsApp order state machine: add_to_cart:<sku> -> checkout -> location -> confirm_order -> IDLE', async () => {
    const convState: { stage: string; draftCheckout: Record<string, unknown> | null; status: string } = {
      stage: 'IDLE',
      draftCheckout: {},
      status: 'ACTIVE',
    };
    const executeTool = jest.fn(async (name: string, _args: Record<string, unknown>, ctx: Record<string, any>) => {
      if (name === 'add_to_cart') {
        ctx.draftCheckout = {
          ...ctx.draftCheckout,
          orderState: 'CART_BUILDING',
          cartSnapshot: [{ productId: 'prod-1', sku: 'OFF-001', quantity: 1, unitPrice: '2500.00' }],
        };
        convState.stage = 'CART_BUILDING';
        convState.draftCheckout = ctx.draftCheckout;
        return {
          ok: true,
          cart: {
            items: [{ nameAr: 'ورق A4', quantity: 1, unitPrice: '2500.00', lineTotal: '2500.00' }],
            summary: { itemCount: 1, total: '2500.00', currency: 'YER' },
          },
        };
      }
      if (name === 'set_delivery_address') {
        ctx.draftCheckout = {
          ...ctx.draftCheckout,
          orderState: 'AWAITING_PAYMENT_METHOD',
          deliveryAddressText: _args.addressText,
        };
        convState.stage = 'AWAITING_PAYMENT_METHOD';
        convState.draftCheckout = ctx.draftCheckout;
        return { ok: true, orderState: 'AWAITING_PAYMENT_METHOD', hasAddress: true };
      }
      if (name === 'set_payment_method' || name === 'calculate_cart') {
        const hasAddress = Boolean(ctx.draftCheckout?.deliveryAddressText);
        const hasPayment = name === 'set_payment_method' || Boolean(ctx.draftCheckout?.paymentMethodCode);
        const ready = hasAddress && hasPayment;
        ctx.draftCheckout = {
          ...ctx.draftCheckout,
          orderState: ready ? 'AWAITING_CONFIRMATION' : hasAddress ? 'AWAITING_PAYMENT_METHOD' : 'CART_BUILDING',
          paymentMethodCode: (_args.paymentMethod as string) ?? ctx.draftCheckout?.paymentMethodCode,
          confirmationHash: ready ? 'hash-123' : undefined,
          confirmationIdempotencyKey: ready ? 'wa:conv-1:hash-123' : undefined,
          quotedTotalYER: '2500.00',
          quotedCurrency: 'YER',
        };
        convState.stage = ctx.draftCheckout.orderState as string;
        convState.status = ready ? 'AWAITING_CONFIRMATION' : 'ACTIVE';
        convState.draftCheckout = ctx.draftCheckout;
        return {
          ok: true,
          readyToConfirm: ready,
          cart: {
            items: [{ nameAr: 'ورق A4', quantity: 1, unitPrice: '2500.00', lineTotal: '2500.00' }],
            summary: { itemCount: 1, total: '2500.00', currency: 'YER' },
          },
          quote: { totalAmount: '2500.00', currency: 'YER' },
        };
      }
      if (name === 'submit_order_for_approval' || name === 'confirm_order') {
        convState.stage = 'IDLE';
        convState.status = 'COMPLETED';
        convState.draftCheckout = null;
        return {
          ok: true,
          orderId: 'ord-1',
          orderNumber: 'ORD-2027-0001',
          approvalStatus: 'PENDING_APPROVAL',
          totalAmount: '2500.00',
          currency: 'YER',
        };
      }
      return { ok: false };
    });

    const sentButtons: Array<{ buttons: Array<{ id: string; title: string }> }> = [];
    const sentTexts: string[] = [];

    let currentEvent: Record<string, unknown> = {};
    const prismaMock: any = {
      appSetting: {
        findUnique: jest.fn(async () => ({ value: { manualSendEnabled: true, autoReplyEnabled: true } })),
      },
      whatsAppWebhookEvent: {
        update: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          payload: currentEvent,
        })),
      },
      whatsAppMessage: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async () => ({ id: 'm-out-1' })),
        update: jest.fn(async () => ({})),
      },
    };
    const waCustomersMock: any = {
      resolveOrCreate: jest.fn(async () => ({ id: 'wc-1', customerId: 'cust-1', locale: 'ar', customer: { fullName: 'أحمد' } })),
      getOrCreateConversation: jest.fn(async () => ({ id: 'conv-1', status: convState.status, stage: convState.stage, draftCheckout: convState.draftCheckout })),
      updateLocale: jest.fn(async () => ({})),
      recordInboundMessage: jest.fn(async () => ({})),
      recordOutboundMessage: jest.fn(async () => ({})),
      updateConversationDraft: jest.fn(async (_id: string, draft: Record<string, unknown> | null, extra?: Record<string, unknown>) => {
        convState.draftCheckout = draft;
        if (typeof extra?.stage === 'string') convState.stage = extra.stage;
        if (typeof extra?.status === 'string') convState.status = extra.status;
      }),
    };
    const waClientMock: any = {
      canSend: true,
      markAsRead: jest.fn(async () => undefined),
      sendText: jest.fn(async (_to: string, body: string) => {
        sentTexts.push(body);
        return { status: 'SENT', externalMessageId: 'wamid.out.txt' };
      }),
      sendInteractiveButtons: jest.fn(async (_to: string, body: string, buttons: Array<{ id: string; title: string }>) => {
        sentTexts.push(body);
        sentButtons.push({ buttons });
        return { status: 'SENT', externalMessageId: 'wamid.out.btn' };
      }),
    };
    const cacheMock: any = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
      increment: jest.fn(async () => 1),
      atomicUpdate: jest.fn(async (_k: string, _ttl: number, fn: (c: any) => any) => fn(null)),
    };
    const svc = new WhatsAppService(
      prismaMock,
      {
        get: jest.fn(() => ({
          enabled: true,
          autoReplyEnabled: true,
          phoneNumberId: '1487778661096002',
          geminiModel: 'gemini-flash-lite-latest',
          rateLimitPerMinute: 100,
          rateLimitPerDay: 1000,
        })),
      } as any,
      cacheMock,
      { enqueue: jest.fn() } as any,
      waClientMock,
      waCustomersMock,
      {} as any,
      { executeTool } as any,
      {} as any,
      {} as any,
      { handleInboundGate: jest.fn(async () => ({ handled: false })) } as any,
      {} as any,
    );

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:add',
      externalMessageId: 'wamid.add',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'إضافة',
      interactiveId: 'add_to_cart:OFF-001',
      raw: { id: 'wamid.add', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-add');
    expect(convState.stage).toBe('CART_BUILDING');
    expect(sentButtons[0].buttons.map((b) => b.id)).toEqual(['add_more_items', 'continue_checkout']);

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:vc',
      externalMessageId: 'wamid.vc',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'عرض السلة',
      interactiveId: 'view_cart',
      raw: { id: 'wamid.vc', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-vc');
    expect(sentButtons[1].buttons).toEqual([
      { id: 'add_more_items', title: 'إضافة منتج' },
      { id: 'continue_checkout', title: 'إكمال الطلب' },
    ]);

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:addmore',
      externalMessageId: 'wamid.addmore',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'إضافة منتج',
      interactiveId: 'add_more_items',
      raw: { id: 'wamid.addmore', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-addmore');
    expect(convState.stage).toBe('CART_BUILDING');

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:chk',
      externalMessageId: 'wamid.chk',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'إكمال الطلب',
      interactiveId: 'continue_checkout',
      raw: { id: 'wamid.chk', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-chk');
    expect(convState.stage).toBe('CART_CONFIRMATION');
    expect(sentButtons[2].buttons).toEqual([
      { id: 'confirm_cart', title: 'تأكيد السلة' },
      { id: 'edit_cart', title: 'تعديل السلة' },
      { id: 'add_more_items', title: 'إضافة منتج' },
    ]);

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:ccart',
      externalMessageId: 'wamid.ccart',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'تأكيد السلة',
      interactiveId: 'confirm_cart',
      raw: { id: 'wamid.ccart', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-ccart');
    expect(convState.stage).toBe('AWAITING_ADDRESS');

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:loc',
      externalMessageId: 'wamid.loc',
      waId: '967771918046',
      messageType: 'LOCATION',
      rawMessageType: 'location',
      supported: true,
      textBody: 'عدن، كريتر',
      location: { latitude: 12.7794, longitude: 45.0367, address: 'عدن، كريتر' },
      raw: { id: 'wamid.loc', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-loc');
    expect(convState.stage).toBe('AWAITING_PAYMENT_METHOD');
    expect(sentButtons[3].buttons.map((b) => b.id)).toEqual(['PAY_COD', 'PAY_KURAIMI', 'PAY_BANK_TRANSFER']);

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:pay',
      externalMessageId: 'wamid.pay',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'الكريمي',
      interactiveId: 'PAY_KURAIMI',
      raw: { id: 'wamid.pay', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-pay');
    expect(convState.stage).toBe('AWAITING_CONFIRMATION');
    expect(sentButtons[4].buttons).toEqual([
      { id: 'confirm_order', title: 'أؤكد الطلب' },
      { id: 'edit_address', title: 'تعديل العنوان' },
      { id: 'change_payment', title: 'تغيير طريقة الدفع' },
    ]);

    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:cnf',
      externalMessageId: 'wamid.cnf',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'تأكيد الطلب',
      interactiveId: 'confirm_order',
      raw: { id: 'wamid.cnf', from: '967771918046' },
    };
    const confirmRes = await (svc as any).processInboundEvent('ev-cnf');
    expect(confirmRes).toEqual({ orderNumber: 'ORD-2027-0001' });
    expect(convState.stage).toBe('IDLE');
    expect(sentTexts.some((t) => t.includes('ORD-2027-0001'))).toBe(true);
    expect(sentButtons[5].buttons).toEqual([
      { id: 'check_my_order', title: 'التأكد من طلبي' },
      { id: 'browse_offers', title: 'إضافة طلب جديد' },
    ]);
    for (const msg of sentTexts) {
      expect(msg).not.toMatch(/https?:\/\/|\/login|تسجيل الدخول/i);
    }

    // Post-order check_my_order button returns recent orders cleanly in-chat.
    prismaMock.order = {
      findMany: jest.fn(async () => [
        { orderNumber: 'ORD-2027-0001', status: 'PENDING', totalAmount: '2500.00', currency: 'YER' },
      ]),
    };
    currentEvent = {
      kind: 'message',
      dedupKey: 'msg:chkord',
      externalMessageId: 'wamid.chkord',
      waId: '967771918046',
      messageType: 'INTERACTIVE',
      rawMessageType: 'interactive',
      supported: true,
      textBody: 'التأكد من طلبي',
      interactiveId: 'check_my_order',
      raw: { id: 'wamid.chkord', from: '967771918046' },
    };
    await (svc as any).processInboundEvent('ev-chkord');
    expect(sentTexts.some((t) => t.includes('طلباتك الأخيرة') && t.includes('ORD-2027-0001'))).toBe(true);

    // Webhook retry idempotency: already-processed event is skipped without duplicate submission.
    prismaMock.whatsAppWebhookEvent.updateMany.mockResolvedValueOnce({ count: 0 });
    const retryRes = await (svc as any).processInboundEvent('ev-cnf');
    expect(retryRes).toEqual({ skipped: true });
    expect(executeTool.mock.calls.filter((c) => c[0] === 'submit_order_for_approval')).toHaveLength(1);
  });

  it('COMMERCE_SYSTEM_PROMPT forbids external login/website redirects and enforces in-chat phone capture', () => {
    expect(COMMERCE_SYSTEM_PROMPT).toContain('NEVER mention, direct, or link customers to a login page');
    expect(COMMERCE_SYSTEM_PROMPT).toContain('ask for their phone number directly inside this chat');
    expect(COMMERCE_SYSTEM_PROMPT).toContain('never ask a WhatsApp customer to log in or visit a website');
  });

  it('auto-confirms inbound VERIFY-* challenge in processInboundEvent without outbound Meta sends when #131037 circuit is open', async () => {
    const cacheStore = new Map<string, unknown>();
    const cacheMock = {
      get: jest.fn(async (k: string) => cacheStore.get(k) ?? null),
      set: jest.fn(async (k: string, v: unknown) => {
        cacheStore.set(k, v);
      }),
      del: jest.fn(async (k: string) => {
        cacheStore.delete(k);
      }),
    } as any;
    const { WhatsAppOtpService } = await import('../storefront/whatsapp-otp.service');
    const otpSvc = new WhatsAppOtpService(
      cacheMock,
      { get: jest.fn(() => ({ phoneNumberId: '1487778661096002' })) } as any,
      { canSend: false } as any,
    );
    const challenge = await otpSvc.issueInboundVerificationChallenge({
      ownerKey: 'guest:verify-1',
      conversationId: 'conv-verify-1',
      customerId: 'cust-verify-1',
      normalizedPhone: '+967771918046',
    });
    expect(challenge.waMeUrl).toBe(`https://wa.me/15559838579?text=VERIFY-${challenge.shortToken}`);

    // Open #131037 circuit breaker
    cacheStore.set('wa:circuit:131037:1487778661096002', { blocked: true });

    const sendTextMock = jest.fn();
    const prismaMock: any = {
      whatsAppWebhookEvent: {
        findUnique: jest.fn(async () => ({
          id: 'ev-verify-1',
          payload: {
            kind: 'message',
            dedupKey: 'msg:verify1',
            externalMessageId: 'wamid.verify.1',
            waId: '967771918046',
            messageType: 'TEXT',
            rawMessageType: 'text',
            supported: true,
            textBody: `VERIFY-${challenge.shortToken}`,
            raw: { id: 'wamid.verify.1', from: '967771918046' },
          },
          processedAt: null,
        })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        update: jest.fn(async () => ({})),
      },
      whatsAppConversation: {
        upsert: jest.fn(async () => ({ id: 'wa-conv-v1', customerId: null })),
        update: jest.fn(async () => ({})),
      },
      whatsAppMessage: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async () => ({ id: 'wa-msg-v1' })),
      },
      customer: {
        findFirst: jest.fn(async () => null),
      },
      systemSetting: {
        findUnique: jest.fn(async () => null),
      },
    };

    const waCustomersMock: any = {
      resolveOrCreate: jest.fn(async () => ({ id: 'wc-v1', customerId: null, locale: 'ar' })),
      getOrCreateConversation: jest.fn(async () => ({ id: 'wa-conv-v1', status: 'OPEN', stage: 'IDLE', draftCheckout: null })),
      updateLocale: jest.fn(async () => ({})),
      recordInboundMessage: jest.fn(async () => ({})),
    };

    const svc = new WhatsAppService(
      prismaMock,
      {
        get: jest.fn(() => ({
          enabled: true,
          autoReplyEnabled: true,
          phoneNumberId: '1487778661096002',
        })),
      } as any,
      cacheMock,
      { enqueue: jest.fn() } as any,
      { canSend: true, sendText: sendTextMock, markAsRead: jest.fn(async () => undefined) } as any,
      waCustomersMock,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { handleInboundGate: jest.fn(async () => ({ handled: false })) } as any,
      {} as any,
    );

    const res = await (svc as any).processInboundEvent('ev-verify-1');
    expect(res).toEqual({ verifiedInbound: true });

    // Outbound Meta send must NOT be triggered while #131037 circuit is open
    expect(sendTextMock).not.toHaveBeenCalled();

    // First status check succeeds and consumes the single-use challenge
    const firstCheck = await otpSvc.checkInboundVerificationStatus('guest:verify-1', 'conv-verify-1');
    expect(firstCheck).toEqual({
      ok: true,
      customerId: 'cust-verify-1',
      normalizedPhone: '+967771918046',
    });

    // Replay check fails because the challenge was consumed
    const replayCheck = await otpSvc.checkInboundVerificationStatus('guest:verify-1', 'conv-verify-1');
    expect(replayCheck.ok).toBe(false);
  });
});
