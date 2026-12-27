import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { PrismaService } from '../../database/prisma.service';
import { BASE_CURRENCY } from '../currency/currency';

export interface StoreSettings {
  storeNameEn: string;
  storeNameAr: string;
  /** Always the base currency (YER); not editable. Exchange rates live in the currency module. */
  currency: string;
  taxRatePercent: number;
  vatNumber: string | null;
  commercialRegistration: string | null;
  defaultShippingFee: string;
  freeShippingThreshold: string | null;
  maxQuantityPerItem: number;
  addressEn: string | null;
  addressAr: string | null;
  logoUrl: string | null;
  /**
   * false until an administrator confirms that defaultShippingFee, freeShippingThreshold and
   * taxRatePercent are correct YER / Yemen values. The defaults (25.00, 200.00, 15%) date from the
   * SAR store and are NOT assumed to be right; the dashboard flags them until confirmed.
   */
  yerAmountsConfirmed: boolean;
}

export const DEFAULT_STORE: StoreSettings = {
  storeNameEn: 'SHELY Beauty & Cosmetics',
  storeNameAr: 'شيلي للتجميل والعناية',
  currency: BASE_CURRENCY,
  taxRatePercent: 15,
  vatNumber: null,
  commercialRegistration: null,
  defaultShippingFee: '25.00',
  freeShippingThreshold: '200.00',
  maxQuantityPerItem: 20,
  addressEn: null,
  addressAr: null,
  logoUrl: null,
  yerAmountsConfirmed: false,
};

/** Known setting keys and whether they are exposed to the mobile app. */
export const SETTING_KEYS: Record<string, { isPublic: boolean; description: string }> = {
  STORE: { isPublic: true, description: 'Store identity, currency, VAT and shipping rules' },
  CONTACT_INFO: { isPublic: true, description: 'Phone, e-mail, WhatsApp, working hours' },
  SOCIAL_LINKS: { isPublic: true, description: 'Instagram, TikTok, Snapchat, X, ...' },
  TERMS: { isPublic: true, description: 'Terms & conditions (contentEn / contentAr)' },
  PRIVACY_POLICY: { isPublic: true, description: 'Privacy policy (contentEn / contentAr)' },
  APP_CONFIG: { isPublic: true, description: 'Mobile app flags: minimum version, maintenance mode' },
};

/**
 * Stored STORE values over the defaults, with `currency` pinned to the base currency. Rows saved before
 * dual currency may still say "SAR"; every store amount (shipping, thresholds, orders) is YER now.
 */
export function withBaseCurrency(stored: Partial<StoreSettings>): StoreSettings {
  return { ...DEFAULT_STORE, ...stored, currency: BASE_CURRENCY };
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async getStore(): Promise<StoreSettings> {
    return this.cache.wrap(`${CacheKeys.content}setting:STORE`, 300, async () => {
      const row = await this.prisma.appSetting.findUnique({ where: { key: 'STORE' } });
      return withBaseCurrency((row?.value as Partial<StoreSettings> | undefined) ?? {});
    });
  }

  async all() {
    const rows = await this.prisma.appSetting.findMany({ orderBy: { key: 'asc' } });
    const map = new Map(rows.map((r) => [r.key, r]));
    return Object.entries(SETTING_KEYS).map(([key, meta]) => ({
      key,
      ...meta,
      value: key === 'STORE' ? withBaseCurrency((map.get(key)?.value as Partial<StoreSettings>) ?? {}) : map.get(key)?.value ?? {},
      updatedAt: map.get(key)?.updatedAt ?? null,
    }));
  }

  async get(key: string) {
    if (!SETTING_KEYS[key]) throw new NotFoundException(`Unknown setting "${key}"`);
    const row = await this.prisma.appSetting.findUnique({ where: { key } });
    return { key, ...SETTING_KEYS[key], value: key === 'STORE' ? withBaseCurrency((row?.value as Partial<StoreSettings>) ?? {}) : row?.value ?? {} };
  }

  async set(key: string, value: Record<string, unknown>) {
    if (!SETTING_KEYS[key]) throw new NotFoundException(`Unknown setting "${key}"`);
    const merged = key === 'STORE' ? await this.storeToPersist(value) : value;
    const row = await this.prisma.appSetting.upsert({
      where: { key },
      create: { key, value: merged as Prisma.InputJsonValue, ...SETTING_KEYS[key] },
      update: { value: merged as Prisma.InputJsonValue },
    });
    await this.cache.delByPrefix(CacheKeys.content);
    return row;
  }

  /**
   * STORE as saved: defaults + submitted values, WITHOUT a `currency` key. The base currency is applied on
   * read, so a save can never record "YER" as if it were the pre-dual-currency store currency (the
   * dual-currency migration reads that key to classify legacy prices). A legacy value already stored is kept.
   */
  private async storeToPersist(value: Record<string, unknown>) {
    const existing = (await this.prisma.appSetting.findUnique({ where: { key: 'STORE' } }))?.value as Record<string, unknown> | undefined;
    const { currency: _ignored, ...defaults } = DEFAULT_STORE;
    const { currency: _submitted, ...submitted } = value;
    return { ...defaults, ...submitted, ...(typeof existing?.currency === 'string' ? { currency: existing.currency } : {}) };
  }

  async publicSettings(): Promise<Record<string, unknown>> {
    return this.cache.wrap(`${CacheKeys.content}settings:public`, 300, async () => {
      const rows = await this.prisma.appSetting.findMany({ where: { isPublic: true, key: { notIn: ['TERMS', 'PRIVACY_POLICY'] } } });
      const out: Record<string, unknown> = {};
      for (const r of rows) out[r.key] = r.value;
      const store = withBaseCurrency((out.STORE as Partial<StoreSettings>) ?? {});
      // Do not leak internal registration numbers that aren't needed client-side.
      out.STORE = {
        storeNameEn: store.storeNameEn,
        storeNameAr: store.storeNameAr,
        currency: store.currency,
        taxRatePercent: store.taxRatePercent,
        defaultShippingFee: store.defaultShippingFee,
        freeShippingThreshold: store.freeShippingThreshold,
        maxQuantityPerItem: store.maxQuantityPerItem,
        logoUrl: store.logoUrl,
      };
      return out;
    });
  }
}
