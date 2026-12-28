/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, WhatsAppMessageType, WhatsAppWebhookEventStatus } from '@prisma/client';
import { createHmac } from 'crypto';
import { SendZenClient } from './sendzen.client';
import { SendZenWebhookController } from './sendzen.controller';
import { SendZenService } from './sendzen.service';
import {
  isValidSendZenPayloadShape,
  parseSendZenWebhookEvents,
  verifySendZenSignature,
} from './sendzen.types';

function signSendZen(body: unknown, secret: string) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const sig = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return { raw, sig };
}

function makeConfig(overrides: Partial<Record<string, unknown>> = {}) {
  const sendzen = {
    enabled: true,
    sandboxMode: true,
    testRecipients: ['967771918046'],
    apiKey: 'sz-test-api-key',
    webhookSecret: 'sz-test-webhook-secret',
    baseUrl: 'https://api.sendzen.io',
    fromNumber: '967770000111',
    processingMode: 'inline',
    requestTimeoutMs: 12_000,
    ...overrides,
  };
  return {
    get: jest.fn((key: string) => (key === 'sendzen' ? sendzen : undefined)),
  } as unknown as ConfigService;
}

describe('SendZen helpers & signature verification', () => {
  it('verifies X-Hub-Signature-256 HMAC-SHA256 strictly against rawBody', () => {
    const secret = 'sendzen-webhook-secret-xyz';
    const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] }), 'utf8');
    const valid = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

    expect(verifySendZenSignature(raw, valid, secret)).toBe(true);
    expect(verifySendZenSignature(raw, `sha256=${'0'.repeat(64)}`, secret)).toBe(false);
    expect(verifySendZenSignature(raw, undefined, secret)).toBe(false);
    expect(verifySendZenSignature(raw, 'bad-format', secret)).toBe(false);
    expect(verifySendZenSignature(Buffer.from('tampered'), valid, secret)).toBe(false);
    expect(verifySendZenSignature(Buffer.alloc(0), valid, secret)).toBe(false);
    expect(verifySendZenSignature(raw, valid, '')).toBe(false);
  });

  it('validates payload shape and parses text, image, quick-reply button, reaction, unsupported, and status events with sendzen dedup keys', () => {
    expect(isValidSendZenPayloadShape(null)).toBe(false);
    expect(isValidSendZenPayloadShape([])).toBe(false);
    expect(isValidSendZenPayloadShape({ object: 'other' })).toBe(false);
    expect(isValidSendZenPayloadShape({ object: 'whatsapp_business_account', entry: 'invalid' })).toBe(false);
    expect(isValidSendZenPayloadShape({ object: 'whatsapp_business_account', entry: [] })).toBe(true);

    const parsed = parseSendZenWebhookEvents({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '8856996819413533',
          changes: [
            { field: 'account_update', value: {} },
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '967770000111', phone_number_id: '27681414235104944' },
                contacts: [{ wa_id: '967771918046', profile: { name: 'Kerry' } }],
                messages: [
                  { id: 'wamid.sz.txt1', from: '967771918046', timestamp: '1704067200', type: 'text', text: { body: 'مرحبا توريد' } },
                  {
                    id: 'wamid.sz.img1',
                    from: '967771918046',
                    timestamp: '1704067210',
                    type: 'image',
                    image: { id: '2754859441498128', mime_type: 'image/jpeg', caption: 'صورة منتج' },
                  },
                  {
                    id: 'wamid.sz.btn1',
                    from: '967771918046',
                    timestamp: '1704067220',
                    type: 'button',
                    button: { text: 'No', payload: 'No-Button-Payload' },
                  },
                  {
                    id: 'wamid.sz.react1',
                    from: '967771918046',
                    timestamp: '1704067230',
                    type: 'reaction',
                    reaction: { emoji: '👍', message_id: 'wamid.sz.txt1' },
                  } as any,
                ],
                statuses: [
                  {
                    id: 'msg_ABC123',
                    recipient_id: '967771918046',
                    status: 'delivered',
                    timestamp: '1704067240',
                  },
                  {
                    id: 'msg_DEF456',
                    recipient_id: '967771918046',
                    status: 'failed',
                    timestamp: '1704067250',
                    errors: [{ code: 131047, title: 'Re-engagement message', error_data: { details: '24h window expired' } }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(parsed.unsupportedEvents).toEqual([{ field: 'account_update', entryId: '8856996819413533' }]);
    expect(parsed.events).toHaveLength(6);
    expect(parsed.events[0]).toMatchObject({
      kind: 'message',
      dedupKey: 'sendzen:msg:wamid.sz.txt1',
      messageType: 'TEXT',
      supported: true,
      textBody: 'مرحبا توريد',
    });
    expect(parsed.events[1]).toMatchObject({
      kind: 'message',
      dedupKey: 'sendzen:msg:wamid.sz.img1',
      messageType: 'IMAGE',
      mediaId: '2754859441498128',
    });
    expect(parsed.events[2]).toMatchObject({
      kind: 'message',
      dedupKey: 'sendzen:msg:wamid.sz.btn1',
      messageType: 'INTERACTIVE',
      interactiveId: 'No-Button-Payload',
      interactiveTitle: 'No',
    });
    expect(parsed.events[3]).toMatchObject({
      kind: 'message',
      dedupKey: 'sendzen:msg:wamid.sz.react1',
      messageType: 'SYSTEM',
      supported: false,
    });
    expect(parsed.events[4]).toMatchObject({
      kind: 'status',
      dedupKey: 'sendzen:status:msg_ABC123:DELIVERED:1704067240',
      status: 'DELIVERED',
    });
    expect(parsed.events[5]).toMatchObject({
      kind: 'status',
      dedupKey: 'sendzen:status:msg_DEF456:FAILED:1704067250',
      status: 'FAILED',
      errorCode: '131047',
      errorMessage: '24h window expired',
    });
  });
});

describe('SendZenClient', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('fails closed when disabled or missing API key without calling network and without leaking key', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');

    const disabledClient = new SendZenClient(makeConfig({ enabled: false }));
    expect(disabledClient.canSend).toBe(false);
    expect(await disabledClient.sendText('967771918046', 'Hello')).toMatchObject({
      status: 'FAILED',
      errorCode: 'SENDZEN_DISABLED',
    });
    expect(await disabledClient.verifyCredentials()).toMatchObject({
      ok: false,
      errorCode: 'SENDZEN_DISABLED',
    });

    const missingKeyClient = new SendZenClient(makeConfig({ enabled: true, apiKey: '' }));
    expect(missingKeyClient.hasApiKey).toBe(false);
    expect(missingKeyClient.canSend).toBe(false);
    expect(await missingKeyClient.sendText('967771918046', 'Hello')).toMatchObject({
      status: 'FAILED',
      errorCode: 'MISSING_API_KEY',
    });
    expect(await missingKeyClient.verifyCredentials()).toMatchObject({
      ok: false,
      errorCode: 'MISSING_API_KEY',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends Bearer-authenticated POST /v1/messages and handles 202 Accepted and 401 errors using mocked fetch', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message_id: 'wamid.sz.out1', status: 'accepted', to: '967771918046' }), {
          status: 202,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Invalid key', error: { code: 'Unauthorized', details: 'Bad bearer token' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const client = new SendZenClient(makeConfig({ apiKey: 'sz-secret-token-xyz' }));
    const ok = await client.sendText('967771918046', 'Test payload');
    expect(ok).toEqual({ externalMessageId: 'wamid.sz.out1', status: 'SENT' });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.sendzen.io/v1/messages',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer sz-secret-token-xyz',
          'Content-Type': 'application/json',
        }),
      }),
    );

    const fail = await client.sendText('967771918046', 'Second');
    expect(fail).toEqual({
      externalMessageId: null,
      status: 'FAILED',
      errorCode: 'Unauthorized',
      errorMessage: 'Bad bearer token',
    });
  });
});

describe('SendZenService & SendZenWebhookController', () => {
  function makeDeps(cfgOverrides: Partial<Record<string, unknown>> = {}) {
    const prisma = {
      whatsAppWebhookEvent: {
        create: jest.fn(async ({ data }: any) => ({ id: 'evt-sz-1', ...data })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUnique: jest.fn(),
        update: jest.fn(async ({ data }: any) => data),
      },
    } as any;

    const waCustomers = {
      resolveOrCreate: jest.fn(async () => ({ id: 'wac-1', customerId: 'cust-1', locale: 'ar' })),
      getOrCreateConversation: jest.fn(async () => ({ id: 'conv-1', draftCheckout: null })),
      updateLocale: jest.fn(),
      recordInboundMessage: jest.fn(async (input: any) => ({ id: 'msg-1', ...input })),
      applyStatusUpdate: jest.fn(async () => ({ id: 'msg-out-1', status: 'DELIVERED' })),
    } as any;

    const cfg = makeConfig(cfgOverrides);
    const client = new SendZenClient(cfg);
    const service = new SendZenService(
      prisma,
      cfg,
      { driver: 'inline', register: jest.fn(), add: jest.fn() } as any,
      client,
      waCustomers,
    );
    const controller = new SendZenWebhookController(service);
    return { prisma, waCustomers, client, service, controller };
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects webhooks when SENDZEN_ENABLED=false', async () => {
    const { service, prisma } = makeDeps({ enabled: false });
    const payload = { object: 'whatsapp_business_account', entry: [] };
    const { raw, sig } = signSendZen(payload, 'sz-test-webhook-secret');

    await expect(service.handleWebhook(raw, sig, payload)).rejects.toThrow(ServiceUnavailableException);
    expect(prisma.whatsAppWebhookEvent.create).not.toHaveBeenCalled();
  });

  it('rejects missing or invalid X-Hub-Signature-256 or missing webhook secret with 401 and zero secret leakage', async () => {
    const secret = 'sz-super-secret-value';
    const { service, prisma } = makeDeps({ webhookSecret: secret });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const payload = { object: 'whatsapp_business_account', entry: [] };
    const raw = Buffer.from(JSON.stringify(payload), 'utf8');

    await expect(service.handleWebhook(raw, undefined, payload)).rejects.toThrow(UnauthorizedException);
    await expect(service.handleWebhook(raw, `sha256=${'f'.repeat(64)}`, payload)).rejects.toThrow(UnauthorizedException);

    const noSecretDeps = makeDeps({ webhookSecret: '' });
    await expect(noSecretDeps.service.handleWebhook(raw, signSendZen(payload, secret).sig, payload)).rejects.toThrow(
      UnauthorizedException,
    );

    expect(prisma.whatsAppWebhookEvent.create).not.toHaveBeenCalled();
    const logged = warnSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain('sz-test-api-key');
  });

  it('rejects invalid payload structure with 400 BadRequestException', async () => {
    const { service, prisma } = makeDeps();
    const badPayload = { object: 'unexpected', entry: [] } as any;
    const { raw, sig } = signSendZen(badPayload, 'sz-test-webhook-secret');

    await expect(service.handleWebhook(raw, sig, badPayload)).rejects.toThrow(BadRequestException);
    expect(prisma.whatsAppWebhookEvent.create).not.toHaveBeenCalled();
  });

  it('persists valid incoming text message in receive-only mode without calling SendZenClient or leaking text/secrets', async () => {
    const { service, controller, prisma, waCustomers, client } = makeDeps();
    const sendSpy = jest.spyOn(client, 'sendText');
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '967770000111', phone_number_id: '123456' },
                contacts: [{ wa_id: '967771918046', profile: { name: 'Anwer' } }],
                messages: [
                  {
                    id: 'wamid.sz.inbound.1',
                    from: '967771918046',
                    timestamp: '1704067200',
                    type: 'text',
                    text: { body: 'أريد عرض سعر سري' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    prisma.whatsAppWebhookEvent.findUnique.mockImplementationOnce(async () => ({
      id: 'evt-sz-1',
      payload: parseSendZenWebhookEvents(payload).events[0],
    }));

    const { raw, sig } = signSendZen(payload, 'sz-test-webhook-secret');
    const result = await controller.handle({ rawBody: raw } as any, sig, payload);

    expect(result).toEqual({
      received: true,
      provider: 'sendzen',
      sandboxMode: true,
      receiveOnly: true,
      accepted: 1,
      duplicates: 0,
      blockedUnverified: 0,
      statusesUpdated: 0,
      unsupportedEvents: 0,
    });
    expect(waCustomers.resolveOrCreate).toHaveBeenCalledWith('967771918046', 'Anwer');
    expect(waCustomers.recordInboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-1',
        externalMessageId: 'wamid.sz.inbound.1',
        type: WhatsAppMessageType.TEXT,
        textBody: 'أريد عرض سعر سري',
      }),
    );
    expect(sendSpy).not.toHaveBeenCalled();

    const logs = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logs).not.toContain('أريد عرض سعر سري');
    expect(logs).not.toContain('967771918046');
    expect(logs).not.toContain('sz-test-api-key');
    expect(logs).not.toContain('sz-test-webhook-secret');
    expect(service.getStatusSummary()).toMatchObject({
      provider: 'sendzen',
      enabled: true,
      sandboxMode: true,
      allowedSendersCount: 1,
      receiveOnly: true,
    });
  });

  it('ignores duplicate deliveries idempotently and handles status and unsupported events safely', async () => {
    const { service, prisma, waCustomers } = makeDeps();

    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            { field: 'template_status', value: {} },
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                messages: [
                  { id: 'wamid.sz.dup1', from: '967771918046', timestamp: '1704067200', type: 'text', text: { body: 'dup' } },
                ],
                statuses: [
                  { id: 'wamid.sz.out1', recipient_id: '967771918046', status: 'delivered', timestamp: '1704067300' },
                ],
              },
            },
          ],
        },
      ],
    };

    prisma.whatsAppWebhookEvent.create
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: '5.12.1' }))
      .mockResolvedValueOnce({ id: 'evt-sz-status-1', status: WhatsAppWebhookEventStatus.PENDING });

    const { raw, sig } = signSendZen(payload, 'sz-test-webhook-secret');
    const result = await service.handleWebhook(raw, sig, payload);

    expect(result).toEqual({
      received: true,
      provider: 'sendzen',
      sandboxMode: true,
      receiveOnly: true,
      accepted: 1,
      duplicates: 1,
      blockedUnverified: 0,
      statusesUpdated: 1,
      unsupportedEvents: 1,
    });
    expect(waCustomers.recordInboundMessage).not.toHaveBeenCalled();
    expect(waCustomers.applyStatusUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        externalMessageId: 'wamid.sz.out1',
        status: 'DELIVERED',
        timestamp: '1704067300',
      }),
    );
  });

  it('fails closed on missing/empty allowlist and rejects unlisted senders before any DB writes or resolveOrCreate', async () => {
    const emptyAllowlist = makeDeps({ testRecipients: [] });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                contacts: [{ wa_id: '16315551234', profile: { name: 'Synthetic' } }],
                messages: [
                  { id: 'wamid.sz.blocked1', from: '16315551234', timestamp: '1704067200', type: 'text', text: { body: 'hi' } },
                ],
                statuses: [
                  { id: 'wamid.sz.out1', recipient_id: '16315551234', status: 'delivered', timestamp: '1704067250' },
                ],
              },
            },
          ],
        },
      ],
    };
    const { raw, sig } = signSendZen(payload, 'sz-test-webhook-secret');

    const emptyRes = await emptyAllowlist.service.handleWebhook(raw, sig, payload);
    expect(emptyRes).toEqual({
      received: true,
      provider: 'sendzen',
      sandboxMode: true,
      receiveOnly: true,
      accepted: 0,
      duplicates: 0,
      blockedUnverified: 2,
      statusesUpdated: 0,
      unsupportedEvents: 0,
    });
    expect(emptyAllowlist.prisma.whatsAppWebhookEvent.create).not.toHaveBeenCalled();
    expect(emptyAllowlist.waCustomers.resolveOrCreate).not.toHaveBeenCalled();
    expect(emptyAllowlist.waCustomers.applyStatusUpdate).not.toHaveBeenCalled();

    const unlistedDeps = makeDeps({ testRecipients: ['967771918046'] });
    const unlistedRes = await unlistedDeps.service.handleWebhook(raw, sig, payload);
    expect(unlistedRes.accepted).toBe(0);
    expect(unlistedRes.blockedUnverified).toBe(2);
    expect(unlistedDeps.prisma.whatsAppWebhookEvent.create).not.toHaveBeenCalled();
    expect(unlistedDeps.waCustomers.resolveOrCreate).not.toHaveBeenCalled();
    expect(unlistedDeps.waCustomers.recordInboundMessage).not.toHaveBeenCalled();

    // Direct processInboundEvent guard also blocks before resolveOrCreate.
    unlistedDeps.prisma.whatsAppWebhookEvent.findUnique.mockResolvedValueOnce({
      id: 'evt-queued-1',
      payload: parseSendZenWebhookEvents(payload).events[0],
    });
    const directRes = await unlistedDeps.service.processInboundEvent('evt-queued-1');
    expect(directRes).toEqual({ blockedUnverified: true, receiveOnly: true });
    expect(unlistedDeps.waCustomers.resolveOrCreate).not.toHaveBeenCalled();

    const warns = warnSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(warns).toContain('empty_allowlist');
    expect(warns).toContain('unlisted_sender');
    expect(warns).not.toContain('16315551234');
  });
});
