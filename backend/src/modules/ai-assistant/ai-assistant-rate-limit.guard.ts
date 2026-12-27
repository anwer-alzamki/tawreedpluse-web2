import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { CacheService } from '../../common/cache/cache.service';
import type { Principal } from '../../common/types/principal';
import type { AiConfig } from '../../config/configuration';
import { aiError, secondsUntilUtcMidnight } from './ai-assistant.errors';
import type { AiLang } from './ai-assistant.types';

/**
 * Per-customer limits for the assistant (fixed windows: per minute and per UTC day), on top of
 * the global per-IP throttler. Runs after the global AuthGuard, so `req.user` is the customer.
 * Counters live in Redis when configured (shared across instances), otherwise in memory.
 */
@Injectable()
export class AiAssistantRateLimitGuard implements CanActivate {
  constructor(
    private readonly cache: CacheService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: Principal }>();
    const customerId = req.user?.id;
    if (!customerId) return true; // unauthenticated requests never get here (AuthGuard)
    const { rateLimitPerMinute, rateLimitPerDay } = this.config.get<AiConfig>('ai')!;
    const lang = requestLang(req);
    const now = new Date();

    const minute = Math.floor(now.getTime() / 60_000);
    if ((await this.cache.increment(`ai:rl:m:${customerId}:${minute}`, 60)) > rateLimitPerMinute) {
      throw this.reject(http.getResponse<Response>(), lang, 60 - now.getUTCSeconds());
    }
    const day = now.toISOString().slice(0, 10);
    if ((await this.cache.increment(`ai:rl:d:${customerId}:${day}`, 86_400)) > rateLimitPerDay) {
      throw this.reject(http.getResponse<Response>(), lang, secondsUntilUtcMidnight(now));
    }
    return true;
  }

  private reject(res: Response, lang: AiLang, retryAfterSeconds: number) {
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return aiError('AI_RATE_LIMITED', lang, { retryAfterSeconds });
  }
}

function requestLang(req: Request): AiLang {
  const body = req.body as { language?: unknown } | undefined;
  if (body?.language === 'en' || body?.language === 'ar') return body.language;
  return String(req.headers['accept-language'] ?? '').toLowerCase().startsWith('en') ? 'en' : 'ar';
}
