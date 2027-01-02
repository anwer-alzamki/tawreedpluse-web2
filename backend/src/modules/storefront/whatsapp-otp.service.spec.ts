import { ConfigService } from '@nestjs/config';
import type { CacheService } from '../../common/cache/cache.service';
import type { WhatsAppClient } from '../whatsapp/whatsapp.client';
import {
  WhatsAppOtpService,
  confirmInboundVerificationChallenge,
  type StoredOtpChallenge,
} from './whatsapp-otp.service';

describe('WhatsAppOtpService', () => {
  let cacheMap: Map<string, unknown>;
  let cacheMock: CacheService;
  let sendTemplateMock: jest.Mock;
  let whatsAppClientMock: Partial<WhatsAppClient>;
  let configMock: ConfigService;
  let service: WhatsAppOtpService;

  beforeEach(() => {
    cacheMap = new Map<string, unknown>();
    cacheMock = {
      get: jest.fn(async <T>(k: string) => (cacheMap.get(k) as T) ?? null),
      set: jest.fn(async (k: string, v: unknown) => {
        cacheMap.set(k, v);
      }),
      del: jest.fn(async (k: string) => {
        cacheMap.delete(k);
      }),
    } as unknown as CacheService;

    sendTemplateMock = jest.fn(async () => ({
      externalMessageId: 'wamid.test-otp-1',
      status: 'SENT' as const,
    }));

    whatsAppClientMock = {
      canSend: true,
      sendTemplate: sendTemplateMock,
    };

    configMock = {
      get: jest.fn(() => ({
        otpTemplateName: 'tawreed_otp_auth',
        otpTemplateLanguage: 'ar',
        otpTtlSeconds: 300,
        otpMaxAttempts: 5,
        otpResendCooldownSeconds: 60,
      })),
    } as unknown as ConfigService;

    service = new WhatsAppOtpService(cacheMock, configMock, whatsAppClientMock as WhatsAppClient);
  });

  const extractSentOtp = (callIndex = 0): string => {
    const components = sendTemplateMock.mock.calls[callIndex][3] as Array<{
      type: string;
      parameters: Array<{ text: string }>;
    }>;
    return components[0].parameters[0].text;
  };

  it('generates a 6-digit CSPRNG OTP, stores only a salted hash, and sends via Meta Authentication Template', async () => {
    const res = await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '771234567',
    });

    expect(res).toEqual({ issued: true, sent: true });
    expect(sendTemplateMock).toHaveBeenCalledTimes(1);
    expect(sendTemplateMock).toHaveBeenCalledWith(
      '+967771234567',
      'tawreed_otp_auth',
      'ar',
      expect.any(Array),
    );

    const otp = extractSentOtp(0);
    expect(otp).toMatch(/^\d{6}$/);

    const stored = cacheMap.get('storefront:otp:session:guest:s1:conv-1') as StoredOtpChallenge;
    expect(stored).toBeDefined();
    expect(stored.codeHashHex).toHaveLength(64);
    expect(JSON.stringify(stored)).not.toContain(otp);
  });

  it('verifies a correct OTP once and prevents replay', async () => {
    await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    const otp = extractSentOtp(0);

    const first = await service.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: otp,
    });
    expect(first).toEqual({ ok: true, customerId: 'cust-1', normalizedPhone: '+967771234567' });

    const replay = await service.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: otp,
    });
    expect(replay).toEqual({ ok: false, reason: 'INVALID_OR_EXPIRED' });
  });

  it('rejects expired OTP challenges', async () => {
    await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    const otp = extractSentOtp(0);

    const key = 'storefront:otp:session:guest:s1:conv-1';
    const stored = cacheMap.get(key) as StoredOtpChallenge;
    cacheMap.set(key, { ...stored, expiresAtMs: Date.now() - 1000 });

    const res = await service.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: otp,
    });
    expect(res).toEqual({ ok: false, reason: 'INVALID_OR_EXPIRED' });
    expect(cacheMap.has(key)).toBe(false);
  });

  it('enforces maximum verification attempts and locks out', async () => {
    await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    const otp = extractSentOtp(0);
    const wrongOtp = otp === '123456' ? '654321' : '123456';

    for (let i = 0; i < 4; i++) {
      const attempt = await service.verifyOtp({
        ownerKey: 'guest:s1',
        conversationId: 'conv-1',
        normalizedPhone: '+967771234567',
        otpCode: wrongOtp,
      });
      expect(attempt).toEqual({ ok: false, reason: 'INVALID_OR_EXPIRED' });
    }

    const fifth = await service.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: wrongOtp,
    });
    expect(fifth).toEqual({ ok: false, reason: 'MAX_ATTEMPTS' });

    const afterLock = await service.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: otp,
    });
    expect(afterLock).toEqual({ ok: false, reason: 'INVALID_OR_EXPIRED' });
  });

  it('enforces resend cooldown and invalidates prior OTP when a new one is issued', async () => {
    await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    const firstOtp = extractSentOtp(0);

    const immediateResend = await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    expect(immediateResend.issued).toBe(false);
    expect(immediateResend.reason).toBe('COOLDOWN_ACTIVE');
    expect(sendTemplateMock).toHaveBeenCalledTimes(1);

    // Expire cooldown and re-issue
    cacheMap.delete('storefront:otp:cooldown:guest:s1:+967771234567');
    const secondIssue = await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    expect(secondIssue).toEqual({ issued: true, sent: true });
    const secondOtp = extractSentOtp(1);

    if (firstOtp !== secondOtp) {
      const oldVerify = await service.verifyOtp({
        ownerKey: 'guest:s1',
        conversationId: 'conv-1',
        normalizedPhone: '+967771234567',
        otpCode: firstOtp,
      });
      expect(oldVerify).toEqual({ ok: false, reason: 'INVALID_OR_EXPIRED' });
    }

    const newVerify = await service.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: secondOtp,
    });
    expect(newVerify.ok).toBe(true);
  });

  it('prevents cross-session or cross-phone OTP verification', async () => {
    await service.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    const otp = extractSentOtp(0);

    const wrongOwner = await service.verifyOtp({
      ownerKey: 'guest:s2',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: otp,
    });
    expect(wrongOwner).toEqual({ ok: false, reason: 'INVALID_OR_EXPIRED' });

    const wrongPhone = await service.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+966551234567',
      otpCode: otp,
    });
    expect(wrongPhone).toEqual({ ok: false, reason: 'INVALID_OR_EXPIRED' });
  });

  it('fails closed without sending when WhatsApp outbound or template is not configured', async () => {
    const disabledService = new WhatsAppOtpService(
      cacheMock,
      { get: jest.fn(() => ({ otpTemplateName: '' })) } as unknown as ConfigService,
      { canSend: false, sendTemplate: sendTemplateMock } as unknown as WhatsAppClient,
    );

    const res = await disabledService.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });
    expect(res).toEqual({ issued: false, sent: false, reason: 'WHATSAPP_OTP_NOT_CONFIGURED' });
    expect(sendTemplateMock).not.toHaveBeenCalled();
  });

  it('disabled mode (default): does not send fallback text when template fails with 10 / 2388185 or #131037', async () => {
    const sendTextMock = jest.fn();
    sendTemplateMock.mockResolvedValueOnce({
      externalMessageId: null,
      status: 'FAILED',
      errorCode: '10',
      errorMessage: 'This WhatsApp Business account does not have permission to create message template (2388185)',
    });
    const svc = new WhatsAppOtpService(
      cacheMock,
      {
        get: jest.fn(() => ({
          phoneNumberId: '1487778661096002',
          otpTemplateName: 'tawreed_otp_auth',
          otpTemplateLanguage: 'ar',
          otpFallbackMode: 'disabled',
        })),
      } as unknown as ConfigService,
      { canSend: true, sendTemplate: sendTemplateMock, sendText: sendTextMock } as unknown as WhatsAppClient,
    );

    const res = await svc.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });

    expect(res).toEqual({ issued: false, sent: false, reason: 'DELIVERY_FAILED' });
    expect(sendTextMock).not.toHaveBeenCalled();
    expect(cacheMap.has('storefront:otp:session:guest:s1:conv-1')).toBe(false);
  });

  it('session_reply mode: sends plain text OTP when circuit is closed and 24h window is active', async () => {
    const sendTextMock = jest.fn(async (_to: string, _body: string) => ({
      externalMessageId: 'wamid.txt-1',
      status: 'SENT' as const,
    }));
    sendTemplateMock.mockResolvedValueOnce({
      externalMessageId: null,
      status: 'FAILED',
      errorCode: '10',
      errorMessage: '2388185',
    });
    const prismaMock = {
      whatsAppMessage: { findFirst: jest.fn(async () => ({ id: 'in-1' })) },
      auditLog: { create: jest.fn(async () => ({})) },
    };
    const svc = new WhatsAppOtpService(
      cacheMock,
      {
        get: jest.fn(() => ({
          phoneNumberId: '1487778661096002',
          otpTemplateName: 'tawreed_otp_auth',
          otpTemplateLanguage: 'ar',
          otpFallbackMode: 'session_reply',
        })),
      } as unknown as ConfigService,
      { canSend: true, sendTemplate: sendTemplateMock, sendText: sendTextMock } as unknown as WhatsAppClient,
      prismaMock as never,
    );

    const res = await svc.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });

    expect(res).toEqual({ issued: true, sent: true, fallbackMode: 'session_reply' });
    expect(sendTextMock).toHaveBeenCalledTimes(1);
    const sentBody = sendTextMock.mock.calls[0][1] as string;
    const otpMatch = sentBody.match(/\d{6}/);
    expect(otpMatch).not.toBeNull();

    const verified = await svc.verifyOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      normalizedPhone: '+967771234567',
      otpCode: otpMatch![0],
    });
    expect(verified).toEqual({ ok: true, customerId: 'cust-1', normalizedPhone: '+967771234567' });
  });

  it('session_reply mode: respects #131037 circuit breaker and records OTP_FALLBACK_PENDING audit without retrying', async () => {
    const sendTextMock = jest.fn();
    cacheMap.set('wa:circuit:131037:1487778661096002', { blocked: true });
    sendTemplateMock.mockResolvedValueOnce({
      externalMessageId: null,
      status: 'FAILED',
      errorCode: '131037',
      errorMessage: 'Display name unapproved',
    });
    const auditCreateMock = jest.fn(async () => ({}));
    const prismaMock = {
      whatsAppMessage: { findFirst: jest.fn(async () => ({ id: 'in-1' })) },
      auditLog: { create: auditCreateMock },
    };
    const svc = new WhatsAppOtpService(
      cacheMock,
      {
        get: jest.fn(() => ({
          phoneNumberId: '1487778661096002',
          otpTemplateName: 'tawreed_otp_auth',
          otpTemplateLanguage: 'ar',
          otpFallbackMode: 'session_reply',
        })),
      } as unknown as ConfigService,
      { canSend: true, sendTemplate: sendTemplateMock, sendText: sendTextMock } as unknown as WhatsAppClient,
      prismaMock as never,
    );

    const res = await svc.issueAndSendOtp({
      ownerKey: 'guest:s1',
      conversationId: 'conv-1',
      customerId: 'cust-1',
      phone: '+967771234567',
    });

    expect(res).toEqual({
      issued: false,
      sent: false,
      reason: 'OTP_FALLBACK_PENDING',
      fallbackMode: 'session_reply',
    });
    expect(sendTextMock).not.toHaveBeenCalled();
    expect(auditCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityType: 'WhatsAppOtpFallback',
          newValues: expect.objectContaining({ event: 'OTP_FALLBACK_PENDING', reason: 'circuit_131037_open' }),
        }),
      }),
    );
  });

  it('dev_console mode: issues hashed challenge with masked challengeRef in non-production and is blocked in production', async () => {
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'test';
      const devSvc = new WhatsAppOtpService(
        cacheMock,
        {
          get: jest.fn(() => ({
            phoneNumberId: '1487778661096002',
            otpTemplateName: '',
            otpFallbackMode: 'dev_console',
          })),
        } as unknown as ConfigService,
        { canSend: false, sendTemplate: sendTemplateMock } as unknown as WhatsAppClient,
      );
      const devRes = await devSvc.issueAndSendOtp({
        ownerKey: 'guest:s2',
        conversationId: 'conv-2',
        customerId: 'cust-2',
        phone: '+967771234567',
      });
      expect(devRes.issued).toBe(true);
      expect(devRes.sent).toBe(false);
      expect(devRes.fallbackMode).toBe('dev_console');
      expect(devRes.challengeRef).toMatch(/^[0-9a-f-]{8}$/i);

      process.env.NODE_ENV = 'production';
      const prodRes = await devSvc.issueAndSendOtp({
        ownerKey: 'guest:s3',
        conversationId: 'conv-3',
        customerId: 'cust-3',
        phone: '+967771234567',
      });
      expect(prodRes).toEqual({ issued: false, sent: false, reason: 'WHATSAPP_OTP_NOT_CONFIGURED' });
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('inbound verification: issues wa.me URL, confirms via webhook without outbound sends, and enforces single-use + token matching', async () => {
    const challenge = await service.issueInboundVerificationChallenge({
      ownerKey: 'guest:inb-1',
      conversationId: 'conv-inb-1',
      customerId: 'cust-inb-1',
      normalizedPhone: '+967771234567',
    });

    expect(challenge.displayPhone).toBe('+1 (555) 983-8579');
    expect(challenge.waMeUrl).toBe(`https://wa.me/15559838579?text=VERIFY-${challenge.shortToken}`);

    // Pending before inbound webhook arrives
    const beforeWebhook = await service.checkInboundVerificationStatus('guest:inb-1', 'conv-inb-1');
    expect(beforeWebhook.ok).toBe(false);
    expect(beforeWebhook.waMeUrl).toBe(challenge.waMeUrl);

    // Mismatched VERIFY-* token is rejected
    const wrongToken = await confirmInboundVerificationChallenge(cacheMock, '+967771234567', 'VERIFY-WRONGTKN');
    expect(wrongToken.matched).toBe(false);

    // Correct token confirms challenge
    const matched = await confirmInboundVerificationChallenge(
      cacheMock,
      '967771234567',
      `verify-${challenge.shortToken.toLowerCase()}`,
    );
    expect(matched.matched).toBe(true);

    // First status check succeeds and consumes challenge
    const verified = await service.checkInboundVerificationStatus('guest:inb-1', 'conv-inb-1');
    expect(verified).toEqual({
      ok: true,
      customerId: 'cust-inb-1',
      normalizedPhone: '+967771234567',
    });

    // Single-use: second check fails
    const replay = await service.checkInboundVerificationStatus('guest:inb-1', 'conv-inb-1');
    expect(replay.ok).toBe(false);
  });

  it('inbound verification: matches 00967 phone variants and falls back to VERIFY-* token from another number', async () => {
    const c1 = await service.issueInboundVerificationChallenge({
      ownerKey: 'guest:inb-2',
      conversationId: 'conv-inb-2',
      customerId: 'cust-inb-2',
      normalizedPhone: '+967771234567',
    });

    // 00967... format without VERIFY-* token still matches stored +967771234567
    const by00Phone = await confirmInboundVerificationChallenge(cacheMock, '00967771234567', 'مرحبا');
    expect(by00Phone.matched).toBe(true);
    const s1 = await service.checkInboundVerificationStatus('guest:inb-2', 'conv-inb-2');
    expect(s1.ok).toBe(true);

    // Token fallback: sending VERIFY-<shortToken> from a different number still confirms
    const c2 = await service.issueInboundVerificationChallenge({
      ownerKey: 'guest:inb-3',
      conversationId: 'conv-inb-3',
      customerId: 'cust-inb-3',
      normalizedPhone: '+967771234567',
    });
    const byTokenFallback = await confirmInboundVerificationChallenge(
      cacheMock,
      '966501234567',
      `VERIFY-${c2.shortToken}`,
    );
    expect(byTokenFallback.matched).toBe(true);
    const s2 = await service.checkInboundVerificationStatus('guest:inb-3', 'conv-inb-3');
    expect(s2).toEqual({
      ok: true,
      customerId: 'cust-inb-3',
      normalizedPhone: '+967771234567',
    });
  });

  it('inbound verification: matches VERIFY-29182AEE by token first, marks VERIFIED, and binds phoneVerified on session', async () => {
    // Seed an earlier challenge on the same phone so phoneKey points to the older one,
    // then seed a newer challenge and confirm by token first (simulating VERIFY-29182AEE).
    await service.issueInboundVerificationChallenge({
      ownerKey: 'guest:old',
      conversationId: 'conv-old',
      customerId: 'cust-old',
      normalizedPhone: '+967771234567',
    });
    const target = await service.issueInboundVerificationChallenge({
      ownerKey: 'guest:new',
      conversationId: 'conv-new',
      customerId: 'cust-new',
      normalizedPhone: '+967771234567',
    });
    // Simulate active storefront conversation in cache
    cacheMap.set('storefront:conv:guest:new:conv-new', {
      id: 'conv-new',
      ownerKey: 'guest:new',
      onboarding: { stage: 'awaiting_returning_otp', phoneVerified: false },
    });

    // Overwrite phoneKey with older challenge to prove token-first lookup wins
    cacheMap.set('storefront:inbound-verify:phone:+967771234567', {
      challengeId: 'stale-challenge-id',
      ownerKey: 'guest:old',
      conversationId: 'conv-old',
      expiresAtMs: Date.now() + 60_000,
    });

    const res = await confirmInboundVerificationChallenge(
      cacheMock,
      '967771234567',
      `  verify-${target.shortToken.toLowerCase()}  `,
    );
    expect(res).toEqual({
      matched: true,
      ownerKey: 'guest:new',
      conversationId: 'conv-new',
      customerId: 'cust-new',
    });

    const sessionChallenge = cacheMap.get('storefront:inbound-verify:session:guest:new:conv-new') as {
      status: string;
      verified: boolean;
      verifiedAt: string;
    };
    expect(sessionChallenge.status).toBe('VERIFIED');
    expect(sessionChallenge.verified).toBe(true);
    expect(typeof sessionChallenge.verifiedAt).toBe('string');

    const storedConv = cacheMap.get('storefront:conv:guest:new:conv-new') as {
      onboarding: { phoneVerified: boolean; returningCandidatePhone: string };
    };
    expect(storedConv.onboarding.phoneVerified).toBe(true);
    expect(storedConv.onboarding.returningCandidatePhone).toBe('+967771234567');

    // Check-verification by phone fallback also succeeds within TTL
    const checked = await service.checkInboundVerificationStatus('guest:new', 'conv-new', '+967771234567');
    expect(checked).toEqual({
      ok: true,
      customerId: 'cust-new',
      normalizedPhone: '+967771234567',
    });
  });
});
