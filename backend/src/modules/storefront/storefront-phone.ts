const ARABIC_INDIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export const DEFAULT_COUNTRY_CALLING_CODE = '967';
const E164_RE = /^\+[1-9]\d{7,14}$/;

export function toAsciiDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGITS[ch] ?? ch);
}

/**
 * Normalizes a customer phone number into E.164 international format.
 * Defaults local numbers to Yemen (+967) without duplicating +967.
 */
export function normalizeStorefrontPhone(
  rawPhone: string,
  defaultCallingCode: string = DEFAULT_COUNTRY_CALLING_CODE,
): string | null {
  if (!rawPhone || typeof rawPhone !== 'string') return null;

  const cleaned = toAsciiDigits(rawPhone)
    .trim()
    .replace(/[\s\-().]/g, '');

  if (!cleaned) return null;

  const cc = toAsciiDigits(defaultCallingCode).replace(/\D/g, '') || DEFAULT_COUNTRY_CALLING_CODE;

  let candidate: string;
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1).replace(/\D/g, '');
    // Strip trunk 0 if entered after +967 (e.g. +9670771234567 -> +967771234567)
    if (digits.startsWith(`${cc}0`)) {
      candidate = `+${cc}${digits.slice(cc.length + 1)}`;
    } else if (digits.startsWith(`${cc}${cc}`)) {
      candidate = `+${digits.slice(cc.length)}`;
    } else {
      candidate = `+${digits}`;
    }
  } else if (cleaned.startsWith('00')) {
    const digits = cleaned.slice(2).replace(/\D/g, '');
    if (digits.startsWith(`${cc}0`)) {
      candidate = `+${cc}${digits.slice(cc.length + 1)}`;
    } else {
      candidate = `+${digits}`;
    }
  } else {
    const digits = cleaned.replace(/\D/g, '');
    if (!digits) return null;
    if (digits.startsWith(`${cc}0`)) {
      candidate = `+${cc}${digits.slice(cc.length + 1)}`;
    } else if (digits.startsWith(cc) && digits.length >= cc.length + 8) {
      candidate = `+${digits}`;
    } else if (digits.startsWith('0')) {
      candidate = `+${cc}${digits.replace(/^0+/, '')}`;
    } else {
      candidate = `+${cc}${digits}`;
    }
  }

  return E164_RE.test(candidate) ? candidate : null;
}

export function looksLikePhoneInput(raw: string): boolean {
  const digits = toAsciiDigits(raw).replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 && /^[\s+\-().\d٠-٩۰-۹]+$/.test(raw.trim());
}
