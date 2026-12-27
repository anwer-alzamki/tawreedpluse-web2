import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Banner, BannerPlacement, Campaign, DeliveryMethod, HomeSection, Prisma } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { pick, type Lang } from '../../common/decorators';
import { D } from '../../common/utils/money';
import { pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ProductsPublicService } from '../products/products-public.service';
import type {
  BannerQueryDto,
  CreateBannerDto,
  CreateCampaignDto,
  CreateFaqDto,
  CreateHomeSectionDto,
  UpdateBannerDto,
  UpdateCampaignDto,
  UpdateFaqDto,
  UpdateHomeSectionDto,
} from './dto/content.dto';
import { SETTING_KEYS, SettingsService } from './settings.service';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { BASE_CURRENCY } from '../currency/currency';

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));

export function campaignStatus(c: Pick<Campaign, 'isActive' | 'startsAt' | 'endsAt'>, now = new Date()): 'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'ENDED' {
  if (!c.isActive) return 'DRAFT';
  if (c.endsAt < now) return 'ENDED';
  if (c.startsAt > now) return 'SCHEDULED';
  return 'ACTIVE';
}

/** Admin CMS for the Flutter app plus the public read endpoints it consumes. */
@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly settings: SettingsService,
    private readonly products: ProductsPublicService,
    private readonly notifications: NotificationsService,
  ) {}

  private invalidate() {
    return this.cache.delByPrefix(CacheKeys.content);
  }

  private async reorder(model: 'banner' | 'homeSection' | 'faq', ids: string[]) {
    const unique = [...new Set(ids)];
    // Prisma's model delegates do not share a callable union type, so update each table explicitly.
    await this.prisma.$transaction(
      unique.map((id, i) =>
        model === 'banner'
          ? this.prisma.banner.update({ where: { id }, data: { sortOrder: i } })
          : model === 'homeSection'
            ? this.prisma.homeSection.update({ where: { id }, data: { sortOrder: i } })
            : this.prisma.faq.update({ where: { id }, data: { sortOrder: i } }),
      ),
    );
    await this.invalidate();
    return { reordered: unique.length };
  }

  // ---------------------------------------------------------------- banners
  async banners(q: BannerQueryDto) {
    const where: Prisma.BannerWhereInput = {
      ...(q.placement ? { placement: q.placement } : {}),
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search ? { OR: [{ titleEn: { contains: q.search, mode: 'insensitive' } }, { titleAr: { contains: q.search } }] } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.banner.findMany({ where, orderBy: [{ placement: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }], ...pageArgs(q.page, q.limit) }),
      this.prisma.banner.count({ where }),
    ]);
    return paginated(rows, total, q.page, q.limit);
  }

  async createBanner(dto: CreateBannerDto) {
    this.assertWindow(dto.startsAt, dto.endsAt);
    this.assertAction(dto.actionType, dto.actionValue);
    const sortOrder = dto.sortOrder ?? (await this.prisma.banner.count({ where: { placement: dto.placement ?? 'HOME_HERO' } }));
    const row = await this.prisma.banner.create({ data: { ...dto, sortOrder, startsAt: toDate(dto.startsAt), endsAt: toDate(dto.endsAt) } });
    await this.invalidate();
    return row;
  }

  async updateBanner(id: string, dto: UpdateBannerDto) {
    const current = await this.prisma.banner.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Banner not found');
    this.assertWindow(
      dto.startsAt !== undefined ? dto.startsAt : current.startsAt?.toISOString(),
      dto.endsAt !== undefined ? dto.endsAt : current.endsAt?.toISOString(),
    );
    this.assertAction(dto.actionType ?? current.actionType, dto.actionValue !== undefined ? dto.actionValue : current.actionValue);
    const row = await this.prisma.banner.update({ where: { id }, data: { ...dto, startsAt: toDate(dto.startsAt), endsAt: toDate(dto.endsAt) } });
    await this.invalidate();
    return row;
  }

  async removeBanner(id: string) {
    const res = await this.prisma.banner.deleteMany({ where: { id } });
    if (!res.count) throw new NotFoundException('Banner not found');
    await this.invalidate();
    return { id, deleted: true };
  }

  reorderBanners(ids: string[]) {
    return this.reorder('banner', ids);
  }

  // ---------------------------------------------------------------- home sections
  async homeSections(q: PaginationDto) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.homeSection.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], ...pageArgs(q.page, q.limit) }),
      this.prisma.homeSection.count(),
    ]);
    return paginated(rows, total, q.page, q.limit);
  }

  async createHomeSection(dto: CreateHomeSectionDto) {
    const sortOrder = dto.sortOrder ?? (await this.prisma.homeSection.count());
    const row = await this.prisma.homeSection.create({
      data: { ...dto, sortOrder, config: this.sectionConfig(dto.type, dto.config) },
    });
    await this.invalidate();
    return row;
  }

  async updateHomeSection(id: string, dto: UpdateHomeSectionDto) {
    const current = await this.prisma.homeSection.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Home section not found');
    const row = await this.prisma.homeSection.update({
      where: { id },
      data: {
        ...dto,
        config: dto.config !== undefined || dto.type ? this.sectionConfig(dto.type ?? current.type, dto.config ?? (current.config as Record<string, unknown>)) : undefined,
      },
    });
    await this.invalidate();
    return row;
  }

  async removeHomeSection(id: string) {
    const res = await this.prisma.homeSection.deleteMany({ where: { id } });
    if (!res.count) throw new NotFoundException('Home section not found');
    await this.invalidate();
    return { id, deleted: true };
  }

  reorderHomeSections(ids: string[]) {
    return this.reorder('homeSection', ids);
  }

  /** Keeps only known config keys with sane values. */
  private sectionConfig(type: HomeSection['type'], raw: Record<string, unknown> = {}): Prisma.InputJsonObject {
    const out: Record<string, Prisma.InputJsonValue> = {};
    if (raw.limit !== undefined) {
      const n = Number(raw.limit);
      if (!Number.isInteger(n) || n < 1 || n > 50) throw new BadRequestException('config.limit must be an integer between 1 and 50');
      out.limit = n;
    }
    if (type === 'PRODUCT_COLLECTION') {
      const ids = Array.isArray(raw.productIds) ? raw.productIds.filter((x): x is string => typeof x === 'string') : [];
      if (!ids.length) throw new BadRequestException('A product collection needs at least one product');
      out.productIds = ids.slice(0, 50);
    }
    if (typeof raw.categoryId === 'string' && raw.categoryId) out.categoryId = raw.categoryId;
    if (type === 'BANNER_CAROUSEL' || type === 'PROMO_BANNER') {
      const placement = (raw.bannerPlacement as BannerPlacement | undefined) ?? (type === 'PROMO_BANNER' ? 'HOME_SECONDARY' : 'HOME_HERO');
      if (!Object.values(BannerPlacement).includes(placement)) throw new BadRequestException('config.bannerPlacement is invalid');
      out.bannerPlacement = placement;
    }
    return out;
  }

  // ---------------------------------------------------------------- faqs
  async faqs(q: PaginationDto) {
    const where: Prisma.FaqWhereInput = q.search
      ? { OR: [{ questionEn: { contains: q.search, mode: 'insensitive' } }, { questionAr: { contains: q.search } }] }
      : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.faq.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], ...pageArgs(q.page, q.limit) }),
      this.prisma.faq.count({ where }),
    ]);
    return paginated(rows, total, q.page, q.limit);
  }

  async createFaq(dto: CreateFaqDto) {
    const sortOrder = dto.sortOrder ?? (await this.prisma.faq.count());
    const row = await this.prisma.faq.create({ data: { ...dto, sortOrder } });
    await this.invalidate();
    return row;
  }

  async updateFaq(id: string, dto: UpdateFaqDto) {
    if (!(await this.prisma.faq.findUnique({ where: { id } }))) throw new NotFoundException('FAQ not found');
    const row = await this.prisma.faq.update({ where: { id }, data: dto });
    await this.invalidate();
    return row;
  }

  async removeFaq(id: string) {
    const res = await this.prisma.faq.deleteMany({ where: { id } });
    if (!res.count) throw new NotFoundException('FAQ not found');
    await this.invalidate();
    return { id, deleted: true };
  }

  reorderFaqs(ids: string[]) {
    return this.reorder('faq', ids);
  }

  // ---------------------------------------------------------------- campaigns
  async campaigns(q: PaginationDto) {
    const where: Prisma.CampaignWhereInput = q.search
      ? { OR: [{ nameEn: { contains: q.search, mode: 'insensitive' } }, { nameAr: { contains: q.search } }] }
      : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.campaign.findMany({ where, include: { coupon: { select: { id: true, code: true } } }, orderBy: { startsAt: 'desc' }, ...pageArgs(q.page, q.limit) }),
      this.prisma.campaign.count({ where }),
    ]);
    return paginated(rows.map((c) => ({ ...c, status: campaignStatus(c) })), total, q.page, q.limit);
  }

  private async campaign(id: string) {
    const c = await this.prisma.campaign.findUnique({ where: { id }, include: { coupon: { select: { id: true, code: true } } } });
    if (!c) throw new NotFoundException('Campaign not found');
    return { ...c, status: campaignStatus(c) };
  }

  async createCampaign(dto: CreateCampaignDto) {
    this.assertWindow(dto.startsAt, dto.endsAt, true);
    await this.assertCoupon(dto.couponId);
    const row = await this.prisma.campaign.create({ data: { ...dto, startsAt: new Date(dto.startsAt), endsAt: new Date(dto.endsAt) } });
    await this.invalidate();
    return this.campaign(row.id);
  }

  async updateCampaign(id: string, dto: UpdateCampaignDto) {
    const c = await this.campaign(id);
    this.assertWindow(dto.startsAt ?? c.startsAt.toISOString(), dto.endsAt ?? c.endsAt.toISOString(), true);
    await this.assertCoupon(dto.couponId);
    await this.prisma.campaign.update({
      where: { id },
      data: { ...dto, startsAt: dto.startsAt ? new Date(dto.startsAt) : undefined, endsAt: dto.endsAt ? new Date(dto.endsAt) : undefined },
    });
    await this.invalidate();
    return this.campaign(id);
  }

  async removeCampaign(id: string) {
    await this.campaign(id);
    await this.prisma.campaign.delete({ where: { id } });
    await this.invalidate();
    return { id, deleted: true };
  }

  /** Broadcasts the campaign push to every active customer (queued). */
  async sendCampaign(id: string) {
    const c = await this.campaign(id);
    if (c.status === 'ENDED') throw new BadRequestException('This campaign has ended');
    if (c.status === 'DRAFT') throw new BadRequestException('Activate the campaign before sending its push notification');
    await this.notifications.broadcast({
      titleEn: c.pushTitleEn || c.nameEn,
      titleAr: c.pushTitleAr || c.nameAr,
      bodyEn: c.pushBodyEn || c.descriptionEn || c.nameEn,
      bodyAr: c.pushBodyAr || c.descriptionAr || c.nameAr,
      imageUrl: c.imageUrl || undefined,
      data: { campaignId: c.id, ...(c.coupon ? { couponCode: c.coupon.code } : {}) },
    });
    await this.prisma.campaign.update({ where: { id }, data: { pushSentAt: new Date() } });
    return this.campaign(id);
  }

  // ---------------------------------------------------------------- settings
  async updateSetting(key: string, value: Record<string, unknown>, isPublic?: boolean) {
    if (!SETTING_KEYS[key]) throw new NotFoundException(`Unknown setting "${key}"`);
    const clean = this.validateSetting(key, value);
    const row = await this.settings.set(key, clean);
    if (key === 'STORE' && 'defaultShippingFee' in clean) {
      await this.prisma.deliverySettings.updateMany({
        where: { method: DeliveryMethod.HOME_DELIVERY },
        data: { fee: D(clean.defaultShippingFee as string) },
      });
      await this.cache.delByPrefix(CacheKeys.delivery);
    }
    if (isPublic !== undefined && row.isPublic !== isPublic) {
      await this.prisma.appSetting.update({ where: { key }, data: { isPublic } });
      await this.invalidate();
    }
    return this.settings.get(key);
  }

  private validateSetting(key: string, v: Record<string, unknown>): Record<string, unknown> {
    const str = (k: string, max = 500) => {
      const x = v[k];
      if (x === undefined || x === null || x === '') return x === '' ? null : x;
      if (typeof x !== 'string' || x.length > max) throw new BadRequestException(`${key}.${k} must be text (max ${max} chars)`);
      return x.trim();
    };
    switch (key) {
      case 'STORE': {
        const out: Record<string, unknown> = {};
        for (const k of ['storeNameEn', 'storeNameAr', 'currency', 'vatNumber', 'commercialRegistration', 'addressEn', 'addressAr', 'logoUrl']) {
          if (k in v) out[k] = str(k);
        }
        // The base currency is fixed (YER). Accept it unchanged for older clients; reject anything else.
        if (out.currency !== undefined && out.currency !== null && out.currency !== BASE_CURRENCY) {
          throw new BadRequestException(`STORE.currency is fixed to ${BASE_CURRENCY}; manage the SAR exchange rate in Settings → Currency`);
        }
        delete out.currency;
        if ('taxRatePercent' in v) {
          const n = Number(v.taxRatePercent);
          if (!Number.isFinite(n) || n < 0 || n > 100) throw new BadRequestException('STORE.taxRatePercent must be between 0 and 100');
          out.taxRatePercent = n;
        }
        if ('maxQuantityPerItem' in v) {
          const n = Number(v.maxQuantityPerItem);
          if (!Number.isInteger(n) || n < 1 || n > 1000) throw new BadRequestException('STORE.maxQuantityPerItem must be an integer between 1 and 1000');
          out.maxQuantityPerItem = n;
        }
        if ('defaultShippingFee' in v) {
          const s = String(v.defaultShippingFee ?? '').trim();
          if (!MONEY.test(s)) throw new BadRequestException('STORE.defaultShippingFee must be an amount');
          out.defaultShippingFee = Number(s).toFixed(2);
        }
        if ('yerAmountsConfirmed' in v) {
          if (typeof v.yerAmountsConfirmed !== 'boolean') throw new BadRequestException('STORE.yerAmountsConfirmed must be true or false');
          out.yerAmountsConfirmed = v.yerAmountsConfirmed;
        }
        if ('freeShippingThreshold' in v) {
          const raw = v.freeShippingThreshold;
          if (raw === null || raw === '') out.freeShippingThreshold = null;
          else {
            const s = String(raw).trim();
            if (!MONEY.test(s)) throw new BadRequestException('STORE.freeShippingThreshold must be an amount or empty');
            out.freeShippingThreshold = Number(s).toFixed(2);
          }
        }
        return out;
      }
      case 'TERMS':
      case 'PRIVACY_POLICY':
        return { contentEn: str('contentEn', 100_000) ?? '', contentAr: str('contentAr', 100_000) ?? '' };
      case 'APP_CONFIG':
        return {
          minVersionAndroid: str('minVersionAndroid', 20),
          minVersionIos: str('minVersionIos', 20),
          maintenanceMode: v.maintenanceMode === true,
          maintenanceMessageEn: str('maintenanceMessageEn'),
          maintenanceMessageAr: str('maintenanceMessageAr'),
        };
      default: {
        // CONTACT_INFO / SOCIAL_LINKS: flat string maps
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(v).slice(0, 30)) out[k] = str(k);
        return out;
      }
    }
  }

  // ---------------------------------------------------------------- public (Flutter)
  private liveBanners(placement?: BannerPlacement) {
    const now = new Date();
    return this.prisma.banner.findMany({
      where: {
        isActive: true,
        ...(placement ? { placement } : {}),
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }],
      },
      orderBy: [{ placement: 'asc' }, { sortOrder: 'asc' }],
    });
  }

  private bannerOut(b: Banner, lang: Lang) {
    return {
      id: b.id,
      title: pick(lang, b.titleEn, b.titleAr),
      subtitle: pick(lang, b.subtitleEn, b.subtitleAr),
      imageUrl: lang === 'ar' && b.imageUrlAr ? b.imageUrlAr : b.imageUrl,
      placement: b.placement,
      actionType: b.actionType,
      actionValue: b.actionValue,
    };
  }

  publicBanners(lang: Lang, placement?: BannerPlacement) {
    // Short TTL so scheduled banners appear/disappear within a minute.
    return this.cache.wrap(`${CacheKeys.content}banners:${placement ?? 'all'}:${lang}`, 60, async () =>
      (await this.liveBanners(placement)).map((b) => this.bannerOut(b, lang)),
    );
  }

  publicFaqs(lang: Lang) {
    return this.cache.wrap(`${CacheKeys.content}faqs:${lang}`, 300, async () => {
      const rows = await this.prisma.faq.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      return rows.map((f) => ({ id: f.id, question: pick(lang, f.questionEn, f.questionAr), answer: pick(lang, f.answerEn, f.answerAr) }));
    });
  }

  async publicPage(key: string, lang: Lang) {
    if (key !== 'TERMS' && key !== 'PRIVACY_POLICY') throw new NotFoundException('Page not found');
    const row = await this.prisma.appSetting.findUnique({ where: { key } });
    const v = (row?.value as { contentEn?: string; contentAr?: string } | undefined) ?? {};
    return { key, content: pick(lang, v.contentEn, v.contentAr) ?? '', updatedAt: row?.updatedAt ?? null };
  }

  async publicSettings() {
    return this.settings.publicSettings();
  }

  /** Home screen composed from the ordered, active home sections (sensible default when none are configured). */
  home(lang: Lang) {
    return this.cache.wrap(`${CacheKeys.content}home:${lang}`, 60, async () => {
      let sections = await this.prisma.homeSection.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      if (!sections.length) {
        const now = new Date();
        const def = (type: HomeSection['type'], sortOrder: number, config: Record<string, unknown> = {}): HomeSection => ({
          id: `default-${type.toLowerCase()}`,
          type,
          titleEn: null,
          titleAr: null,
          config: config as Prisma.JsonValue,
          sortOrder,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
        sections = [
          def('BANNER_CAROUSEL', 0, { bannerPlacement: 'HOME_HERO' }),
          def('CATEGORIES', 1),
          def('FEATURED_PRODUCTS', 2),
          def('BEST_SELLERS', 3),
          def('NEW_ARRIVALS', 4),
        ];
      }
      const out = [];
      for (const s of sections) {
        const cfg = (s.config ?? {}) as { limit?: number; productIds?: string[]; categoryId?: string; bannerPlacement?: BannerPlacement };
        const limit = cfg.limit ?? 10;
        let items: unknown[] = [];
        switch (s.type) {
          case 'BANNER_CAROUSEL':
          case 'PROMO_BANNER':
            items = (await this.liveBanners(cfg.bannerPlacement ?? (s.type === 'PROMO_BANNER' ? 'HOME_SECONDARY' : 'HOME_HERO'))).map((b) => this.bannerOut(b, lang));
            break;
          case 'CATEGORIES': {
            const cats = await this.prisma.category.findMany({
              where: { isActive: true, deletedAt: null, parentId: cfg.categoryId ?? null },
              orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
              take: limit,
            });
            items = cats.map((c) => ({ id: c.id, slug: c.slug, name: pick(lang, c.nameEn, c.nameAr), image: c.image, icon: c.icon }));
            break;
          }
          case 'FEATURED_PRODUCTS':
            items = await this.products.collection('featured', limit, lang);
            break;
          case 'BEST_SELLERS':
            items = await this.products.collection('best-sellers', limit, lang);
            break;
          case 'NEW_ARRIVALS':
            items = await this.products.collection('new-arrivals', limit, lang);
            break;
          case 'PRODUCT_COLLECTION':
            items = await this.products.byIds(cfg.productIds ?? [], lang);
            break;
          case 'BRANDS': {
            const brands = await this.prisma.brand.findMany({ where: { isActive: true, deletedAt: null }, orderBy: { name: 'asc' }, take: limit });
            items = brands.map((b) => ({ id: b.id, slug: b.slug, name: b.name, logo: b.logo }));
            break;
          }
        }
        if (!items.length) continue;
        out.push({ id: s.id, type: s.type, title: pick(lang, s.titleEn, s.titleAr), config: cfg, items });
      }
      return { sections: out };
    });
  }

  // ---------------------------------------------------------------- helpers
  private assertWindow(start?: string | null, end?: string | null, required = false) {
    if (required && (!start || !end)) throw new BadRequestException('Start and end dates are required');
    if (start && end && new Date(end) <= new Date(start)) throw new BadRequestException('End date must be after the start date');
  }

  private assertAction(type: string | undefined, value: string | null | undefined) {
    if (type && type !== 'NONE' && !value) throw new BadRequestException('actionValue is required for the selected tap action');
    if (type === 'URL' && value && !/^https?:\/\//i.test(value)) throw new BadRequestException('actionValue must be an http(s) URL');
  }

  private async assertCoupon(id: string | null | undefined) {
    if (!id) return;
    if (!(await this.prisma.coupon.findFirst({ where: { id, deletedAt: null }, select: { id: true } }))) throw new BadRequestException('Coupon not found');
  }
}
