import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';

export type Lang = 'ar' | 'en';

/** Resolves the client language from `Accept-Language` (default Arabic). */
export const ReqLang = createParamDecorator((_: unknown, ctx: ExecutionContext): Lang => {
  const header = String(ctx.switchToHttp().getRequest().headers['accept-language'] ?? '').toLowerCase();
  return header.startsWith('en') ? 'en' : 'ar';
});

export const ApiLang = () => ApiHeader({ name: 'Accept-Language', required: false, description: 'ar (default) or en' });

export const pick = (lang: Lang, en: string | null | undefined, ar: string | null | undefined): string | null =>
  (lang === 'en' ? en || ar : ar || en) ?? null;
