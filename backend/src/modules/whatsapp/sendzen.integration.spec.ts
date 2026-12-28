/* eslint-disable @typescript-eslint/no-explicit-any */
import '../../database/decimal-json';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  CustomerStatus,
  Prisma,
  WhatsAppConversationStatus,
  WhatsAppMessageDirection,
  WhatsAppMessageStatus,
} from '@prisma/client';
import { createHmac, randomUUID } from 'crypto';
import type { IncomingMessage } from 'http';
import request from 'supertest';
import { CacheService } from '../../common/cache/cache.service';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { AuthGuard } from '../../common/guards/auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { QueueService } from '../../common/queue/queue.service';
import { StorageService } from '../../common/storage/storage.service';
import { JWT_ACCEPTED_ISSUERS, JWT_ISSUER } from '../../common/types/principal';
import configuration from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { GeminiAiClient } from '../ai-assistant/gemini-ai.client';
import { SettingsService } from '../app-content/settings.service';
import { AccessControlService } from '../auth/access-control.service';
import { TokenService } from '../auth/token.service';
import { CartService } from '../cart/cart.service';
import { CouponsService } from '../coupons/coupons.service';
import { ExchangeRateService } from '../currency/exchange-rate.service';
import { CustomersService } from '../customers/customers.service';
import { DeliveryService } from '../delivery/delivery.service';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrdersService } from '../orders/orders.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { ProductsPublicService } from '../products/products-public.service';
import { GeminiCommerceService } from './gemini-commerce.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { SendZenClient } from './sendzen.client';
import { SendZenWebhookController } from './sendzen.controller';
import { SendZenService } from './sendzen.service';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppCommerceToolsService } from './whatsapp-commerce.tools';
import { WhatsAppWebhookController } from './whatsapp.controller';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import { WhatsAppService } from './whatsapp.service';
import { WholesaleQualificationService } from './wholesale-qualification.service';

const JWT_SECRET = 'sendzen-integration-jwt-secret';
const WA_APP_SECRET = 'meta-integration-app-secret';
const WA_VERIFY_TOKEN = 'meta-integration-verify-token';
const SENDZEN_WEBHOOK_SECRET = 'sendzen-integration-webhook-secret';
const SENDZEN_API_KEY = 'sendzen-integration-api-key';

function signWebhook(body: unknown, secret: string) {
  const raw = JSON.stringify(body);
  const sig = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return { raw, sig };
}

function createStatefulWhatsAppMockDb() {
  const customers: any[] = [];
  const waCustomers: any[] = [];
  const conversations: any[] = [];
  const messages: any[] = [];
  const webhookEvents: any[] = [];

  const db: any = {
    customer: {
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          customers.find((c) => {
            if (where?.phone?.in && !where.phone.in.includes(c.phone)) return false;
            if (where?.deletedAt === null && c.deletedAt !== null) return false;
            return true;
          }) ?? null
        );
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), orderCount: 0, deletedAt: null, createdAt: new Date(), updatedAt: new Date(), ...data };
        customers.push(row);
        return row;
      }),
    },
    whatsAppCustomer: {
      findUnique: jest.fn(async ({ where }: any) => {
        const w = waCustomers.find((x) => (where.id && x.id === where.id) || (where.waId && x.waId === where.waId));
        if (!w) return null;
        return { ...w, customer: customers.find((c) => c.id === w.customerId) ?? null };
      }),
      create: jest.fn(async ({ data }: any) => {
        if (waCustomers.some((x) => x.waId === data.waId)) {
          throw new Prisma.PrismaClientKnownRequestError('Duplicate waId', { code: 'P2002', clientVersion: '5.12.1' });
        }
        const row = { id: randomUUID(), locale: 'ar', createdAt: new Date(), updatedAt: new Date(), ...data };
        waCustomers.push(row);
        return { ...row, customer: customers.find((c) => c.id === row.customerId) ?? null };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = waCustomers.find((x) => x.id === where.id);
        if (!row) return null;
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      }),
    },
    whatsAppConversation: {
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          conversations.find((c) => {
            if (where?.waCustomerId && c.waCustomerId !== where.waCustomerId) return false;
            if (where?.status?.in && !where.status.in.includes(c.status)) return false;
            return true;
          }) ?? null
        );
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          status: WhatsAppConversationStatus.ACTIVE,
          stage: 'BROWSING',
          draftCheckout: null,
          lastOrderId: null,
          lastMessageAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        conversations.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = conversations.find((x) => x.id === where.id);
        if (!row) return null;
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      }),
    },
    whatsAppMessage: {
      findUnique: jest.fn(async ({ where }: any) => messages.find((m) => m.externalMessageId === where.externalMessageId) ?? null),
      create: jest.fn(async ({ data }: any) => {
        if (data.externalMessageId && messages.some((m) => m.externalMessageId === data.externalMessageId)) {
          throw new Prisma.PrismaClientKnownRequestError('Duplicate externalMessageId', { code: 'P2002', clientVersion: '5.12.1' });
        }
        const row = { id: randomUUID(), createdAt: new Date(), sentAt: null, deliveredAt: null, readAt: null, errorCode: null, errorMessage: null, ...data };
        messages.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = messages.find((m) => m.id === where.id);
        if (!row) return null;
        Object.assign(row, data);
        return row;
      }),
    },
    whatsAppWebhookEvent: {
      create: jest.fn(async ({ data }: any) => {
        if (webhookEvents.some((e) => e.dedupKey === data.dedupKey)) {
          throw new Prisma.PrismaClientKnownRequestError('Duplicate dedupKey', { code: 'P2002', clientVersion: '5.12.1' });
        }
        const row = { id: randomUUID(), attempts: 0, processedAt: null, lastError: null, createdAt: new Date(), ...data };
        webhookEvents.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: any) => webhookEvents.find((e) => e.id === where.id) ?? null),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const matches = webhookEvents.filter((e) => {
          if (where.id && e.id !== where.id) return false;
          if (where.status?.in && !where.status.in.includes(e.status)) return false;
          return true;
        });
        for (const m of matches) {
          if (data.status) m.status = data.status;
          if (data.attempts?.increment) m.attempts += data.attempts.increment;
        }
        return { count: matches.length };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = webhookEvents.find((e) => e.id === where.id);
        if (!row) return null;
        if (data.attempts?.increment) {
          row.attempts += data.attempts.increment;
        }
        const { attempts: _attempts, ...rest } = data;
        Object.assign(row, rest);
        return row;
      }),
    },
    $transaction: jest.fn(async (cb: any) => cb(db)),
  };

  return { db, state: { customers, waCustomers, conversations, messages, webhookEvents } };
}

describe('SendZen WhatsApp Integration (isolated from Meta)', () => {
  let app: NestExpressApplication;
  let mock: ReturnType<typeof createStatefulWhatsAppMockDb>;
  let savedEnv: NodeJS.ProcessEnv;
  let fetchSpy: jest.SpyInstance;

  async function bootApp(envOverrides: Record<string, string | undefined> = {}) {
    if (app) await app.close();
    savedEnv = { ...process.env };
    process.env = {
      ...savedEnv,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/tawreed_test',
      JWT_ACCESS_SECRET: JWT_SECRET,
      WHATSAPP_ENABLED: 'false',
      WHATSAPP_AUTO_REPLY_ENABLED: 'false',
      WHATSAPP_TEST_MODE: 'false',
      WHATSAPP_APP_SECRET: WA_APP_SECRET,
      WHATSAPP_VERIFY_TOKEN: WA_VERIFY_TOKEN,
      GEMINI_AI_ENABLED: 'false',
      SENDZEN_ENABLED: 'true',
      SENDZEN_TEST_MODE: 'true',
      SENDZEN_TEST_RECIPIENTS: '967771918046, 16315551234',
      SENDZEN_API_KEY,
      SENDZEN_WEBHOOK_SECRET,
      SENDZEN_PROCESSING_MODE: 'inline',
      ...envOverrides,
    };

    mock = createStatefulWhatsAppMockDb();
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected outbound fetch during receive-only SendZen tests: ${String(input)}`);
    });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [configuration], cache: false }),
        JwtModule.register({
          global: true,
          secret: JWT_SECRET,
          signOptions: { issuer: JWT_ISSUER, algorithm: 'HS256' },
          verifyOptions: { issuer: [...JWT_ACCEPTED_ISSUERS], algorithms: ['HS256'] },
        }),
      ],
      controllers: [WhatsAppWebhookController, SendZenWebhookController],
      providers: [
        CacheService,
        { provide: QueueService, useValue: { driver: 'inline', register: jest.fn(), add: jest.fn() } },
        StorageService,
        GeminiAiClient,
        ProductsPublicService,
        InventoryService,
        CartService,
        DeliveryService,
        PaymentMethodsService,
        CouponsService,
        OrdersService,
        CustomersService,
        { provide: TokenService, useValue: { revokeAllFor: jest.fn(async () => undefined) } },
        WhatsAppClient,
        SendZenClient,
        WhatsAppCustomerService,
        WholesaleQualificationService,
        InvoicePdfService,
        WhatsAppCommerceToolsService,
        GeminiCommerceService,
        WhatsAppService,
        SendZenService,
        { provide: PrismaService, useValue: mock.db },
        { provide: SettingsService, useValue: { getStore: jest.fn(async () => ({})) } },
        { provide: ExchangeRateService, useValue: { lockedRate: jest.fn(async () => null) } },
        { provide: NotificationsService, useValue: { notifyAdmins: jest.fn(), notifyCustomer: jest.fn() } },
        {
          provide: AccessControlService,
          useValue: {
            invalidateCustomer: jest.fn(),
            loadCustomer: jest.fn(async () => ({ type: 'customer', id: 'c', status: CustomerStatus.ACTIVE })),
            loadAdmin: jest.fn(async () => null),
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
    app.setGlobalPrefix('api/v1');
    app.useBodyParser('json', {
      limit: '1mb',
      verify: (req: IncomingMessage & { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
        req.rawBody = buf;
      },
    });
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  }

  afterEach(async () => {
    fetchSpy?.mockRestore();
    jest.restoreAllMocks();
    process.env = savedEnv;
    if (app) {
      await app.close();
      app = undefined as any;
    }
  });

  it('rejects POST /api/v1/sendzen/webhook when SENDZEN_ENABLED=false', async () => {
    await bootApp({ SENDZEN_ENABLED: 'false', SENDZEN_API_KEY: '', SENDZEN_WEBHOOK_SECRET: '', SENDZEN_TEST_RECIPIENTS: '' });
    const payload = { object: 'whatsapp_business_account', entry: [] };
    const { sig } = signWebhook(payload, SENDZEN_WEBHOOK_SECRET);

    const res = await request(app.getHttpServer())
      .post('/api/v1/sendzen/webhook')
      .set('x-hub-signature-256', sig)
      .send(payload);
    expect(res.status).toBe(503);
    expect(mock.state.webhookEvents).toHaveLength(0);
  });

  it('rejects missing or invalid webhook signatures with 401 and malformed payloads with 400', async () => {
    await bootApp();
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-sz-1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                messages: [{ id: 'wamid.unauth', from: '967771918046', timestamp: '1704067200', type: 'text', text: { body: 'hi' } }],
              },
            },
          ],
        },
      ],
    };

    const missingSig = await request(app.getHttpServer()).post('/api/v1/sendzen/webhook').send(payload);
    expect(missingSig.status).toBe(401);

    const wrongSecret = signWebhook(payload, 'wrong-secret');
    const badSig = await request(app.getHttpServer())
      .post('/api/v1/sendzen/webhook')
      .set('x-hub-signature-256', wrongSecret.sig)
      .send(payload);
    expect(badSig.status).toBe(401);

    const malformed = { object: 'not_whatsapp', entry: [] };
    const validForMalformed = signWebhook(malformed, SENDZEN_WEBHOOK_SECRET);
    const badPayloadRes = await request(app.getHttpServer())
      .post('/api/v1/sendzen/webhook')
      .set('x-hub-signature-256', validForMalformed.sig)
      .send(malformed);
    expect(badPayloadRes.status).toBe(400);
    expect(mock.state.messages).toHaveLength(0);
  });

  it('fails closed on missing/empty SENDZEN_TEST_RECIPIENTS and ignores unlisted senders with zero database writes', async () => {
    await bootApp({ SENDZEN_TEST_RECIPIENTS: '' });
    const syntheticPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-sz-empty',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                contacts: [{ wa_id: '16315551234', profile: { name: 'Synthetic' } }],
                messages: [{ id: 'wamid.sz.empty1', from: '16315551234', timestamp: '1704067200', type: 'text', text: { body: 'test' } }],
              },
            },
          ],
        },
      ],
    };
    const signedEmpty = signWebhook(syntheticPayload, SENDZEN_WEBHOOK_SECRET);
    const emptyRes = await request(app.getHttpServer())
      .post('/api/v1/sendzen/webhook')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', signedEmpty.sig)
      .send(signedEmpty.raw);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.data).toEqual({
      received: true,
      provider: 'sendzen',
      sandboxMode: true,
      receiveOnly: true,
      accepted: 0,
      duplicates: 0,
      blockedUnverified: 1,
      statusesUpdated: 0,
      unsupportedEvents: 0,
    });
    expect(mock.db.whatsAppWebhookEvent.create).not.toHaveBeenCalled();
    expect(mock.db.customer.create).not.toHaveBeenCalled();
    expect(mock.db.whatsAppCustomer.create).not.toHaveBeenCalled();
    expect(mock.db.whatsAppConversation.create).not.toHaveBeenCalled();
    expect(mock.db.whatsAppMessage.create).not.toHaveBeenCalled();

    await bootApp({ SENDZEN_TEST_RECIPIENTS: '16315551234' });
    const unlistedPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-sz-unlisted',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                contacts: [{ wa_id: '967733333999', profile: { name: 'Real Unlisted' } }],
                messages: [{ id: 'wamid.sz.unlisted1', from: '967733333999', timestamp: '1704067200', type: 'text', text: { body: 'hello' } }],
              },
            },
          ],
        },
      ],
    };
    const signedUnlisted = signWebhook(unlistedPayload, SENDZEN_WEBHOOK_SECRET);
    const unlistedRes = await request(app.getHttpServer())
      .post('/api/v1/sendzen/webhook')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', signedUnlisted.sig)
      .send(signedUnlisted.raw);
    expect(unlistedRes.status).toBe(200);
    expect(unlistedRes.body.data).toMatchObject({
      received: true,
      provider: 'sendzen',
      sandboxMode: true,
      receiveOnly: true,
      accepted: 0,
      blockedUnverified: 1,
    });
    expect(mock.state.customers).toHaveLength(0);
    expect(mock.state.waCustomers).toHaveLength(0);
    expect(mock.state.conversations).toHaveLength(0);
    expect(mock.state.messages).toHaveLength(0);
    expect(mock.state.webhookEvents).toHaveLength(0);
    expect(mock.db.whatsAppWebhookEvent.create).not.toHaveBeenCalled();
  });

  it('persists allowed synthetic sender message, handles duplicates idempotently, handles unsupported events, updates delivery status, and keeps Meta endpoint unaffected', async () => {
    await bootApp();

    // Seed an outbound message to verify SendZen status callback updates it.
    mock.state.messages.push({
      id: 'msg-existing-out',
      conversationId: 'conv-seed',
      externalMessageId: 'wamid.sz.outbound.1',
      direction: WhatsAppMessageDirection.OUTBOUND,
      type: 'TEXT',
      status: WhatsAppMessageStatus.SENT,
      sentAt: new Date('2026-12-27T10:00:00Z'),
      deliveredAt: null,
      readAt: null,
    });

    const inboundPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-sz-1',
          changes: [
            { field: 'account_status', value: { event: 'verified' } },
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '967770000111', phone_number_id: '123456789' },
                contacts: [{ wa_id: '967771918046', profile: { name: 'Tawreed Buyer' } }],
                messages: [
                  {
                    id: 'wamid.sz.in.1',
                    from: '967771918046',
                    timestamp: '1704067200',
                    type: 'text',
                    text: { body: 'السلام عليكم، كم سعر ورق التصوير؟' },
                  },
                ],
                statuses: [
                  {
                    id: 'wamid.sz.outbound.1',
                    recipient_id: '967771918046',
                    status: 'delivered',
                    timestamp: '1704067260',
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const { raw, sig } = signWebhook(inboundPayload, SENDZEN_WEBHOOK_SECRET);
    const res1 = await request(app.getHttpServer())
      .post('/api/v1/sendzen/webhook')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', sig)
      .send(raw);

    expect(res1.status).toBe(200);
    expect(res1.body.data).toEqual({
      received: true,
      provider: 'sendzen',
      sandboxMode: true,
      receiveOnly: true,
      accepted: 2,
      duplicates: 0,
      blockedUnverified: 0,
      statusesUpdated: 1,
      unsupportedEvents: 1,
    });

    expect(mock.state.customers).toHaveLength(1);
    expect(mock.state.waCustomers[0]).toMatchObject({ waId: '967771918046', phone: '+967771918046', profileName: 'Tawreed Buyer' });
    expect(mock.state.conversations).toHaveLength(1);

    const savedInbound = mock.state.messages.find((m) => m.externalMessageId === 'wamid.sz.in.1');
    expect(savedInbound).toBeDefined();
    expect(savedInbound).toMatchObject({
      direction: WhatsAppMessageDirection.INBOUND,
      status: WhatsAppMessageStatus.RECEIVED,
      textBody: 'السلام عليكم، كم سعر ورق التصوير؟',
      payload: expect.objectContaining({ provider: 'sendzen' }),
    });

    const updatedOutbound = mock.state.messages.find((m) => m.externalMessageId === 'wamid.sz.outbound.1');
    expect(updatedOutbound.status).toBe(WhatsAppMessageStatus.DELIVERED);
    expect(updatedOutbound.deliveredAt).toBeInstanceOf(Date);

    expect(mock.state.webhookEvents.map((e) => e.dedupKey)).toEqual([
      'sendzen:msg:wamid.sz.in.1',
      'sendzen:status:wamid.sz.outbound.1:DELIVERED:1704067260',
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Duplicate delivery of the exact same SendZen payload must be ignored idempotently.
    const dupRes = await request(app.getHttpServer())
      .post('/api/v1/sendzen/webhook')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', sig)
      .send(raw);

    expect(dupRes.status).toBe(200);
    expect(dupRes.body.data).toEqual({
      received: true,
      provider: 'sendzen',
      sandboxMode: true,
      receiveOnly: true,
      accepted: 0,
      duplicates: 2,
      blockedUnverified: 0,
      statusesUpdated: 0,
      unsupportedEvents: 1,
    });
    expect(mock.state.messages).toHaveLength(2);

    // Existing Meta GET & POST webhook routes remain completely intact and isolated.
    const metaGet = await request(app.getHttpServer())
      .get('/api/v1/whatsapp/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': WA_VERIFY_TOKEN, 'hub.challenge': 'meta-ok' });
    expect(metaGet.status).toBe(200);
    expect(metaGet.text).toBe('meta-ok');

    const metaMsg = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                messages: [{ id: 'wamid.meta.1', from: '967771918046', timestamp: '1704067300', type: 'text', text: { body: 'hello meta' } }],
              },
            },
          ],
        },
      ],
    };
    const signedMeta = signWebhook(metaMsg, WA_APP_SECRET);
    const metaPost = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', signedMeta.sig)
      .send(signedMeta.raw);
    expect(metaPost.status).toBe(200);
    expect(metaPost.body.data).toMatchObject({ received: true, receiveOnly: true, accepted: 1 });
  });
});
