import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'crypto';
import { CacheService } from '../../common/cache/cache.service';
import type { AppConfig, WhatsAppConfig } from '../../config/configuration';
import { WhatsAppClient } from '../whatsapp/whatsapp.client';
import { normalizeStorefrontPhone } from './storefront-phone';

export interface StoredOtpChallenge {
  challengeId: string;
  customerId: string;
  normalizedPhone: string;
  ownerKey: string;
  conversationId: string;
  saltHex: string;
  codeHashHex: string;
  attempts: number;
  maxAttempts: number;
  expiresAtMs: number;
  used: boolean;
  createdAtMs: number;
}

export interface IssueOtpResult {
  issued: boolean;
  sent: boolean;
  reason?:
    | 'WHATSAPP_OTP_NOT_CONFIGURED'
    | 'COOLDOWN_ACTIVE'
    | 'RATE_LIMITED'
    | 'INVALID_PHONE'
    | 'DELIVERY_FAILED';
  retryAfterSeconds?: number;
}

export interface VerifyOtpResult {
  ok: boolean;
  customerId?: string;
  normalizedPhone?: string;
  reason?: 'INVALID_OR_EXPIRED' | 'MAX_ATTEMPTS';
}

const DEFAULT_OTP_TTL_SECONDS = 300; // 5 minutes
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;
const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const MAX_ISSUES_PER_WINDOW = 5;

const otpSessionKey = (ownerKey: string, conversationId: string) =>
  `storefront:otp:session:${ownerKey}:${conversationId}`;
const otpCooldownKey = (ownerKey: string, normalizedPhone: string) =>
  `storefront:otp:cooldown:${ownerKey}:${normalizedPhone}`;
const otpRateKey = (ownerKey: string) => `storefront:otp:rate:${ownerKey}`;

@Injectable()
export class WhatsAppOtpService {
  private readonly logger = new Logger(WhatsAppOtpService.name);

  constructor(
    private readonly cache: CacheService,
    private readonly config: ConfigService,
    @Optional() private readonly whatsAppClient?: WhatsAppClient,
  ) {}

  private get settings(): Partial<WhatsAppConfig> {
    return this.config?.get<AppConfig['whatsapp']>('whatsapp') ?? {};
  }

  get ttlSeconds(): number {
    const val = this.settings.otpTtlSeconds;
    return typeof val === 'number' && val >= 60 && val <= 900 ? val : DEFAULT_OTP_TTL_SECONDS;
  }

  get maxAttempts(): number {
    const val = this.settings.otpMaxAttempts;
    return typeof val === 'number' && val >= 1 && val <= 10 ? val : DEFAULT_MAX_ATTEMPTS;
  }

  get resendCooldownSeconds(): number {
    const val = this.settings.otpResendCooldownSeconds;
    return typeof val === 'number' && val >= 15 && val <= 300 ? val : DEFAULT_RESEND_COOLDOWN_SECONDS;
  }

  get templateName(): string {
    return (this.settings.otpTemplateName ?? '').trim();
  }

  get templateLanguage(): string {
    return (this.settings.otpTemplateLanguage ?? 'ar').trim() || 'ar';
  }

  canDeliverTemplateOtp(): boolean {
    return Boolean(this.whatsAppClient?.canSend && this.templateName);
  }

  generateOtpCode(): string {
    return String(randomInt(100_000, 1_000_000));
  }

  hashOtp(otpCode: string, saltHex: string, binding: {
    customerId: string;
    normalizedPhone: string;
    ownerKey: string;
    conversationId: string;
  }): string {
    const salt = `${saltHex}:${binding.customerId}:${binding.normalizedPhone}:${binding.ownerKey}:${binding.conversationId}`;
    return scryptSync(otpCode, salt, 32).toString('hex');
  }

  async issueAndSendOtp(params: {
    ownerKey: string;
    conversationId: string;
    customerId: string;
    phone: string;
  }): Promise<IssueOtpResult> {
    const normalizedPhone = normalizeStorefrontPhone(params.phone);
    if (!normalizedPhone) {
      return { issued: false, sent: false, reason: 'INVALID_PHONE' };
    }

    const rateKey = otpRateKey(params.ownerKey);
    const existingRate = (await this.cache.get<number>(rateKey)) ?? 0;
    if (existingRate >= MAX_ISSUES_PER_WINDOW) {
      return { issued: false, sent: false, reason: 'RATE_LIMITED' };
    }

    const cooldownKey = otpCooldownKey(params.ownerKey, normalizedPhone);
    const cooldownUntil = await this.cache.get<number>(cooldownKey);
    if (cooldownUntil && Date.now() < cooldownUntil) {
      return {
        issued: false,
        sent: false,
        reason: 'COOLDOWN_ACTIVE',
        retryAfterSeconds: Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1000)),
      };
    }

    if (!this.canDeliverTemplateOtp()) {
      return { issued: false, sent: false, reason: 'WHATSAPP_OTP_NOT_CONFIGURED' };
    }

    const rateCount =
      typeof this.cache.increment === 'function'
        ? await this.cache.increment(rateKey, RATE_LIMIT_WINDOW_SECONDS)
        : existingRate + 1;
    if (rateCount > MAX_ISSUES_PER_WINDOW) {
      return { issued: false, sent: false, reason: 'RATE_LIMITED' };
    }
    if (typeof this.cache.increment !== 'function') {
      await this.cache.set(rateKey, rateCount, RATE_LIMIT_WINDOW_SECONDS);
    }

    const otpCode = this.generateOtpCode();
    const saltHex = randomBytes(16).toString('hex');
    const now = Date.now();
    const ttl = this.ttlSeconds;

    const challenge: StoredOtpChallenge = {
      challengeId: randomUUID(),
      customerId: params.customerId,
      normalizedPhone,
      ownerKey: params.ownerKey,
      conversationId: params.conversationId,
      saltHex,
      codeHashHex: this.hashOtp(otpCode, saltHex, {
        customerId: params.customerId,
        normalizedPhone,
        ownerKey: params.ownerKey,
        conversationId: params.conversationId,
      }),
      attempts: 0,
      maxAttempts: this.maxAttempts,
      expiresAtMs: now + ttl * 1000,
      used: false,
      createdAtMs: now,
    };

    // Overwrite any previous OTP challenge for this verification session (invalidates prior codes).
    await this.cache.set(otpSessionKey(params.ownerKey, params.conversationId), challenge, ttl);

    const sendRes = await this.whatsAppClient!.sendTemplate(
      normalizedPhone,
      this.templateName,
      this.templateLanguage,
      [
        {
          type: 'body',
          parameters: [{ type: 'text', text: otpCode }],
        },
        {
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: otpCode }],
        },
      ],
    );

    if (sendRes.status !== 'SENT') {
      await this.cache.del(otpSessionKey(params.ownerKey, params.conversationId));
      this.logger.warn(`WhatsApp OTP template delivery failed: code=${sendRes.errorCode ?? 'UNKNOWN'}`);
      return { issued: false, sent: false, reason: 'DELIVERY_FAILED' };
    }

    await this.cache.set(cooldownKey, now + this.resendCooldownSeconds * 1000, this.resendCooldownSeconds);

    return { issued: true, sent: true };
  }

  async verifyOtp(params: {
    ownerKey: string;
    conversationId: string;
    normalizedPhone: string;
    otpCode: string;
  }): Promise<VerifyOtpResult> {
    const cleanCode = params.otpCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return { ok: false, reason: 'INVALID_OR_EXPIRED' };
    }

    const sessionKey = otpSessionKey(params.ownerKey, params.conversationId);
    const challenge = await this.cache.get<StoredOtpChallenge>(sessionKey);
    if (!challenge || challenge.used) {
      return { ok: false, reason: 'INVALID_OR_EXPIRED' };
    }

    if (
      challenge.ownerKey !== params.ownerKey ||
      challenge.conversationId !== params.conversationId ||
      challenge.normalizedPhone !== params.normalizedPhone
    ) {
      return { ok: false, reason: 'INVALID_OR_EXPIRED' };
    }

    if (Date.now() > challenge.expiresAtMs) {
      await this.cache.del(sessionKey);
      return { ok: false, reason: 'INVALID_OR_EXPIRED' };
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      await this.cache.del(sessionKey);
      return { ok: false, reason: 'MAX_ATTEMPTS' };
    }

    const expectedBuf = Buffer.from(challenge.codeHashHex, 'hex');
    const actualHex = this.hashOtp(cleanCode, challenge.saltHex, {
      customerId: challenge.customerId,
      normalizedPhone: challenge.normalizedPhone,
      ownerKey: challenge.ownerKey,
      conversationId: challenge.conversationId,
    });
    const actualBuf = Buffer.from(actualHex, 'hex');

    const matches = expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
    if (!matches) {
      const remainingSeconds = Math.max(1, Math.ceil((challenge.expiresAtMs - Date.now()) / 1000));
      let nextAttempts = challenge.attempts + 1;

      if (typeof this.cache.atomicUpdate === 'function') {
        const updated = await this.cache.atomicUpdate<StoredOtpChallenge>(sessionKey, remainingSeconds, (cur) => {
          if (!cur || cur.used) return { next: null };
          const bumped = cur.attempts + 1;
          nextAttempts = bumped;
          if (bumped >= cur.maxAttempts) {
            return { next: null };
          }
          const rem = Math.max(1, Math.ceil((cur.expiresAtMs - Date.now()) / 1000));
          return { next: { ...cur, attempts: bumped }, ttlSeconds: rem };
        });
        if (!updated || nextAttempts >= challenge.maxAttempts) {
          return { ok: false, reason: 'MAX_ATTEMPTS' };
        }
        return { ok: false, reason: 'INVALID_OR_EXPIRED' };
      }

      if (nextAttempts >= challenge.maxAttempts) {
        await this.cache.del(sessionKey);
        return { ok: false, reason: 'MAX_ATTEMPTS' };
      }
      await this.cache.set(sessionKey, { ...challenge, attempts: nextAttempts }, remainingSeconds);
      return { ok: false, reason: 'INVALID_OR_EXPIRED' };
    }

    // Invalidate immediately after successful use to prevent replay.
    await this.cache.del(sessionKey);
    return {
      ok: true,
      customerId: challenge.customerId,
      normalizedPhone: challenge.normalizedPhone,
    };
  }
}
