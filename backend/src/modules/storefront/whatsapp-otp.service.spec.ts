import { ConfigService } from '@nestjs/config';
import type { CacheService } from '../../common/cache/cache.service';
import type { WhatsAppClient } from '../whatsapp/whatsapp.client';
import { WhatsAppOtpService, type StoredOtpChallenge } from './whatsapp-otp.service';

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
});
