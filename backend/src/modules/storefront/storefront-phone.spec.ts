import { looksLikePhoneInput, normalizeStorefrontPhone, toAsciiDigits } from './storefront-phone';

describe('storefront-phone', () => {
  it('converts Arabic-Indic and Eastern Arabic digits to ASCII', () => {
    expect(toAsciiDigits('٠٧٧١٢٣٤٥٦٧')).toBe('0771234567');
    expect(toAsciiDigits('۰۹۶۷۷۷۱۲۳۴۵۶۷')).toBe('0967771234567');
  });

  it('normalizes Yemeni local and international numbers to E.164 with +967 default without duplicating +967', () => {
    expect(normalizeStorefrontPhone('771234567')).toBe('+967771234567');
    expect(normalizeStorefrontPhone('0771234567')).toBe('+967771234567');
    expect(normalizeStorefrontPhone('+967771234567')).toBe('+967771234567');
    expect(normalizeStorefrontPhone('+9670771234567')).toBe('+967771234567');
    expect(normalizeStorefrontPhone('00967771234567')).toBe('+967771234567');
    expect(normalizeStorefrontPhone('00967771873938')).toBe('+967771873938');
    expect(normalizeStorefrontPhone('9670771873938')).toBe('+967771873938');
    expect(normalizeStorefrontPhone('967771234567')).toBe('+967771234567');
    expect(normalizeStorefrontPhone('٧٧١٢٣٤٥٦٧')).toBe('+967771234567');
    expect(normalizeStorefrontPhone('0771 234 567')).toBe('+967771234567');
  });

  it('preserves explicit foreign country codes', () => {
    expect(normalizeStorefrontPhone('+966551234567')).toBe('+966551234567');
    expect(normalizeStorefrontPhone('00966551234567')).toBe('+966551234567');
  });

  it('returns null for invalid or too-short phone inputs', () => {
    expect(normalizeStorefrontPhone('')).toBeNull();
    expect(normalizeStorefrontPhone('123')).toBeNull();
    expect(normalizeStorefrontPhone('not-a-phone')).toBeNull();
    expect(normalizeStorefrontPhone('+0012345678')).toBeNull();
  });

  it('detects phone-like input safely', () => {
    expect(looksLikePhoneInput('771234567')).toBe(true);
    expect(looksLikePhoneInput('00967771873938')).toBe(true);
    expect(looksLikePhoneInput('+967 771 234 567')).toBe(true);
    expect(looksLikePhoneInput('أحمد علي')).toBe(false);
  });
});
