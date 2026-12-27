import { Currency, Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateProductDto } from '../products/dto/product.dto';
import { PUBLIC_CARD_SELECT } from '../products/products-public.service';
import { UnpricedProductError, discountPercent, listPrice, originalUnitPrice, unitPrice } from '../products/pricing';
import { MissingExchangeRateError, formatRate, parseRate, productYerPrices, toYer } from './currency';
import { SetExchangeRateDto } from './currency.dto';

const D = (v: string) => new Prisma.Decimal(v);
const RATE = D('140');

describe('currency conversion (toYer)', () => {
  it('keeps YER amounts unchanged — never applies the rate to a YER value', () => {
    expect(toYer('10000', Currency.YER, RATE).toFixed(2)).toBe('10000.00');
    expect(toYer('10000', Currency.YER, null).toFixed(2)).toBe('10000.00'); // no rate needed for YER
  });

  it('converts SAR to YER with the given rate', () => {
    expect(toYer('20', Currency.SAR, RATE).toFixed(2)).toBe('2800.00');
    expect(toYer('89.00', Currency.SAR, RATE).toFixed(2)).toBe('12460.00');
  });

  it('rounds half-up to 2 dp with exact decimal arithmetic (where floating point is off by one fils)', () => {
    // 29.90 × 150.15 = 4489.485 exactly → 4489.49. Floating point gives 4489.484999… → 4489.48.
    expect((Math.round(29.9 * 150.15 * 100) / 100).toFixed(2)).toBe('4489.48');
    expect(toYer('29.90', Currency.SAR, D('150.15')).toFixed(2)).toBe('4489.49');
    expect(toYer('0.29', Currency.SAR, D('140.5')).toFixed(2)).toBe('40.75'); // 40.745
    expect(toYer('11.00', Currency.SAR, D('140.0050')).toFixed(2)).toBe('1540.06'); // 1540.055
    expect(toYer('0.01', Currency.SAR, D('0.0001')).toFixed(2)).toBe('0.00');
  });

  it('refuses to convert SAR without an exchange rate', () => {
    expect(() => toYer('10', Currency.SAR, null)).toThrow(MissingExchangeRateError);
  });

  it('converts every product price field, keeping a null discount null', () => {
    expect(productYerPrices({ purchasePrice: '45.00', sellingPrice: '89.00', discountPrice: null }, Currency.SAR, RATE)).toEqual({
      purchasePriceYER: D('6300'),
      sellingPriceYER: D('12460'),
      discountPriceYER: null,
    });
    const yer = productYerPrices({ purchasePrice: '5000', sellingPrice: '10000', discountPrice: '9000' }, Currency.YER, null);
    expect([yer.purchasePriceYER, yer.sellingPriceYER, yer.discountPriceYER].map((d) => d?.toFixed(2))).toEqual(['5000.00', '10000.00', '9000.00']);
  });
});

describe('exchange rate validation', () => {
  it.each(['140', '140.25', '0.0001', '1000000', ' 140.5 '])('accepts %p', (r) => {
    expect(parseRate(r).greaterThan(0)).toBe(true);
  });

  it.each(['0', '0.0000', '-1', '-140', 'abc', '', '1.12345', '1e3', '1000000.0001', 'NaN', 'Infinity'])('rejects %p', (r) => {
    expect(() => parseRate(r)).toThrow();
  });

  it.each([null, undefined, {}, [], true])('rejects non-numeric %p', (r) => {
    expect(() => parseRate(r)).toThrow();
  });

  it('serialises rates with their real precision (not as 2-dp money)', () => {
    expect(formatRate(D('140.0000'))).toBe('140');
    expect(formatRate(D('140.1234'))).toBe('140.1234');
    expect(formatRate(D('0.0001'))).toBe('0.0001');
    expect(formatRate(null)).toBeNull();
  });

  it('SetExchangeRateDto rejects invalid rates and unsupported currencies', async () => {
    const errors = async (body: object) => (await validate(plainToInstance(SetExchangeRateDto, body))).map((e) => e.property);
    expect(await errors({ rate: '140' })).toEqual([]);
    expect(await errors({ rate: 140.5, currency: 'SAR' })).toEqual([]);
    expect(await errors({ rate: '-3' })).toEqual(['rate']);
    expect(await errors({ rate: 'abc' })).toEqual(['rate']);
    expect(await errors({})).toEqual(['rate']);
    expect(await errors({ rate: '140', currency: 'YER' })).toEqual(['currency']); // base currency has no rate
    expect(await errors({ rate: '140', currency: 'USD' })).toEqual(['currency']);
  });
});

describe('product DTO currency', () => {
  const base = { sku: 'SHL-T-1', nameEn: 'Test', nameAr: 'اختبار', categoryId: '11111111-1111-4111-8111-111111111111', purchasePrice: '1', sellingPrice: '2' };
  const errors = async (body: object) => (await validate(plainToInstance(CreateProductDto, body))).map((e) => e.property);

  it('accepts YER, SAR and no currency (defaults to YER in the service)', async () => {
    expect(await errors(base)).toEqual([]);
    expect(await errors({ ...base, currency: 'YER' })).toEqual([]);
    expect(await errors({ ...base, currency: 'SAR' })).toEqual([]);
  });

  it('rejects unsupported currencies and negative prices', async () => {
    expect(await errors({ ...base, currency: 'USD' })).toEqual(['currency']);
    expect(await errors({ ...base, currency: 'sar' })).toEqual(['currency']);
    expect(await errors({ ...base, sellingPrice: '-5' })).toEqual(['sellingPrice']);
  });
});

describe('customer pricing reads only YER columns', () => {
  const sarProduct = {
    // As stored for "89.00 SAR, 79.00 SAR on sale" at 1 SAR = 140 YER.
    sellingPrice: D('89.00'),
    discountPrice: D('79.00'),
    sellingPriceYER: D('12460.00'),
    discountPriceYER: D('11060.00'),
  };

  it('uses the stored YER values as-is (no second conversion)', () => {
    expect(unitPrice(sarProduct).toFixed(2)).toBe('11060.00');
    expect(listPrice(sarProduct).toFixed(2)).toBe('12460.00');
    expect(unitPrice(sarProduct, { additionalPriceYER: D('1400.00') }).toFixed(2)).toBe('12460.00');
    expect(discountPercent(sarProduct)).toBe(11);
  });

  it('keeps the original price for admin/audit use', () => {
    expect(originalUnitPrice(sarProduct, { additionalPrice: D('10.00') }).toFixed(2)).toBe('89.00');
  });

  it('refuses to price a product or variant without a YER value instead of guessing', () => {
    expect(() => unitPrice({ sellingPriceYER: null, discountPriceYER: null })).toThrow(UnpricedProductError);
    expect(() => unitPrice(sarProduct, { additionalPriceYER: null })).toThrow(UnpricedProductError);
  });

  it('never selects original (possibly SAR) prices or costs for customer cards', () => {
    const fields = Object.keys(PUBLIC_CARD_SELECT);
    for (const f of ['sellingPrice', 'discountPrice', 'purchasePrice', 'purchasePriceYER', 'currency']) expect(fields).not.toContain(f);
    expect(fields).toEqual(expect.arrayContaining(['sellingPriceYER', 'discountPriceYER']));
    const variantFields = Object.keys(PUBLIC_CARD_SELECT.variants.select);
    expect(variantFields).toContain('additionalPriceYER');
    expect(variantFields).not.toContain('additionalPrice');
  });
});
