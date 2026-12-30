import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  WhatsAppConversationStatus,
  WhatsAppMessageStatus,
  WhatsAppWebhookEventStatus,
} from '@prisma/client';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppService } from './whatsapp.service';
import { GeminiCommerceService } from './gemini-commerce.service';

describe('WhatsApp Unified Manual & Auto-Reply System', () => {
  describe('WhatsAppClient outbound retry safety', () => {
    const makeClient = () => {
      const cfg = {
        get: jest.fn((key: string) => {
          if (key === 'whatsapp') {
            return {
              enabled: true,
              autoReplyEnabled: true,
              sandboxMode: false,
              apiVersion: 'v21.0',
              phoneNumberId: '1539143442615641',
              accessToken: 'test-token',
              appSecret: 'test-secret',
              verifyToken: 'test-verify',
              testRecipients: [],
            };
          }
          return undefined;
        }),
      } as unknown as ConfigService;
      return new WhatsAppClient(cfg);
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('does not retry on 5xx responses from Meta Graph API', async () => {
      const client = makeClient();
      const fetchMock = jest.spyOn(global, 'fetch' as any).mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => ({ error: { code: 2, message: 'Temporary Meta error' } }),
      } as any);

      const res = await client.sendText('967771918046', 'مرحباً');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.status).toBe('FAILED');
      expect(res.errorCode).toBe('2');
    });

    it('does not retry on ambiguous network timeout errors', async () => {
      const client = makeClient();
      const fetchMock = jest.spyOn(global, 'fetch' as any).mockRejectedValue(new Error('ETIMEDOUT'));

      const res = await client.sendText('967771918046', 'مرحباً');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.status).toBe('FAILED');
      expect(res.errorCode).toBe('AMBIGUOUS_TIMEOUT');
    });
  });

  describe('WhatsAppService controls, manual send, and auto-reply guardrails', () => {
    const buildHarness = () => {
      const appSettings = new Map<string, any>();
      const auditLogs: any[] = [];
      const cacheMap = new Map<string, any>();
      const outboundMessages: any[] = [];
      const webhookEvents = new Map<string, any>();
      const conversations = new Map<string, any>([
        [
          'conv-1',
          {
            id: 'conv-1',
            status: WhatsAppConversationStatus.ACTIVE,
            stage: 'BROWSING',
            draftCheckout: {},
            waCustomer: {
              id: 'wac-1',
              waId: '967771918046',
              locale: 'ar',
              customerId: 'cust-1',
              customer: {
                id: 'cust-1',
                fullName: 'أنور',
                qualificationStatus: 'ELIGIBLE',
              },
            },
          },
        ],
      ]);
      let latestInboundAt = new Date();

      const prisma: any = {
        appSetting: {
          findUnique: jest.fn(async ({ where }: any) => appSettings.get(where.key) ?? null),
          upsert: jest.fn(async ({ where, create, update }: any) => {
            const existing = appSettings.get(where.key);
            const next = existing ? { ...existing, ...update } : { ...create };
            appSettings.set(where.key, next);
            return next;
          }),
        },
        auditLog: {
          create: jest.fn(async ({ data }: any) => {
            const row = { id: `audit-${auditLogs.length + 1}`, ...data };
            auditLogs.push(row);
            return row;
          }),
        },
        whatsAppWebhookEvent: {
          updateMany: jest.fn(async ({ where, data }: any) => {
            const ev = webhookEvents.get(where.id);
            if (!ev || !where.status?.in?.includes(ev.status)) return { count: 0 };
            ev.status = data.status;
            return { count: 1 };
          }),
          findUnique: jest.fn(async ({ where }: any) => webhookEvents.get(where.id) ?? null),
          update: jest.fn(async ({ where, data }: any) => {
            const ev = webhookEvents.get(where.id);
            if (ev) Object.assign(ev, data);
            return ev;
          }),
        },
        whatsAppConversation: {
          findFirst: jest.fn(async ({ where }: any) => conversations.get(where.id) ?? null),
          update: jest.fn(async ({ where, data }: any) => {
            const c = conversations.get(where.id);
            if (c) Object.assign(c, data);
            return c;
          }),
        },
        whatsAppMessage: {
          findFirst: jest.fn(async () => ({ createdAt: latestInboundAt })),
        },
      };

      const cfg: any = {
        get: jest.fn((key: string) => {
          if (key === 'whatsapp') {
            return {
              enabled: true,
              autoReplyEnabled: true,
              sandboxMode: false,
              apiVersion: 'v21.0',
              phoneNumberId: '1539143442615641',
              accessToken: 'test-token',
              appSecret: 'test-secret',
              verifyToken: 'test-verify',
              otpTemplateName: 'auth_otp',
              testRecipients: [],
              rateLimitPerMinute: 12,
              rateLimitPerDay: 200,
            };
          }
          return undefined;
        }),
      };

      const keyLocks = new Map<string, Promise<void>>();
      const withKeyLock = async <T>(k: string, fn: () => Promise<T>): Promise<T> => {
        const prev = keyLocks.get(k) ?? Promise.resolve();
        let release!: () => void;
        const next = new Promise<void>((res) => {
          release = res;
        });
        const tail = prev.then(() => next, () => next);
        keyLocks.set(k, tail);
        await prev.catch(() => undefined);
        try {
          return await fn();
        } finally {
          release();
          if (keyLocks.get(k) === tail) keyLocks.delete(k);
        }
      };

      const cache: any = {
        get: jest.fn(async (k: string) => cacheMap.get(k) ?? null),
        set: jest.fn(async (k: string, v: any) => {
          cacheMap.set(k, v);
        }),
        increment: jest.fn(async (k: string) => {
          const next = (cacheMap.get(k) ?? 0) + 1;
          cacheMap.set(k, next);
          return next;
        }),
        atomicUpdate: jest.fn(
          async (
            k: string,
            _defaultTtl: number,
            updater: (cur: any, exp: number | undefined) => { next: any; ttlSeconds?: number },
          ) => {
            return withKeyLock(k, async () => {
              const cur = cacheMap.get(k);
              const { next } = updater(cur, undefined);
              if (next === null) {
                cacheMap.delete(k);
                return null;
              }
              cacheMap.set(k, next);
              return next;
            });
          },
        ),
      };

      const queue: any = {
        driver: 'inline',
        register: jest.fn(),
        add: jest.fn(),
      };

      const waClient: any = {
        canSend: true,
        isSandboxMode: false,
        isSandboxRecipientAllowed: jest.fn(() => true),
        tagTestMessage: jest.fn((t: string) => t),
        markAsRead: jest.fn(async () => undefined),
        sendText: jest.fn(async () => ({ externalMessageId: 'wamid.out.1', status: 'SENT' })),
        sendTemplate: jest.fn(async () => ({ externalMessageId: 'wamid.tpl.1', status: 'SENT' })),
        sendInteractiveList: jest.fn(async () => ({ externalMessageId: 'wamid.list.1', status: 'SENT' })),
      };

      const waCustomers: any = {
        resolveOrCreate: jest.fn(async () => ({
          id: 'wac-1',
          waId: '967771918046',
          locale: 'ar',
          customerId: 'cust-1',
          customer: {
            id: 'cust-1',
            fullName: 'أنور',
            qualificationStatus: 'ELIGIBLE',
          },
        })),
        getOrCreateConversation: jest.fn(async () => conversations.get('conv-1')),
        updateLocale: jest.fn(async () => undefined),
        recordInboundMessage: jest.fn(async () => ({ created: true, message: { id: 'in-1' } })),
        recordOutboundMessage: jest.fn(async (input: any) => {
          const row = { id: `out-${outboundMessages.length + 1}`, ...input };
          outboundMessages.push(row);
          return row;
        }),
        markMessageStatus: jest.fn(async () => undefined),
        updateConversationStage: jest.fn(async () => undefined),
      };

      const geminiCommerce: any = {
        respond: jest.fn(async () => ({
          replyText: 'أهلاً بك، يتوفر لدينا ورق A4.',
          lang: 'ar',
          productCards: [],
          quickAction: 'NONE',
          needsHumanReview: false,
        })),
        generateDraftReply: jest.fn(async () => ({
          draftText: 'مسودة مقترحة',
          language: 'ar',
          productCards: [],
          usedFallback: false,
          requiresHumanReview: true,
        })),
      };

      const tools: any = { executeTool: jest.fn(async () => ({ products: [] })) };
      const delivery: any = {};
      const paymentMethods: any = {};
      const qualification: any = {
        needsQualification: jest.fn(() => false),
        handleInboundGate: jest.fn(async () => ({ intercepted: false })),
      };
      const invoicePdf: any = {};

      const makeService = () =>
        new WhatsAppService(
          prisma,
          cfg,
          cache,
          queue,
          waClient,
          waCustomers,
          geminiCommerce,
          tools,
          delivery,
          paymentMethods,
          qualification,
          invoicePdf,
        );

      const service = makeService();

      const actor: any = { id: 'adm-1', fullName: 'Admin One', email: 'admin@tawreedpluse.ye', isSuperAdmin: true, permissions: [] };

      const seedInboundEvent = (eventId: string, externalMessageId: string, textBody: string, timestampIso?: string) => {
        webhookEvents.set(eventId, {
          id: eventId,
          status: WhatsAppWebhookEventStatus.PENDING,
          payload: {
            waId: '967771918046',
            profileName: 'أنور',
            externalMessageId,
            messageType: 'TEXT',
            textBody,
            ...(timestampIso ? { timestampIso } : {}),
            raw: {},
          },
        });
      };

      return {
        service,
        makeService,
        actor,
        prisma,
        cache,
        waClient,
        waCustomers,
        geminiCommerce,
        auditLogs,
        conversations,
        outboundMessages,
        seedInboundEvent,
        setLatestInboundAt: (d: Date) => {
          latestInboundAt = d;
        },
      };
    };

    it('defaults manualSendEnabled and autoReplyEnabled to false and keeps them independent', async () => {
      const h = buildHarness();
      const initial = await h.service.getControls();
      expect(initial.manualSendEnabled).toBe(false);
      expect(initial.autoReplyEnabled).toBe(false);
      expect(initial.effectiveManualSendEnabled).toBe(false);
      expect(initial.effectiveAutoReplyEnabled).toBe(false);

      // Enable manual sending independently
      const afterManual = await h.service.updateControls({ manualSendEnabled: true }, h.actor);
      expect(afterManual.manualSendEnabled).toBe(true);
      expect(afterManual.autoReplyEnabled).toBe(false);
      expect(afterManual.effectiveManualSendEnabled).toBe(true);
      expect(afterManual.effectiveAutoReplyEnabled).toBe(false);
      expect(h.auditLogs).toHaveLength(1);
      expect(h.auditLogs[0].action).toBe('whatsapp.controls.updated');
    });

    it('requires explicit confirmation to enable Gemini auto-reply', async () => {
      const h = buildHarness();
      await expect(
        h.service.updateControls({ autoReplyEnabled: true }, h.actor),
      ).rejects.toThrow(BadRequestException);

      const enabled = await h.service.updateControls(
        { autoReplyEnabled: true, confirmAutoReply: true },
        h.actor,
      );
      expect(enabled.autoReplyEnabled).toBe(true);
      expect(enabled.effectiveAutoReplyEnabled).toBe(true);
      expect(enabled.manualSendEnabled).toBe(false);
    });

    it('enforces confirmation, toggle, idempotency, 24h window, and no-Gemini rule on sendManualMessage', async () => {
      const h = buildHarness();
      const dtoBase = { text: 'مرحباً بك في توريد بلس', clientMessageId: 'cid-12345678', confirmed: true };

      // Fails when manualSendEnabled is false
      await expect(h.service.sendManualMessage('conv-1', dtoBase, h.actor)).rejects.toThrow(ForbiddenException);

      await h.service.updateControls({ manualSendEnabled: true }, h.actor);

      // Fails when confirmed !== true
      await expect(
        h.service.sendManualMessage('conv-1', { ...dtoBase, confirmed: false }, h.actor),
      ).rejects.toThrow(BadRequestException);

      // Fails on blank text
      await expect(
        h.service.sendManualMessage('conv-1', { text: '   ', clientMessageId: 'cid-blank-01', confirmed: true }, h.actor),
      ).rejects.toThrow(BadRequestException);

      // Succeeds inside 24h window and caches idempotency
      const first = await h.service.sendManualMessage('conv-1', dtoBase, h.actor);
      const replay = await h.service.sendManualMessage('conv-1', dtoBase, h.actor);
      expect(first.status).toBe(WhatsAppMessageStatus.SENT);
      expect(replay).toEqual(first);
      expect(h.waClient.sendText).toHaveBeenCalledTimes(1);
      expect(h.waClient.sendText).toHaveBeenCalledWith('967771918046', 'مرحباً بك في توريد بلس');
      expect(h.geminiCommerce.respond).not.toHaveBeenCalled();

      // Outside 24h window: blocks free-form text, rejects unapproved template, allows approved template
      h.setLatestInboundAt(new Date(Date.now() - 26 * 60 * 60 * 1000));
      await expect(
        h.service.sendManualMessage('conv-1', { text: 'متابعة', clientMessageId: 'cid-expired-1', confirmed: true }, h.actor),
      ).rejects.toThrow(BadRequestException);

      await expect(
        h.service.sendManualMessage('conv-1', { templateName: 'unapproved_tpl', clientMessageId: 'cid-expired-2', confirmed: true }, h.actor),
      ).rejects.toThrow(BadRequestException);

      const tplRes = await h.service.sendManualMessage(
        'conv-1',
        { templateName: 'auth_otp', templateLanguage: 'ar', clientMessageId: 'cid-expired-3', confirmed: true },
        h.actor,
      );
      expect(tplRes.status).toBe(WhatsAppMessageStatus.SENT);
      expect(h.waClient.sendTemplate).toHaveBeenCalledWith('967771918046', 'auth_otp', 'ar');
    });

    it('skips auto-reply when autoReplyEnabled is false and escalates without sending when needsHumanReview is true', async () => {
      const h = buildHarness();
      // Enable manualSendEnabled ONLY — autoReplyEnabled stays false
      await h.service.updateControls({ manualSendEnabled: true }, h.actor);

      h.seedInboundEvent('ev-1', 'wamid.in.1', 'أريد سعر ورق A4');
      const res1 = await h.service.processInboundEvent('ev-1');
      expect(res1.receiveOnly).toBe(true);
      expect(h.geminiCommerce.respond).not.toHaveBeenCalled();
      expect(h.waClient.sendText).not.toHaveBeenCalled();

      // Enable autoReplyEnabled, but Gemini signals needsHumanReview -> escalate without sending
      await h.service.updateControls({ autoReplyEnabled: true, confirmAutoReply: true }, h.actor);
      h.geminiCommerce.respond.mockResolvedValueOnce({
        replyText: 'عذراً',
        lang: 'ar',
        productCards: [],
        quickAction: 'NONE',
        needsHumanReview: true,
        escalationReason: 'Low confidence / unavailable',
      });

      h.seedInboundEvent('ev-2', 'wamid.in.2', 'طلب خاص غير واضح');
      await h.service.processInboundEvent('ev-2');
      expect(h.geminiCommerce.respond).toHaveBeenCalledTimes(1);
      expect(h.waClient.sendText).not.toHaveBeenCalled();
      expect(h.conversations.get('conv-1').status).toBe(WhatsAppConversationStatus.ESCALATED);
    });
  });

  describe('GeminiCommerceService needsHumanReview fallback', () => {
    it('flags needsHumanReview when deterministic fallback finds no matching catalog products', async () => {
      const prisma: any = {
        whatsAppMessage: {
          findMany: jest.fn(async () => []),
        },
      };
      const productsPublic: any = {
        list: jest.fn(async () => ({ data: [] })),
      };
      const geminiClient: any = {
        isAvailable: jest.fn(() => false),
      };
      const cfg: any = {
        get: jest.fn(() => ({})),
      };
      const tools: any = {
        executeTool: jest.fn(async () => ({ products: [] })),
      };

      const svc = new GeminiCommerceService(prisma, cfg, geminiClient, tools, productsPublic);
      const res = await svc.respond({
        conversationId: 'conv-1',
        customerId: 'cust-1',
        customerName: 'أنور',
        conversationStatus: WhatsAppConversationStatus.ACTIVE,
        draftCheckout: {},
        messageText: 'منتج غير موجود إطلاقاً',
        lang: 'ar',
      });

      expect(res.needsHumanReview).toBe(true);
      expect(res.escalationReason).toBeDefined();
    });
  });

  describe('Final hardening: concurrency, whatsapp:send RBAC, and rate-limit notice safety', () => {
    const buildConcurrentHarness = () => {
      const appSettings = new Map<string, any>();
      appSettings.set('WHATSAPP_CONTROLS', { key: 'WHATSAPP_CONTROLS', value: { manualSendEnabled: true, autoReplyEnabled: true } });
      const cacheMap = new Map<string, any>();
      const keyLocks = new Map<string, Promise<void>>();
      const withKeyLock = async <T>(k: string, fn: () => Promise<T>): Promise<T> => {
        const prev = keyLocks.get(k) ?? Promise.resolve();
        let release!: () => void;
        const next = new Promise<void>((res) => {
          release = res;
        });
        const tail = prev.then(() => next, () => next);
        keyLocks.set(k, tail);
        await prev.catch(() => undefined);
        try {
          return await fn();
        } finally {
          release();
          if (keyLocks.get(k) === tail) keyLocks.delete(k);
        }
      };

      const conversations = new Map<string, any>([
        [
          'conv-1',
          {
            id: 'conv-1',
            status: WhatsAppConversationStatus.ACTIVE,
            stage: 'BROWSING',
            draftCheckout: {},
            waCustomer: {
              id: 'wac-1',
              waId: '967771918046',
              locale: 'ar',
              customerId: 'cust-1',
              customer: { id: 'cust-1', fullName: 'أنور', qualificationStatus: 'ELIGIBLE' },
            },
          },
        ],
      ]);
      const webhookEvents = new Map<string, any>();

      const prisma: any = {
        appSetting: { findUnique: jest.fn(async ({ where }: any) => appSettings.get(where.key) ?? null) },
        whatsAppConversation: {
          findFirst: jest.fn(async ({ where }: any) => conversations.get(where.id) ?? null),
          update: jest.fn(async ({ where, data }: any) => {
            const c = conversations.get(where.id);
            if (c) Object.assign(c, data);
            return c;
          }),
        },
        whatsAppMessage: { findFirst: jest.fn(async () => ({ createdAt: new Date() })) },
        whatsAppWebhookEvent: {
          updateMany: jest.fn(async ({ where, data }: any) => {
            const ev = webhookEvents.get(where.id);
            if (!ev || !where.status?.in?.includes(ev.status)) return { count: 0 };
            ev.status = data.status;
            return { count: 1 };
          }),
          findUnique: jest.fn(async ({ where }: any) => webhookEvents.get(where.id) ?? null),
          update: jest.fn(async ({ where, data }: any) => {
            const ev = webhookEvents.get(where.id);
            if (ev) Object.assign(ev, data);
            return ev;
          }),
        },
      };
      const cfg: any = {
        get: jest.fn((key: string) =>
          key === 'whatsapp'
            ? {
                enabled: true,
                autoReplyEnabled: true,
                sandboxMode: false,
                apiVersion: 'v21.0',
                phoneNumberId: '1539143442615641',
                accessToken: 'test-token',
                appSecret: 'test-secret',
                verifyToken: 'test-verify',
                rateLimitPerMinute: 1,
                rateLimitPerDay: 200,
                testRecipients: [],
              }
            : undefined,
        ),
      };
      const cache: any = {
        get: jest.fn(async (k: string) => cacheMap.get(k) ?? null),
        set: jest.fn(async (k: string, v: any) => cacheMap.set(k, v)),
        increment: jest.fn(async (k: string) => {
          const next = (cacheMap.get(k) ?? 0) + 1;
          cacheMap.set(k, next);
          return next;
        }),
        atomicUpdate: jest.fn(async (k: string, _ttl: number, updater: (c: any) => { next: any; ttlSeconds?: number }) =>
          withKeyLock(k, async () => {
            const cur = cacheMap.get(k);
            const { next } = updater(cur);
            if (next === null) {
              cacheMap.delete(k);
              return null;
            }
            cacheMap.set(k, next);
            return next;
          }),
        ),
      };
      const waClient: any = {
        canSend: true,
        isSandboxMode: false,
        isSandboxRecipientAllowed: jest.fn(() => true),
        tagTestMessage: jest.fn((t: string) => t),
        markAsRead: jest.fn(async () => undefined),
        sendText: jest.fn(async () => {
          await new Promise((r) => setTimeout(r, 25));
          return { externalMessageId: 'wamid.concurrent.1', status: 'SENT' };
        }),
      };
      let outSeq = 0;
      const waCustomers: any = {
        resolveOrCreate: jest.fn(async () => ({
          id: 'wac-1',
          waId: '967771918046',
          locale: 'ar',
          customerId: 'cust-1',
          customer: { id: 'cust-1', fullName: 'أنور', qualificationStatus: 'ELIGIBLE' },
        })),
        getOrCreateConversation: jest.fn(async () => conversations.get('conv-1')),
        updateLocale: jest.fn(async () => undefined),
        recordInboundMessage: jest.fn(async () => ({ created: true, message: { id: 'in-1' } })),
        recordOutboundMessage: jest.fn(async (input: any) => ({ id: `out-${++outSeq}`, ...input })),
      };
      const makeSvc = () =>
        new WhatsAppService(
          prisma,
          cfg,
          cache,
          { driver: 'inline', register: jest.fn(), add: jest.fn() } as any,
          waClient,
          waCustomers,
          { respond: jest.fn() } as any,
          {} as any,
          {} as any,
          {} as any,
          { handleInboundGate: jest.fn(async () => ({ intercepted: false })) } as any,
          {} as any,
        );
      return { makeSvc, waClient, cache, webhookEvents, conversations };
    };

    it('prevents duplicate Meta sends across concurrent multi-instance sendManualMessage requests and locks AMBIGUOUS_TIMEOUT for 24h', async () => {
      const h = buildConcurrentHarness();
      const svcA = h.makeSvc();
      const svcB = h.makeSvc();
      const actor: any = { id: 'adm-1', fullName: 'Sender', email: 's@tawreedpluse.ye', isSuperAdmin: true, permissions: [] };
      const dto = { text: 'رسالة متزامنة', clientMessageId: 'cid-race-0001', confirmed: true };

      const [r1, r2] = await Promise.all([
        svcA.sendManualMessage('conv-1', dto, actor),
        svcB.sendManualMessage('conv-1', dto, actor),
      ]);

      expect(h.waClient.sendText).toHaveBeenCalledTimes(1);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([WhatsAppMessageStatus.QUEUED, WhatsAppMessageStatus.SENT]);

      // Sequential retry after completion returns cached SENT result without resending
      const retry = await svcB.sendManualMessage('conv-1', dto, actor);
      expect(retry.status).toBe(WhatsAppMessageStatus.SENT);
      expect(h.waClient.sendText).toHaveBeenCalledTimes(1);

      // Ambiguous timeout locks key for 24h and never retries
      h.waClient.sendText.mockResolvedValueOnce({
        externalMessageId: null,
        status: 'FAILED',
        errorCode: 'AMBIGUOUS_TIMEOUT',
        errorMessage: 'Request timed out',
      });
      const ambDto = { text: 'رسالة غامضة', clientMessageId: 'cid-ambig-001', confirmed: true };
      const amb1 = await svcA.sendManualMessage('conv-1', ambDto, actor);
      const amb2 = await svcB.sendManualMessage('conv-1', ambDto, actor);
      expect(amb1.errorCode).toBe('AMBIGUOUS_TIMEOUT');
      expect(amb2.errorCode).toBe('AMBIGUOUS_TIMEOUT');
      expect(h.waClient.sendText).toHaveBeenCalledTimes(2);
    });

    it('enforces whatsapp:send permission in catalog and controller without granting it to ordinary roles', async () => {
      const { ALL_PERMISSIONS, SYSTEM_ROLES } = await import('../permissions/permission.catalog');
      const { AdminWhatsAppController } = await import('./whatsapp.controller');
      const { PERMISSIONS_KEY } = await import('../../common/decorators');

      expect(ALL_PERMISSIONS.some((p) => p.slug === 'whatsapp:send')).toBe(true);
      for (const roleName of ['ADMIN', 'ORDER_MANAGER', 'CUSTOMER_SUPPORT', 'PRODUCT_MANAGER', 'INVENTORY_MANAGER', 'ACCOUNTANT']) {
        const role = SYSTEM_ROLES.find((r) => r.name === roleName);
        expect(role).toBeDefined();
        expect(role!.permissions).not.toContain('whatsapp:send');
      }

      const sendPerms = Reflect.getMetadata(PERMISSIONS_KEY, AdminWhatsAppController.prototype.sendManualMessage);
      const draftPerms = Reflect.getMetadata(PERMISSIONS_KEY, AdminWhatsAppController.prototype.generateAiDraft);
      expect(sendPerms).toEqual(['whatsapp:send']);
      expect(draftPerms).toEqual(['whatsapp:view']);
    });

    it('deduplicates rate-limit notices within cooldown and escalates outside 24h window without sending free-form text', async () => {
      const h = buildConcurrentHarness();
      const svc = h.makeSvc();
      // Rate limit = 1/min; 1st message passes until handleInboundGate? Let's make 2nd & 3rd hit rate limit!
      h.webhookEvents.set('ev-1', {
        id: 'ev-1',
        status: WhatsAppWebhookEventStatus.PENDING,
        payload: { waId: '967771918046', profileName: 'أنور', externalMessageId: 'wamid.1', messageType: 'TEXT', textBody: '1', raw: {} },
      });
      h.webhookEvents.set('ev-2', {
        id: 'ev-2',
        status: WhatsAppWebhookEventStatus.PENDING,
        payload: { waId: '967771918046', profileName: 'أنور', externalMessageId: 'wamid.2', messageType: 'TEXT', textBody: '2', raw: {} },
      });
      h.webhookEvents.set('ev-3', {
        id: 'ev-3',
        status: WhatsAppWebhookEventStatus.PENDING,
        payload: { waId: '967771918046', profileName: 'أنور', externalMessageId: 'wamid.3', messageType: 'TEXT', textBody: '3', raw: {} },
      });

      // Trigger first rate-limit notice (2nd message exceeds rateLimitPerMinute=1)
      await svc.processInboundEvent('ev-1').catch(() => undefined); // passes rate limit, hits mock undefined response safely
      await svc.processInboundEvent('ev-2'); // sends 1 rate-limit notice
      await svc.processInboundEvent('ev-3'); // suppressed duplicate notice -> escalates silently

      expect(h.waClient.sendText).toHaveBeenCalledTimes(1);
      expect(h.conversations.get('conv-1').status).toBe(WhatsAppConversationStatus.ESCALATED);

      // Outside 24h window: escalates without sending free-form text even if cooldown cache is empty
      h.waClient.sendText.mockClear();
      await h.cache.set('wa:rl-notice:sent:conv-1', null); // clear notice key
      const oldIso = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString();
      h.webhookEvents.set('ev-old', {
        id: 'ev-old',
        status: WhatsAppWebhookEventStatus.PENDING,
        payload: {
          waId: '967771918046',
          profileName: 'أنور',
          externalMessageId: 'wamid.old',
          messageType: 'TEXT',
          textBody: 'old',
          timestampIso: oldIso,
          raw: {},
        },
      });
      await svc.processInboundEvent('ev-old');
      expect(h.waClient.sendText).not.toHaveBeenCalled();
      expect(h.conversations.get('conv-1').status).toBe(WhatsAppConversationStatus.ESCALATED);
    });

    it('detects Meta 131037 without retrying, records meta_131037_display_name_unapproved, trips circuit breaker to protect Gemini quota while saving inbound messages, and clears on recovery', async () => {
      const fetchMock = jest.spyOn(global, 'fetch' as any).mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({
          error: {
            code: 131037,
            message: '(#131037) WhatsApp provided number needs display name approval before message can be sent.',
          },
        }),
      } as any);
      const client = new WhatsAppClient({
        get: jest.fn((k: string) =>
          k === 'whatsapp'
            ? {
                enabled: true,
                autoReplyEnabled: true,
                sandboxMode: false,
                apiVersion: 'v21.0',
                phoneNumberId: '1539143442615641',
                accessToken: 'tok',
                appSecret: 'sec',
                verifyToken: 'ver',
                graphBaseUrl: 'https://graph.facebook.com',
                testRecipients: [],
              }
            : undefined,
        ),
      } as unknown as ConfigService);

      const clientRes = await client.sendText('967771918046', 'مرحباً');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(clientRes.status).toBe('FAILED');
      expect(clientRes.errorCode).toBe('131037');
      expect(clientRes.errorMessage).toBe('meta_131037_display_name_unapproved');
      fetchMock.mockRestore();

      const h = buildConcurrentHarness();
      const geminiRespond = jest.fn(async () => ({
        replyText: 'أهلاً',
        lang: 'ar',
        productCards: [],
        quickAction: 'NONE',
      }));
      const recordOutbound = jest.fn(async (input: any) => ({ id: 'out-131037', ...input }));
      const recordInbound = jest.fn(async () => ({ created: true, message: { id: 'in-1' } }));
      const cacheMap = new Map<string, any>();
      const sharedCache: any = {
        get: jest.fn(async (k: string) => cacheMap.get(k) ?? null),
        set: jest.fn(async (k: string, v: any) => cacheMap.set(k, v)),
        del: jest.fn(async (k: string) => cacheMap.delete(k)),
        increment: jest.fn(async (k: string) => {
          const next = (cacheMap.get(k) ?? 0) + 1;
          cacheMap.set(k, next);
          return next;
        }),
        atomicUpdate: jest.fn(async (k: string, _ttl: number, updater: (c: any) => { next: any }) => {
          const { next } = updater(cacheMap.get(k));
          if (next === null) cacheMap.delete(k);
          else cacheMap.set(k, next);
          return next;
        }),
      };

      const prisma: any = {
        appSetting: { findUnique: jest.fn(async () => ({ key: 'WHATSAPP_CONTROLS', value: { manualSendEnabled: true, autoReplyEnabled: true } })) },
        whatsAppConversation: {
          findFirst: jest.fn(async () => ({ id: 'conv-1', waCustomer: { waId: '967771918046' } })),
          update: jest.fn(async () => ({})),
        },
        whatsAppMessage: { findFirst: jest.fn(async () => ({ createdAt: new Date() })) },
        whatsAppWebhookEvent: {
          updateMany: jest.fn(async () => ({ count: 1 })),
          findUnique: jest.fn(async ({ where }: any) => h.webhookEvents.get(where.id) ?? null),
          update: jest.fn(async () => ({})),
        },
      };
      const svc = new WhatsAppService(
        prisma,
        {
          get: jest.fn((k: string) =>
            k === 'whatsapp'
              ? {
                  enabled: true,
                  autoReplyEnabled: true,
                  sandboxMode: false,
                  apiVersion: 'v21.0',
                  phoneNumberId: '1539143442615641',
                  accessToken: 'tok',
                  appSecret: 'sec',
                  verifyToken: 'ver',
                  rateLimitPerMinute: 12,
                  rateLimitPerDay: 200,
                  testRecipients: [],
                }
              : undefined,
          ),
        } as any,
        sharedCache,
        { driver: 'inline', register: jest.fn(), add: jest.fn() } as any,
        {
          canSend: true,
          isSandboxMode: false,
          markAsRead: jest.fn(async () => undefined),
          sendText: jest.fn()
            .mockResolvedValueOnce({ externalMessageId: null, status: 'FAILED', errorCode: '131037', errorMessage: 'meta_131037_display_name_unapproved' })
            .mockResolvedValueOnce({ externalMessageId: 'wamid.recovered', status: 'SENT' }),
        } as any,
        {
          resolveOrCreate: jest.fn(async () => ({ id: 'wac-1', waId: '967771918046', locale: 'ar', customerId: 'cust-1', customer: { id: 'cust-1', fullName: 'أنور' } })),
          getOrCreateConversation: jest.fn(async () => ({ id: 'conv-1', status: WhatsAppConversationStatus.ACTIVE, draftCheckout: {} })),
          updateLocale: jest.fn(async () => undefined),
          recordInboundMessage: recordInbound,
          recordOutboundMessage: recordOutbound,
        } as any,
        { respond: geminiRespond } as any,
        {} as any,
        {} as any,
        {} as any,
        { handleInboundGate: jest.fn(async () => ({ handled: false })) } as any,
        {} as any,
      );

      const actor: any = { id: 'adm-1', fullName: 'Admin', email: 'a@t.ye', isSuperAdmin: true, permissions: [] };
      const failSend = await svc.sendManualMessage('conv-1', { text: 'اختبار', clientMessageId: 'cid-131037-1', confirmed: true }, actor);
      expect(failSend.status).toBe(WhatsAppMessageStatus.FAILED);
      expect(failSend.errorCode).toBe('131037');
      expect(failSend.errorMessage).toBe('meta_131037_display_name_unapproved');
      expect(recordOutbound).toHaveBeenCalledWith(
        expect.objectContaining({ status: WhatsAppMessageStatus.FAILED, errorCode: '131037', errorMessage: 'meta_131037_display_name_unapproved' }),
      );
      expect((await svc.getControls()).displayNameBlocked).toBe(true);

      // Subsequent inbound webhook still saves to DB, but skips Gemini to protect quota
      h.webhookEvents.set('ev-blocked', {
        id: 'ev-blocked',
        status: WhatsAppWebhookEventStatus.PENDING,
        payload: { waId: '967771918046', profileName: 'أنور', externalMessageId: 'wamid.blk.1', messageType: 'TEXT', textBody: 'مرحباً', raw: {} },
      });
      const inboundRes = await svc.processInboundEvent('ev-blocked');
      expect(inboundRes.receiveOnly).toBe(true);
      expect(recordInbound).toHaveBeenCalledTimes(1);
      expect(geminiRespond).not.toHaveBeenCalled();

      // Recovery: successful manual send clears the 131037 circuit breaker
      const okSend = await svc.sendManualMessage('conv-1', { text: 'اختبار بعد الموافقة', clientMessageId: 'cid-131037-2', confirmed: true }, actor);
      expect(okSend.status).toBe(WhatsAppMessageStatus.SENT);
      expect((await svc.getControls()).displayNameBlocked).toBe(false);
    });

    it('returns SEARCH_ERROR on catalog lookup failure and distinguishes OUT_OF_STOCK in WhatsAppCommerceToolsService.searchProducts', async () => {
      const { WhatsAppCommerceToolsService } = await import('./whatsapp-commerce.tools');
      const productsPublic: any = {
        list: jest.fn()
          .mockRejectedValueOnce(new Error('DB connection timeout'))
          .mockResolvedValueOnce({ data: [], meta: { total: 0 } })
          .mockResolvedValueOnce({ data: [{ id: 'p-1', slug: 'pen-1', nameAr: 'قلم حبر', inStock: false }], meta: { total: 1 } }),
      };
      const toolsSvc = new WhatsAppCommerceToolsService(
        {
          category: { findFirst: jest.fn(async () => null) },
          aiToolLog: { create: jest.fn(async () => ({})) },
        } as any,
        { get: jest.fn(() => undefined) } as any,
        productsPublic,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { assertEligible: jest.fn(async () => undefined) } as any,
      );

      const ctx: any = {
        conversationId: 'conv-1',
        customerId: 'cust-1',
        lang: 'ar',
        model: 'gemini-flash-lite-latest',
        allowOrderConfirmation: false,
        discoveredProducts: new Map(),
        draftCheckout: {},
      };

      const errRes = await toolsSvc.executeTool('search_products', { query: 'الأقلام والدفاتر' }, ctx);
      expect(errRes).toMatchObject({ ok: false, errorCode: 'SEARCH_ERROR', availabilityStatus: 'SEARCH_ERROR', products: [] });

      const oosRes = await toolsSvc.executeTool('search_products', { query: 'أقلام' }, ctx);
      expect(oosRes).toMatchObject({ ok: true, availabilityStatus: 'OUT_OF_STOCK', products: [] });
    });
  });
});
