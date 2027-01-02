import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'crypto';
import { CacheService } from '../../common/cache/cache.service';
import type { AppConfig, WhatsAppConfig } from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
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

export type OtpFallbackMode = 'disabled' | 'session_reply' | 'dev_console';

export interface IssueOtpResult {
  issued: boolean;
  sent: boolean;
  reason?:
    | 'WHATSAPP_OTP_NOT_CONFIGURED'
    | 'COOLDOWN_ACTIVE'
    | 'RATE_LIMITED'
    | 'INVALID_PHONE'
    | 'DELIVERY_FAILED'
    | 'OTP_FALLBACK_PENDING';
  fallbackMode?: OtpFallbackMode;
  challengeRef?: string;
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
const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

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
    @Optional() private readonly prisma?: PrismaService,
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

  get fallbackMode(): OtpFallbackMode {
    const raw = (this.settings.otpFallbackMode ?? 'disabled').toLowerCase();
    const isProd = (process.env.NODE_ENV ?? '').toLowerCase() === 'production';
    if (raw === 'session_reply') return 'session_reply';
    if (raw === 'dev_console' && !isProd) return 'dev_console';
    return 'disabled';
  }

  canDeliverTemplateOtp(): boolean {
    return Boolean(this.whatsAppClient?.canSend && this.templateName);
  }

  private displayNameCircuitKey(): string {
    return `wa:circuit:131037:${this.settings.phoneNumberId || 'default'}`;
  }

  private async isDisplayNameBlocked(): Promise<boolean> {
    try {
      const hit = await this.cache.get<{ blocked?: boolean }>(this.displayNameCircuitKey());
      return Boolean(hit?.blocked);
    } catch {
      return false;
    }
  }

  private async tripDisplayNameCircuitBreaker(): Promise<void> {
    try {
      await this.cache.set(
        this.displayNameCircuitKey(),
        {
          blocked: true,
          errorCode: '131037',
          reason: 'meta_131037_display_name_unapproved',
          phoneNumberId: this.settings.phoneNumberId || null,
          trippedAt: new Date().toISOString(),
        },
        900,
      );
    } catch {
      /* non-fatal */
    }
  }

  private isFallbackEligibleMetaError(errorCode?: string, errorMessage?: string): boolean {
    const code = (errorCode ?? '').trim();
    const msg = (errorMessage ?? '').toLowerCase();
    return (
      code === '131037' ||
      code === '10' ||
      code === '2388185' ||
      code === '132001' ||
      msg.includes('131037') ||
      msg.includes('2388185') ||
      msg.includes('template name does not exist')
    );
  }

  private async hasActive24hWindow(normalizedPhone: string): Promise<boolean> {
    const waDigits = normalizedPhone.replace(/^\+/, '');
    if (!waDigits || typeof this.prisma?.whatsAppMessage?.findFirst !== 'function') {
      return false;
    }
    const cutoff = new Date(Date.now() - CUSTOMER_SERVICE_WINDOW_MS);
    try {
      const recent = await this.prisma.whatsAppMessage.findFirst({
        where: {
          direction: 'INBOUND',
          createdAt: { gte: cutoff },
          conversation: {
            waCustomer: {
              waId: { in: [waDigits, `+${waDigits}`] },
            },
          },
        },
        select: { id: true },
        orderBy: { createdAt: 'desc' },
      });
      return Boolean(recent);
    } catch {
      return false;
    }
  }

  private async recordFallbackPendingAudit(params: {
    challengeId: string;
    reason: string;
    fallbackMode: OtpFallbackMode;
    conversationId: string;
  }): Promise<void> {
    const details = {
      event: 'OTP_FALLBACK_PENDING',
      reason: params.reason,
      fallbackMode: params.fallbackMode,
      phoneNumberId: this.settings.phoneNumberId || null,
      conversationId: params.conversationId,
    };
    this.logger.warn(JSON.stringify(details));
    try {
      if (typeof this.prisma?.auditLog?.create === 'function') {
        await this.prisma.auditLog.create({
          data: {
            action: 'CREATE',
            entityType: 'WhatsAppOtpFallback',
            entityId: params.challengeId,
            newValues: details as Prisma.InputJsonValue,
          },
        });
      }
    } catch {
      /* non-fatal audit write */
    }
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

    const fallbackMode = this.fallbackMode;
    const canTemplate = this.canDeliverTemplateOtp();
    if (!canTemplate && fallbackMode === 'disabled') {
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

    const sessionKey = otpSessionKey(params.ownerKey, params.conversationId);
    // Overwrite any previous OTP challenge for this verification session (invalidates prior codes).
    await this.cache.set(sessionKey, challenge, ttl);

    let templateBlockedOrFailed = !canTemplate;
    let lastErrorCode: string | undefined;
    let lastErrorMessage: string | undefined;

    if (canTemplate) {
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

      if (sendRes.status === 'SENT') {
        await this.cache.set(cooldownKey, now + this.resendCooldownSeconds * 1000, this.resendCooldownSeconds);
        return { issued: true, sent: true };
      }

      lastErrorCode = sendRes.errorCode;
      lastErrorMessage = sendRes.errorMessage;
      if (sendRes.errorCode === '131037') {
        await this.tripDisplayNameCircuitBreaker();
      }

      if (fallbackMode === 'disabled' || !this.isFallbackEligibleMetaError(lastErrorCode, lastErrorMessage)) {
        await this.cache.del(sessionKey);
        this.logger.warn(`WhatsApp OTP template delivery failed: code=${lastErrorCode ?? 'UNKNOWN'}`);
        return { issued: false, sent: false, reason: 'DELIVERY_FAILED' };
      }
      templateBlockedOrFailed = true;
    }

    if (templateBlockedOrFailed && fallbackMode === 'session_reply') {
      const circuitOpen = await this.isDisplayNameBlocked();
      const windowActive = !circuitOpen && (await this.hasActive24hWindow(normalizedPhone));

      if (!circuitOpen && windowActive && this.whatsAppClient?.canSend) {
        const textMsg =
          this.templateLanguage.startsWith('en')
            ? `Your Tawreed Plus verification code is: ${otpCode}\nValid for ${Math.round(ttl / 60)} minutes.`
            : `رمز التحقق الخاص بك في توريد بلس هو: ${otpCode}\nصالح لمدة ${Math.round(ttl / 60)} دقائق.`;
        const textRes = await this.whatsAppClient.sendText(normalizedPhone, textMsg);
        if (textRes.status === 'SENT') {
          await this.cache.set(cooldownKey, now + this.resendCooldownSeconds * 1000, this.resendCooldownSeconds);
          return { issued: true, sent: true, fallbackMode: 'session_reply' };
        }
        if (textRes.errorCode === '131037') {
          await this.tripDisplayNameCircuitBreaker();
        }
        lastErrorCode = textRes.errorCode ?? lastErrorCode;
      }

      await this.cache.del(sessionKey);
      await this.recordFallbackPendingAudit({
        challengeId: challenge.challengeId,
        reason: circuitOpen
          ? 'circuit_131037_open'
          : !windowActive
            ? 'no_active_24h_window'
            : `session_reply_failed_${lastErrorCode ?? 'unknown'}`,
        fallbackMode: 'session_reply',
        conversationId: params.conversationId,
      });
      return { issued: false, sent: false, reason: 'OTP_FALLBACK_PENDING', fallbackMode: 'session_reply' };
    }

    if (templateBlockedOrFailed && fallbackMode === 'dev_console') {
      const challengeRef = challenge.challengeId.slice(0, 8);
      this.logger.log(
        JSON.stringify({
          event: 'whatsapp.otp.dev_console_issued',
          challengeRef,
          conversationId: params.conversationId,
          ttlSeconds: ttl,
        }),
      );
      await this.cache.set(cooldownKey, now + this.resendCooldownSeconds * 1000, this.resendCooldownSeconds);
      return { issued: true, sent: false, fallbackMode: 'dev_console', challengeRef };
    }

    await this.cache.del(sessionKey);
    return { issued: false, sent: false, reason: 'DELIVERY_FAILED' };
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

  async issueInboundVerificationChallenge(input: {
    ownerKey: string;
    conversationId: string;
    customerId?: string | null;
    normalizedPhone?: string | null;
  }): Promise<{
    shortToken: string;
    waMeUrl: string;
    displayPhone: string;
    expiresInSeconds: number;
  }> {
    const shortToken = randomBytes(4).toString('hex').toUpperCase();
    const waMeUrl = `https://wa.me/15559838579?text=${encodeURIComponent(`VERIFY-${shortToken}`)}`;
    const displayPhone = '+1 (555) 983-8579';
    const ttl = this.ttlSeconds;

    const normalizedPhone = input.normalizedPhone ? normalizeStorefrontPhone(input.normalizedPhone) : null;
    const expiresAtMs = Date.now() + ttl * 1000;
    const challengeId = randomUUID();
    const sessionKey = `storefront:inbound-verify:session:${input.ownerKey}:${input.conversationId}`;

    if (input.customerId && normalizedPhone) {
      const saltHex = randomBytes(16).toString('hex');
      const tokenHashHex = this.hashOtp(shortToken, saltHex, {
        customerId: input.customerId,
        normalizedPhone,
        ownerKey: input.ownerKey,
        conversationId: input.conversationId,
      });
      const phoneKey = `storefront:inbound-verify:phone:${normalizedPhone}`;
      const tokenHash = createHash('sha256').update(shortToken).digest('hex');
      const tokenKey = `storefront:inbound-verify:token:${tokenHash}`;

      await this.cache.set(
        sessionKey,
        {
          challengeId,
          customerId: input.customerId,
          normalizedPhone,
          ownerKey: input.ownerKey,
          conversationId: input.conversationId,
          saltHex,
          tokenHashHex,
          tokenKey,
          waMeUrl,
          verified: false,
          used: false,
          expiresAtMs,
        },
        ttl,
      );
      await this.cache.set(
        phoneKey,
        {
          challengeId,
          ownerKey: input.ownerKey,
          conversationId: input.conversationId,
          expiresAtMs,
        },
        ttl,
      );
      await this.cache.set(
        tokenKey,
        {
          challengeId,
          ownerKey: input.ownerKey,
          conversationId: input.conversationId,
          expiresAtMs,
        },
        ttl,
      );
    } else {
      await this.cache.set(
        sessionKey,
        {
          challengeId,
          customerId: '',
          normalizedPhone: normalizedPhone ?? '',
          ownerKey: input.ownerKey,
          conversationId: input.conversationId,
          saltHex: '',
          tokenHashHex: '',
          waMeUrl,
          verified: false,
          used: false,
          expiresAtMs,
        },
        ttl,
      );
    }

    return {
      shortToken,
      waMeUrl,
      displayPhone,
      expiresInSeconds: ttl,
    };
  }

  async confirmInboundVerificationFromWebhook(
    senderPhone: string,
    textBody?: string,
  ): Promise<{
    matched: boolean;
    alreadyVerified?: boolean;
    ownerKey?: string;
    conversationId?: string;
    customerId?: string;
  }> {
    return confirmInboundVerificationChallenge(this.cache, senderPhone, textBody, this.logger);
  }

  async checkInboundVerificationStatus(
    ownerKey: string,
    conversationId: string,
    candidatePhone?: string,
  ): Promise<{
    ok: boolean;
    customerId?: string;
    normalizedPhone?: string;
    waMeUrl?: string;
  }> {
    const sessionKey = `storefront:inbound-verify:session:${ownerKey}:${conversationId}`;
    const challenge = await this.cache.get<{
      customerId: string;
      normalizedPhone: string;
      waMeUrl?: string;
      status?: string;
      verified: boolean;
      verifiedAt?: string;
      expiresAtMs: number;
    }>(sessionKey);

    if (challenge && Date.now() <= challenge.expiresAtMs && (challenge.verified || challenge.status === 'VERIFIED') && challenge.customerId) {
      await this.cache.del(sessionKey);
      if (challenge.normalizedPhone) {
        await this.cache.del(`storefront:inbound-verify:verified-phone:${challenge.normalizedPhone}`);
      }
      return {
        ok: true,
        customerId: challenge.customerId,
        normalizedPhone: challenge.normalizedPhone,
      };
    }

    const normalizedCandidate = candidatePhone ? normalizeStorefrontPhone(candidatePhone) : null;
    if (normalizedCandidate) {
      const verifiedPhoneKey = `storefront:inbound-verify:verified-phone:${normalizedCandidate}`;
      const byPhone = await this.cache.get<{
        customerId: string;
        normalizedPhone: string;
        status?: string;
        verified: boolean;
        expiresAtMs: number;
      }>(verifiedPhoneKey);
      if (byPhone && Date.now() <= byPhone.expiresAtMs && (byPhone.verified || byPhone.status === 'VERIFIED') && byPhone.customerId) {
        await this.cache.del(verifiedPhoneKey);
        await this.cache.del(sessionKey);
        return {
          ok: true,
          customerId: byPhone.customerId,
          normalizedPhone: byPhone.normalizedPhone,
        };
      }
    }

    if (!challenge || Date.now() > challenge.expiresAtMs) {
      return { ok: false };
    }
    return { ok: false, waMeUrl: challenge.waMeUrl };
  }
}

function buildWebhookPhoneCandidates(senderPhone: string): string[] {
  const candidates = new Set<string>();
  const normalized = normalizeStorefrontPhone(senderPhone);
  if (normalized) candidates.add(normalized);

  const rawDigits = String(senderPhone ?? '')
    .trim()
    .replace(/[\s\-().]/g, '')
    .replace(/^00/, '')
    .replace(/\D/g, '');
  if (rawDigits.length >= 8 && rawDigits.length <= 15 && !rawDigits.startsWith('0')) {
    candidates.add(`+${rawDigits}`);
  }
  return Array.from(candidates);
}

export async function confirmInboundVerificationChallenge(
  cache: CacheService,
  senderPhone: string,
  textBody?: string,
  logger?: Logger,
): Promise<{
  matched: boolean;
  alreadyVerified?: boolean;
  ownerKey?: string;
  conversationId?: string;
  customerId?: string;
}> {
  try {
    const phoneCandidates = buildWebhookPhoneCandidates(senderPhone);
    const tokenMatch = (textBody ?? '').trim().match(/VERIFY-([A-Z0-9]+)/i);
    const providedToken = tokenMatch?.[1]?.toUpperCase();

    if (phoneCandidates.length === 0 && !providedToken) {
      return { matched: false };
    }

    type InboundPointer = {
      challengeId: string;
      ownerKey: string;
      conversationId: string;
      expiresAtMs: number;
    };
    let pointer: InboundPointer | null = null;
    let matchedPhoneKey: string | null = null;

    // 1. Match pending verification challenge by token first.
    if (providedToken) {
      const tokenHash = createHash('sha256').update(providedToken).digest('hex');
      const tokenLookupKey = `storefront:inbound-verify:token:${tokenHash}`;
      const tokenHit = await cache.get<InboundPointer>(tokenLookupKey);
      if (tokenHit && Date.now() <= tokenHit.expiresAtMs) {
        pointer = tokenHit;
      }
    }

    // 2. Fall back to normalized E.164 phone if still open and within TTL.
    if (!pointer) {
      for (const candidate of phoneCandidates) {
        const candidateKey = `storefront:inbound-verify:phone:${candidate}`;
        const hit = await cache.get<InboundPointer>(candidateKey);
        if (hit && Date.now() <= hit.expiresAtMs) {
          pointer = hit;
          matchedPhoneKey = candidateKey;
          break;
        }
      }
    }

    if (!pointer || Date.now() > pointer.expiresAtMs) {
      if (providedToken) {
        logger?.warn(
          JSON.stringify({
            event: 'storefront.inbound_verification_miss',
            reason: 'challenge_not_found_or_expired',
            hasToken: true,
            phoneCandidateCount: phoneCandidates.length,
          }),
        );
      }
      return { matched: false };
    }

    const sessionKey = `storefront:inbound-verify:session:${pointer.ownerKey}:${pointer.conversationId}`;
    const challenge = await cache.get<{
      challengeId: string;
      customerId: string;
      normalizedPhone: string;
      ownerKey: string;
      conversationId: string;
      saltHex: string;
      tokenHashHex: string;
      tokenKey?: string;
      waMeUrl?: string;
      status?: string;
      verified: boolean;
      verifiedAt?: string;
      used: boolean;
      expiresAtMs: number;
    }>(sessionKey);

    if (
      !challenge ||
      !challenge.customerId ||
      challenge.challengeId !== pointer.challengeId ||
      Date.now() > challenge.expiresAtMs
    ) {
      return { matched: false };
    }
    if (challenge.used && (challenge.verified || challenge.status === 'VERIFIED')) {
      return {
        matched: true,
        alreadyVerified: true,
        ownerKey: challenge.ownerKey,
        conversationId: challenge.conversationId,
        customerId: challenge.customerId,
      };
    }
    if (challenge.used) {
      return { matched: false };
    }

    if (providedToken) {
      const expectedBuf = Buffer.from(challenge.tokenHashHex, 'hex');
      const actualHex = scryptSync(
        providedToken,
        `${challenge.saltHex}:${challenge.customerId}:${challenge.normalizedPhone}:${challenge.ownerKey}:${challenge.conversationId}`,
        32,
      ).toString('hex');
      const actualBuf = Buffer.from(actualHex, 'hex');
      if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
        return { matched: false };
      }
    } else if (!phoneCandidates.includes(challenge.normalizedPhone)) {
      return { matched: false };
    }

    const remainingSeconds = Math.max(1, Math.ceil((challenge.expiresAtMs - Date.now()) / 1000));
    const verifiedAt = new Date().toISOString();
    await cache.set(
      sessionKey,
      {
        ...challenge,
        status: 'VERIFIED',
        verified: true,
        verifiedAt,
        used: true,
      },
      remainingSeconds,
    );
    await cache.set(
      `storefront:inbound-verify:verified-phone:${challenge.normalizedPhone}`,
      {
        customerId: challenge.customerId,
        normalizedPhone: challenge.normalizedPhone,
        status: 'VERIFIED',
        verified: true,
        verifiedAt,
        expiresAtMs: challenge.expiresAtMs,
      },
      remainingSeconds,
    );

    // Bind phoneVerified = true on the linked storefront conversation session idempotently.
    const convKey = `storefront:conv:${challenge.ownerKey}:${challenge.conversationId}`;
    const storedConv = await cache.get<Record<string, unknown>>(convKey);
    if (storedConv && typeof storedConv === 'object') {
      const prevOnboarding =
        storedConv.onboarding && typeof storedConv.onboarding === 'object'
          ? (storedConv.onboarding as Record<string, unknown>)
          : {};
      await cache.set(
        convKey,
        {
          ...storedConv,
          onboarding: {
            ...prevOnboarding,
            phoneVerified: true,
            returningCandidatePhone: challenge.normalizedPhone,
          },
        },
        60 * 60 * 24,
      );
    }

    await cache.del(matchedPhoneKey ?? `storefront:inbound-verify:phone:${challenge.normalizedPhone}`);
    if (challenge.tokenKey) {
      await cache.del(challenge.tokenKey);
    }

    const maskedPhone =
      challenge.normalizedPhone.length >= 6
        ? `${challenge.normalizedPhone.slice(0, 4)}***${challenge.normalizedPhone.slice(-3)}`
        : '***';

    logger?.log(
      JSON.stringify({
        event: 'storefront.inbound_verification_confirmed',
        challengeId: challenge.challengeId,
        maskedPhone,
        previousStatus: challenge.status ?? 'PENDING',
        status: 'VERIFIED',
        conversationId: challenge.conversationId,
      }),
    );

    return {
      matched: true,
      ownerKey: challenge.ownerKey,
      conversationId: challenge.conversationId,
      customerId: challenge.customerId,
    };
  } catch (err) {
    logger?.warn(`storefront.inbound_verification_error: ${(err as Error).message}`);
    return { matched: false };
  }
}
