import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DeliveryMethod, DeliverySettings, PickupPoint, Prisma } from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { pick, type Lang } from '../../common/decorators';
import { D, money, round2 } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import { SettingsService } from '../app-content/settings.service';
import { BASE_CURRENCY } from '../currency/currency';
import { DEFAULT_DELIVERY_METHODS, DELIVERY_METHOD_BY_KEY, DELIVERY_PHONE_MESSAGE, DELIVERY_PHONE_RULE } from './delivery.constants';
import type {
  AdminPickupPointQueryDto,
  CreatePickupPointDto,
  DeliveryDetailsDto,
  PublicPickupPointQueryDto,
  UpdateDeliverySettingsDto,
  UpdatePickupPointDto,
} from './dto/delivery.dto';

export type DeliveryDbClient = PrismaService | Prisma.TransactionClient;

export interface ValidationFieldError {
  field: string;
  messages: string[];
}

export interface DeliverySelectionInput {
  deliveryMethod?: DeliveryMethod | null;
  addressId?: string | null;
  pickupPointId?: string | null;
  deliveryDetails?: DeliveryDetailsDto | null;
}

export interface ResolvedDelivery {
  deliveryMethod: DeliveryMethod;
  legacyAddressMode: boolean;
  pickupPointId: string | null;
  pickupPoint: Record<string, unknown> | null;
  deliveryFee: Prisma.Decimal;
  deliveryDetails: Record<string, unknown>;
  shippingAddressSnapshot: Prisma.InputJsonValue;
  deliveryMethodSnapshot: Prisma.InputJsonValue;
}

function cleanStr(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function pushTextError(errors: ValidationFieldError[], field: string, value: string | null, minLen: number, label: string) {
  if (!value) {
    errors.push({ field, messages: [`${label} is required`] });
    return;
  }
  if (value.length < minLen) {
    errors.push({ field, messages: [`${label} must be at least ${minLen} characters`] });
  }
}

function pushPhoneError(errors: ValidationFieldError[], field: string, value: string | null) {
  if (!value) {
    errors.push({ field, messages: ['Contact phone is required'] });
    return;
  }
  if (!DELIVERY_PHONE_RULE.test(value)) {
    errors.push({ field, messages: [DELIVERY_PHONE_MESSAGE] });
  }
}

export function assertCoordinatesPair(
  errors: ValidationFieldError[],
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  prefix = '',
) {
  const field = (name: string) => (prefix ? `${prefix}.${name}` : name);
  const hasLat = latitude !== null && latitude !== undefined;
  const hasLng = longitude !== null && longitude !== undefined;
  if (!hasLat && !hasLng) return;
  if (hasLat !== hasLng) {
    errors.push({
      field: hasLat ? field('longitude') : field('latitude'),
      messages: ['Both latitude and longitude must be provided together'],
    });
    return;
  }
  if (!Number.isFinite(latitude) || latitude! < -90 || latitude! > 90) {
    errors.push({ field: field('latitude'), messages: ['latitude must be between -90 and 90'] });
  }
  if (!Number.isFinite(longitude) || longitude! < -180 || longitude! > 180) {
    errors.push({ field: field('longitude'), messages: ['longitude must be between -180 and 180'] });
  }
}

@Injectable()
export class DeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly settings: SettingsService,
  ) {}

  private invalidateCache() {
    return this.cache.delByPrefix(CacheKeys.delivery);
  }

  /**
   * Ensures all three DeliverySettings rows exist without overwriting admin edits.
   * When creating HOME_DELIVERY for the first time, inherits STORE.defaultShippingFee.
   */
  async ensureDefaultSettings(db: DeliveryDbClient = this.prisma): Promise<DeliverySettings[]> {
    const existing = await db.deliverySettings.findMany({ orderBy: [{ sortOrder: 'asc' }, { method: 'asc' }] });
    const present = new Set(existing.map((r) => r.method));
    const missing = DEFAULT_DELIVERY_METHODS.filter((m) => !present.has(m.method));
    if (!missing.length) return existing;

    const store = await this.settings.getStore();
    for (const meta of missing) {
      const fee = meta.method === DeliveryMethod.HOME_DELIVERY ? D(store.defaultShippingFee) : D(meta.fee);
      await db.deliverySettings.upsert({
        where: { method: meta.method },
        update: {},
        create: {
          method: meta.method,
          nameEn: meta.nameEn,
          nameAr: meta.nameAr,
          descriptionEn: meta.descriptionEn,
          descriptionAr: meta.descriptionAr,
          fee,
          isEnabled: meta.isEnabled,
          sortOrder: meta.sortOrder,
        },
      });
    }
    return db.deliverySettings.findMany({ orderBy: [{ sortOrder: 'asc' }, { method: 'asc' }] });
  }

  private async getSettingOrFallback(method: DeliveryMethod, db: DeliveryDbClient): Promise<Pick<DeliverySettings, 'method' | 'nameEn' | 'nameAr' | 'descriptionEn' | 'descriptionAr' | 'fee' | 'isEnabled' | 'sortOrder'>> {
    const row = await db.deliverySettings.findUnique({ where: { method } });
    if (row) return row;

    const meta = DELIVERY_METHOD_BY_KEY.get(method)!;
    const store = await this.settings.getStore();
    const fee = method === DeliveryMethod.HOME_DELIVERY ? D(store.defaultShippingFee) : D(meta.fee);
    return {
      method: meta.method,
      nameEn: meta.nameEn,
      nameAr: meta.nameAr,
      descriptionEn: meta.descriptionEn,
      descriptionAr: meta.descriptionAr,
      fee,
      isEnabled: meta.isEnabled,
      sortOrder: meta.sortOrder,
    };
  }

  private toPublicMethod(row: Pick<DeliverySettings, 'method' | 'nameEn' | 'nameAr' | 'descriptionEn' | 'descriptionAr' | 'fee' | 'isEnabled' | 'sortOrder'>, lang: Lang) {
    return {
      method: row.method,
      name: pick(lang, row.nameEn, row.nameAr),
      nameEn: row.nameEn,
      nameAr: row.nameAr,
      description: pick(lang, row.descriptionEn, row.descriptionAr),
      descriptionEn: row.descriptionEn,
      descriptionAr: row.descriptionAr,
      fee: money(row.fee),
      currency: BASE_CURRENCY,
      isEnabled: row.isEnabled,
      sortOrder: row.sortOrder,
    };
  }

  private toAdminMethod(row: DeliverySettings) {
    return {
      ...row,
      fee: money(row.fee),
      currency: BASE_CURRENCY,
    };
  }

  private toPublicPickupPoint(point: PickupPoint, methodFee: Prisma.Decimal, lang: Lang) {
    const effectiveFee = round2(point.fee ?? methodFee);
    return {
      id: point.id,
      name: pick(lang, point.nameEn, point.nameAr),
      nameEn: point.nameEn,
      nameAr: point.nameAr,
      description: pick(lang, point.descriptionEn, point.descriptionAr),
      descriptionEn: point.descriptionEn,
      descriptionAr: point.descriptionAr,
      city: point.city,
      area: point.area,
      fullAddress: point.fullAddress,
      latitude: point.latitude,
      longitude: point.longitude,
      contactPhone: point.contactPhone,
      fee: point.fee !== null ? money(point.fee) : null,
      deliveryFee: money(effectiveFee),
      usesIndividualFee: point.fee !== null,
      currency: BASE_CURRENCY,
      isActive: point.isActive,
      sortOrder: point.sortOrder,
    };
  }

  private toAdminPickupPoint(point: PickupPoint, methodFee: Prisma.Decimal) {
    const effectiveFee = round2(point.fee ?? methodFee);
    return {
      ...point,
      name: point.nameEn,
      description: point.descriptionEn,
      fee: point.fee !== null ? money(point.fee) : null,
      effectiveFee: money(effectiveFee),
      currency: BASE_CURRENCY,
    };
  }

  // ---------------------------------------------------------------- public / customer
  listEnabledMethods(lang: Lang) {
    return this.cache.wrap(`${CacheKeys.delivery}methods:${lang}`, 300, async () => {
      const rows = await this.ensureDefaultSettings();
      return rows.filter((r) => r.isEnabled).map((r) => this.toPublicMethod(r, lang));
    });
  }

  async listPublicPickupPoints(q: PublicPickupPointQueryDto, lang: Lang) {
    const where: Prisma.PickupPointWhereInput = {
      isActive: true,
      deletedAt: null,
      ...(q.city ? { city: { equals: q.city.trim(), mode: 'insensitive' } } : {}),
      ...(q.area ? { area: { equals: q.area.trim(), mode: 'insensitive' } } : {}),
      ...(q.search
        ? {
            OR: [
              { nameEn: { contains: q.search, mode: 'insensitive' } },
              { nameAr: { contains: q.search } },
              { city: { contains: q.search, mode: 'insensitive' } },
              { area: { contains: q.search, mode: 'insensitive' } },
              { fullAddress: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [pickupSetting, [rows, total]] = await Promise.all([
      this.getSettingOrFallback(DeliveryMethod.PICKUP_POINT, this.prisma),
      this.prisma.$transaction([
        this.prisma.pickupPoint.findMany({
          where,
          orderBy: orderByFrom(q.sortBy, q.sortOrder, ['sortOrder', 'city', 'area', 'nameEn', 'createdAt'], { sortOrder: 'asc' }),
          ...pageArgs(q.page, q.limit),
        }),
        this.prisma.pickupPoint.count({ where }),
      ]),
    ]);

    return paginated(
      rows.map((p) => this.toPublicPickupPoint(p, pickupSetting.fee, lang)),
      total,
      q.page,
      q.limit,
    );
  }

  async getPublicPickupPoint(id: string, lang: Lang) {
    const [pickupSetting, point] = await Promise.all([
      this.getSettingOrFallback(DeliveryMethod.PICKUP_POINT, this.prisma),
      this.prisma.pickupPoint.findFirst({ where: { id, isActive: true, deletedAt: null } }),
    ]);
    if (!point) throw new NotFoundException('Pickup point not found');
    return this.toPublicPickupPoint(point, pickupSetting.fee, lang);
  }

  /**
   * Validates and resolves delivery selection, snapshots, and server-side YER delivery fee.
   * Shared by checkout validation and order creation (inside the order transaction).
   */
  async resolveDeliverySelection(
    customerId: string,
    input: DeliverySelectionInput,
    db: DeliveryDbClient = this.prisma,
    lang: Lang = 'ar',
  ): Promise<ResolvedDelivery> {
    let method: DeliveryMethod;
    let legacyAddressMode = false;

    if (input.deliveryMethod) {
      method = input.deliveryMethod;
    } else if (input.addressId && !input.pickupPointId && !input.deliveryDetails) {
      method = DeliveryMethod.HOME_DELIVERY;
      legacyAddressMode = true;
    } else {
      throw new BadRequestException('deliveryMethod is required');
    }

    const setting = await this.getSettingOrFallback(method, db);
    if (!setting.isEnabled) {
      throw new BadRequestException(`Delivery method ${method} is currently disabled`);
    }

    if (method === DeliveryMethod.HOME_DELIVERY) {
      return this.resolveHomeDelivery(customerId, input, setting, legacyAddressMode, db);
    }
    if (method === DeliveryMethod.PICKUP_POINT) {
      return this.resolvePickupPoint(input, setting, db, lang);
    }
    return this.resolveCustomLocation(input, setting);
  }

  private async resolveHomeDelivery(
    customerId: string,
    input: DeliverySelectionInput,
    setting: Pick<DeliverySettings, 'method' | 'nameEn' | 'nameAr' | 'fee'>,
    legacyAddressMode: boolean,
    db: DeliveryDbClient,
  ): Promise<ResolvedDelivery> {
    if (input.pickupPointId) {
      throw new BadRequestException('pickupPointId cannot be used with HOME_DELIVERY');
    }

    const address = input.addressId
      ? await db.customerAddress.findFirst({ where: { id: input.addressId, customerId, deletedAt: null } })
      : null;
    if (input.addressId && !address) {
      throw new BadRequestException('Shipping address not found');
    }

    const d = input.deliveryDetails;
    if (!address && !d) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: [{ field: 'deliveryDetails', messages: ['deliveryDetails or addressId is required for HOME_DELIVERY'] }],
      });
    }

    const city = cleanStr(d?.city) ?? cleanStr(address?.city);
    const area = cleanStr(d?.area) ?? cleanStr(address?.district);
    const street = cleanStr(d?.street) ?? cleanStr(address?.street);
    const buildingDetails = cleanStr(d?.buildingDetails) ?? cleanStr(address?.buildingNo);
    const contactPhone = cleanStr(d?.contactPhone) ?? cleanStr(address?.phone);
    const instructions = cleanStr(d?.instructions) ?? cleanStr(d?.additionalInstructions) ?? cleanStr(address?.notes);
    const recipientName = cleanStr(d?.recipientName) ?? cleanStr(address?.recipientName);

    if (!legacyAddressMode) {
      const errors: ValidationFieldError[] = [];
      pushTextError(errors, 'deliveryDetails.city', city, 2, 'City');
      pushTextError(errors, 'deliveryDetails.area', area, 2, 'Area');
      pushTextError(errors, 'deliveryDetails.street', street, 2, 'Street');
      pushTextError(errors, 'deliveryDetails.buildingDetails', buildingDetails, 1, 'Building details');
      pushPhoneError(errors, 'deliveryDetails.contactPhone', contactPhone);
      pushTextError(errors, 'deliveryDetails.instructions', instructions, 1, 'Additional delivery instructions');
      if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });
    }

    const deliveryFee = round2(setting.fee);
    const snapshot = {
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      title: address?.title ?? 'Home',
      recipientName: recipientName ?? null,
      phone: contactPhone!,
      contactPhone: contactPhone!,
      country: address?.country ?? 'YE',
      city: city!,
      area: area ?? null,
      district: area ?? null,
      street: street!,
      buildingDetails: buildingDetails ?? null,
      buildingNo: buildingDetails ?? null,
      postalCode: address?.postalCode ?? null,
      instructions: instructions ?? null,
      notes: instructions ?? null,
    };

    return {
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      legacyAddressMode,
      pickupPointId: null,
      pickupPoint: null,
      deliveryFee,
      deliveryDetails: snapshot,
      shippingAddressSnapshot: snapshot as Prisma.InputJsonValue,
      deliveryMethodSnapshot: {
        method: DeliveryMethod.HOME_DELIVERY,
        nameEn: setting.nameEn,
        nameAr: setting.nameAr,
        methodFee: money(setting.fee),
        pickupPointFee: null,
        feeSource: 'DELIVERY_SETTINGS',
      } as Prisma.InputJsonValue,
    };
  }

  private async resolvePickupPoint(
    input: DeliverySelectionInput,
    setting: Pick<DeliverySettings, 'method' | 'nameEn' | 'nameAr' | 'fee'>,
    db: DeliveryDbClient,
    lang: Lang,
  ): Promise<ResolvedDelivery> {
    if (input.addressId) {
      throw new BadRequestException('addressId cannot be used with PICKUP_POINT');
    }
    if (!input.pickupPointId) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: [{ field: 'pickupPointId', messages: ['pickupPointId is required for PICKUP_POINT'] }],
      });
    }

    const point = await db.pickupPoint.findFirst({ where: { id: input.pickupPointId, deletedAt: null } });
    if (!point) throw new BadRequestException('Selected pickup point was not found');
    if (!point.isActive) throw new BadRequestException('Selected pickup point is currently inactive');

    const deliveryFee = round2(point.fee ?? setting.fee);
    const snapshot = {
      deliveryMethod: DeliveryMethod.PICKUP_POINT,
      pickupPointId: point.id,
      nameEn: point.nameEn,
      nameAr: point.nameAr,
      descriptionEn: point.descriptionEn,
      descriptionAr: point.descriptionAr,
      city: point.city,
      area: point.area,
      fullAddress: point.fullAddress,
      street: point.fullAddress,
      latitude: point.latitude,
      longitude: point.longitude,
      contactPhone: point.contactPhone,
      phone: point.contactPhone,
    };

    return {
      deliveryMethod: DeliveryMethod.PICKUP_POINT,
      legacyAddressMode: false,
      pickupPointId: point.id,
      pickupPoint: this.toPublicPickupPoint(point, setting.fee, lang),
      deliveryFee,
      deliveryDetails: snapshot,
      shippingAddressSnapshot: snapshot as Prisma.InputJsonValue,
      deliveryMethodSnapshot: {
        method: DeliveryMethod.PICKUP_POINT,
        nameEn: setting.nameEn,
        nameAr: setting.nameAr,
        methodFee: money(setting.fee),
        pickupPointFee: point.fee !== null ? money(point.fee) : null,
        feeSource: point.fee !== null ? 'PICKUP_POINT' : 'DELIVERY_SETTINGS',
      } as Prisma.InputJsonValue,
    };
  }

  private resolveCustomLocation(
    input: DeliverySelectionInput,
    setting: Pick<DeliverySettings, 'method' | 'nameEn' | 'nameAr' | 'fee'>,
  ): ResolvedDelivery {
    if (input.pickupPointId) {
      throw new BadRequestException('pickupPointId cannot be used with CUSTOM_LOCATION');
    }
    if (input.addressId) {
      throw new BadRequestException('addressId cannot be used with CUSTOM_LOCATION');
    }

    const d = input.deliveryDetails;
    if (!d) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: [{ field: 'deliveryDetails', messages: ['deliveryDetails is required for CUSTOM_LOCATION'] }],
      });
    }

    const city = cleanStr(d.city);
    const area = cleanStr(d.area);
    const locationName = cleanStr(d.locationName);
    const addressDescription = cleanStr(d.addressDescription);
    const contactPhone = cleanStr(d.contactPhone);
    const landmark = cleanStr(d.landmark);
    const instructions = cleanStr(d.instructions) ?? cleanStr(d.additionalInstructions);
    const latitude = d.latitude ?? null;
    const longitude = d.longitude ?? null;

    const errors: ValidationFieldError[] = [];
    pushTextError(errors, 'deliveryDetails.city', city, 2, 'City');
    pushTextError(errors, 'deliveryDetails.area', area, 2, 'Area');
    pushTextError(errors, 'deliveryDetails.locationName', locationName, 2, 'Location name');
    pushTextError(errors, 'deliveryDetails.addressDescription', addressDescription, 2, 'Address description');
    pushPhoneError(errors, 'deliveryDetails.contactPhone', contactPhone);
    assertCoordinatesPair(errors, latitude, longitude, 'deliveryDetails');
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    const deliveryFee = round2(setting.fee);
    const snapshot = {
      deliveryMethod: DeliveryMethod.CUSTOM_LOCATION,
      city: city!,
      area: area!,
      district: area!,
      locationName: locationName!,
      title: locationName!,
      addressDescription: addressDescription!,
      street: addressDescription!,
      latitude,
      longitude,
      landmark: landmark ?? null,
      instructions: instructions ?? null,
      notes: instructions ?? null,
      contactPhone: contactPhone!,
      phone: contactPhone!,
    };

    return {
      deliveryMethod: DeliveryMethod.CUSTOM_LOCATION,
      legacyAddressMode: false,
      pickupPointId: null,
      pickupPoint: null,
      deliveryFee,
      deliveryDetails: snapshot,
      shippingAddressSnapshot: snapshot as Prisma.InputJsonValue,
      deliveryMethodSnapshot: {
        method: DeliveryMethod.CUSTOM_LOCATION,
        nameEn: setting.nameEn,
        nameAr: setting.nameAr,
        methodFee: money(setting.fee),
        pickupPointFee: null,
        feeSource: 'DELIVERY_SETTINGS',
      } as Prisma.InputJsonValue,
    };
  }

  // ---------------------------------------------------------------- admin: delivery settings
  async adminListSettings() {
    const rows = await this.ensureDefaultSettings();
    return rows.map((r) => this.toAdminMethod(r));
  }

  async adminGetSetting(method: DeliveryMethod) {
    await this.ensureDefaultSettings();
    const row = await this.prisma.deliverySettings.findUnique({ where: { method } });
    if (!row) throw new NotFoundException(`Delivery method ${method} not found`);
    return this.toAdminMethod(row);
  }

  async adminUpdateSetting(method: DeliveryMethod, dto: UpdateDeliverySettingsDto) {
    await this.ensureDefaultSettings();
    const current = await this.prisma.deliverySettings.findUnique({ where: { method } });
    if (!current) throw new NotFoundException(`Delivery method ${method} not found`);

    const feeValue = dto.fee !== undefined ? round2(dto.fee) : undefined;
    const updated = await this.prisma.deliverySettings.update({
      where: { method },
      data: {
        ...(feeValue !== undefined ? { fee: feeValue } : {}),
        ...(dto.isEnabled !== undefined ? { isEnabled: dto.isEnabled } : {}),
        ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
        ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr } : {}),
        ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
        ...(dto.descriptionAr !== undefined ? { descriptionAr: dto.descriptionAr } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });

    if (method === DeliveryMethod.HOME_DELIVERY && feeValue !== undefined) {
      await this.syncStoreDefaultShippingFee(money(feeValue));
    }
    await this.invalidateCache();
    return this.toAdminMethod(updated);
  }

  adminSetSettingStatus(method: DeliveryMethod, isEnabled: boolean) {
    return this.adminUpdateSetting(method, { isEnabled });
  }

  adminSetSettingFee(method: DeliveryMethod, fee: string) {
    return this.adminUpdateSetting(method, { fee });
  }

  private async syncStoreDefaultShippingFee(fee: string) {
    const store = await this.settings.getStore();
    if (store.defaultShippingFee === fee) return;
    await this.settings.set('STORE', { ...store, defaultShippingFee: fee });
  }

  // ---------------------------------------------------------------- admin: pickup points
  async adminListPickupPoints(q: AdminPickupPointQueryDto) {
    const where: Prisma.PickupPointWhereInput = {
      deletedAt: null,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.city ? { city: { equals: q.city.trim(), mode: 'insensitive' } } : {}),
      ...(q.area ? { area: { equals: q.area.trim(), mode: 'insensitive' } } : {}),
      ...(q.search
        ? {
            OR: [
              { nameEn: { contains: q.search, mode: 'insensitive' } },
              { nameAr: { contains: q.search } },
              { city: { contains: q.search, mode: 'insensitive' } },
              { area: { contains: q.search, mode: 'insensitive' } },
              { fullAddress: { contains: q.search, mode: 'insensitive' } },
              { contactPhone: { contains: q.search } },
            ],
          }
        : {}),
    };
    const [pickupSetting, [rows, total]] = await Promise.all([
      this.getSettingOrFallback(DeliveryMethod.PICKUP_POINT, this.prisma),
      this.prisma.$transaction([
        this.prisma.pickupPoint.findMany({
          where,
          orderBy: orderByFrom(q.sortBy, q.sortOrder, ['sortOrder', 'city', 'area', 'nameEn', 'createdAt'], { sortOrder: 'asc' }),
          ...pageArgs(q.page, q.limit),
        }),
        this.prisma.pickupPoint.count({ where }),
      ]),
    ]);
    return paginated(
      rows.map((p) => this.toAdminPickupPoint(p, pickupSetting.fee)),
      total,
      q.page,
      q.limit,
    );
  }

  async adminGetPickupPoint(id: string) {
    const [pickupSetting, row] = await Promise.all([
      this.getSettingOrFallback(DeliveryMethod.PICKUP_POINT, this.prisma),
      this.prisma.pickupPoint.findFirst({ where: { id, deletedAt: null } }),
    ]);
    if (!row) throw new NotFoundException('Pickup point not found');
    return this.toAdminPickupPoint(row, pickupSetting.fee);
  }

  async adminCreatePickupPoint(dto: CreatePickupPointDto) {
    const nameEn = cleanStr(dto.nameEn) ?? cleanStr(dto.name);
    const nameAr = cleanStr(dto.nameAr) ?? cleanStr(dto.name);
    const errors: ValidationFieldError[] = [];
    if (!nameEn) errors.push({ field: 'nameEn', messages: ['nameEn or name is required'] });
    if (!nameAr) errors.push({ field: 'nameAr', messages: ['nameAr or name is required'] });
    assertCoordinatesPair(errors, dto.latitude, dto.longitude);
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    const descriptionEn = dto.descriptionEn !== undefined ? dto.descriptionEn : dto.description;
    const descriptionAr = dto.descriptionAr !== undefined ? dto.descriptionAr : dto.description;
    const sortOrder = dto.sortOrder ?? (await this.prisma.pickupPoint.count({ where: { deletedAt: null } }));

    const row = await this.prisma.pickupPoint.create({
      data: {
        nameEn: nameEn!,
        nameAr: nameAr!,
        descriptionEn: descriptionEn ?? null,
        descriptionAr: descriptionAr ?? null,
        city: dto.city,
        area: dto.area,
        fullAddress: dto.fullAddress,
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        contactPhone: dto.contactPhone,
        fee: dto.fee !== undefined && dto.fee !== null ? round2(dto.fee) : null,
        isActive: dto.isActive ?? true,
        sortOrder,
      },
    });
    await this.invalidateCache();
    const pickupSetting = await this.getSettingOrFallback(DeliveryMethod.PICKUP_POINT, this.prisma);
    return this.toAdminPickupPoint(row, pickupSetting.fee);
  }

  async adminUpdatePickupPoint(id: string, dto: UpdatePickupPointDto) {
    const existing = await this.prisma.pickupPoint.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Pickup point not found');

    const nextLat = dto.latitude !== undefined ? dto.latitude : existing.latitude;
    const nextLng = dto.longitude !== undefined ? dto.longitude : existing.longitude;
    const errors: ValidationFieldError[] = [];
    assertCoordinatesPair(errors, nextLat, nextLng);
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    const nameEn = dto.nameEn ?? dto.name;
    const nameAr = dto.nameAr ?? dto.name;
    const descriptionEn = dto.descriptionEn !== undefined ? dto.descriptionEn : dto.description;
    const descriptionAr = dto.descriptionAr !== undefined ? dto.descriptionAr : dto.description;

    const updated = await this.prisma.pickupPoint.update({
      where: { id },
      data: {
        ...(nameEn !== undefined ? { nameEn } : {}),
        ...(nameAr !== undefined ? { nameAr } : {}),
        ...(descriptionEn !== undefined ? { descriptionEn } : {}),
        ...(descriptionAr !== undefined ? { descriptionAr } : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.area !== undefined ? { area: dto.area } : {}),
        ...(dto.fullAddress !== undefined ? { fullAddress: dto.fullAddress } : {}),
        ...(dto.latitude !== undefined ? { latitude: dto.latitude } : {}),
        ...(dto.longitude !== undefined ? { longitude: dto.longitude } : {}),
        ...(dto.contactPhone !== undefined ? { contactPhone: dto.contactPhone } : {}),
        ...(dto.fee !== undefined ? { fee: dto.fee === null ? null : round2(dto.fee) } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    await this.invalidateCache();
    const pickupSetting = await this.getSettingOrFallback(DeliveryMethod.PICKUP_POINT, this.prisma);
    return this.toAdminPickupPoint(updated, pickupSetting.fee);
  }

  adminSetPickupPointStatus(id: string, isActive: boolean) {
    return this.adminUpdatePickupPoint(id, { isActive });
  }

  adminSetPickupPointFee(id: string, fee: string | null) {
    return this.adminUpdatePickupPoint(id, { fee });
  }

  async adminDeletePickupPoint(id: string) {
    const existing = await this.prisma.pickupPoint.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Pickup point not found');

    const ordersCount = await this.prisma.order.count({ where: { pickupPointId: id } });
    if (ordersCount === 0) {
      await this.prisma.pickupPoint.delete({ where: { id } });
    } else {
      await this.prisma.pickupPoint.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    }
    await this.invalidateCache();
    return { id, deleted: true, permanent: ordersCount === 0 };
  }
}

