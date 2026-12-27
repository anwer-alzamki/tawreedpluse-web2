import { HttpException, HttpStatus } from '@nestjs/common';
import type { AiErrorCode, AiLang } from './ai-assistant.types';

const MESSAGES: Record<AiErrorCode, Record<AiLang, string>> = {
  AI_DISABLED: {
    en: 'The SHELY beauty assistant is not available right now. You can still browse and shop the full SHELY catalog.',
    ar: 'مساعدة التجميل من SHELY غير متاحة حالياً. يمكنكِ تصفّح كتالوج SHELY والتسوّق كالمعتاد.',
  },
  AI_QUOTA_EXHAUSTED: {
    en: 'The SHELY beauty assistant has reached its limit for today. Please try again later; meanwhile you can browse the full SHELY catalog.',
    ar: 'وصلت مساعدة التجميل من SHELY إلى حدّها اليومي. يُرجى المحاولة لاحقاً، ويمكنكِ في الأثناء تصفّح كتالوج SHELY.',
  },
  AI_UNAVAILABLE: {
    en: "The SHELY beauty assistant couldn't answer right now. Please try again in a moment, or browse the SHELY catalog.",
    ar: 'تعذّر على مساعدة التجميل الرد الآن. يُرجى المحاولة بعد قليل، أو تصفّح كتالوج SHELY.',
  },
  AI_TIMEOUT: {
    en: 'The SHELY beauty assistant is taking too long to answer. Please try again in a moment, or browse the SHELY catalog.',
    ar: 'استغرقت مساعدة التجميل وقتاً أطول من المعتاد. يُرجى المحاولة بعد قليل، أو تصفّح كتالوج SHELY.',
  },
  AI_INVALID_RESPONSE: {
    en: "The SHELY beauty assistant couldn't prepare a reliable answer. Please rephrase your question or try again.",
    ar: 'لم تتمكن مساعدة التجميل من إعداد إجابة موثوقة. يُرجى إعادة صياغة السؤال أو المحاولة مرة أخرى.',
  },
  AI_RATE_LIMITED: {
    en: "You're sending messages a little too quickly. Please wait a moment and try again.",
    ar: 'أرسلتِ رسائل كثيرة خلال وقت قصير. يُرجى الانتظار قليلاً ثم المحاولة مجدداً.',
  },
};

const STATUS: Record<AiErrorCode, HttpStatus> = {
  AI_DISABLED: HttpStatus.SERVICE_UNAVAILABLE,
  AI_QUOTA_EXHAUSTED: HttpStatus.SERVICE_UNAVAILABLE,
  AI_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  AI_TIMEOUT: HttpStatus.SERVICE_UNAVAILABLE,
  AI_INVALID_RESPONSE: HttpStatus.SERVICE_UNAVAILABLE,
  AI_RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
};

/**
 * Customer-facing assistant error in the standard error envelope:
 *   { success: false, statusCode, message, errors: { code, browseCatalog, retryAfterSeconds? } }
 * Never carries provider details.
 */
export function aiError(code: AiErrorCode, lang: AiLang, extra: { retryAfterSeconds?: number } = {}): HttpException {
  return new HttpException(
    { message: MESSAGES[code][lang], errors: { code, browseCatalog: code !== 'AI_RATE_LIMITED', ...extra } },
    STATUS[code],
  );
}

export function secondsUntilUtcMidnight(now = new Date()): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(60, Math.ceil((next - now.getTime()) / 1000));
}
