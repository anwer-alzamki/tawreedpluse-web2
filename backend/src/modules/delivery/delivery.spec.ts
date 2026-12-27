/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DeliveryMethod, Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AUDIENCE_KEY, IS_PUBLIC_KEY, PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { ChangeOrderPickupPointDto, CreateOrderDto } from '../orders/dto/order.dto';
import { CustomerOrdersController, DeliveryCheckoutController } from '../orders/orders.controller';
import { AdminDeliverySettingsController, AdminPickupPointsController, DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import {
  CreatePickupPointDto,
  DeliveryDetailsDto,
  DeliveryMethodFeeDto,
  PickupPointFeeDto,
  UpdatePickupPointDto,
  ValidateDeliveryDto,
} from './dto/delivery.dto';

const D = (v: string | number) => new Prisma.Decimal(v);

async function errorsOf(cls: any, body: Record<string, unknown>) {
  const dto = plainToInstance(cls, body);
  return {
    dto,
    errors: (await validate(dto as object)).map((e) => e.property),
  };
}

function makeDeliveryService(overrides: {
  settings?: any[];
  pickupPoints?: any[];
  addresses?: any[];
  store?: Record<string, unknown>;
} = {}) {
  const settingsRows = overrides.settings ?? [
    {
      id: 'ds-home',
      method: DeliveryMethod.HOME_DELIVERY,
      nameEn: 'Home Delivery',
      nameAr: 'توصيل للمنزل',
      descriptionEn: 'Home',
      descriptionAr: 'منزل',
      fee: D('1500.00'),
      isEnabled: true,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'ds-pickup',
      method: DeliveryMethod.PICKUP_POINT,
      nameEn: 'Pickup Point',
      nameAr: 'نقطة استلام',
      descriptionEn: 'Pickup',
      descriptionAr: 'استلام',
      fee: D('400.00'),
      isEnabled: true,
      sortOrder: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'ds-custom',
      method: DeliveryMethod.CUSTOM_LOCATION,
      nameEn: 'Custom Location',
      nameAr: 'موقع مخصص',
      descriptionEn: 'Custom',
      descriptionAr: 'مخصص',
      fee: D('2200.00'),
      isEnabled: true,
      sortOrder: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const pickupRows = overrides.pickupPoints ?? [
    {
      id: '11111111-1111-4111-8111-111111111111',
      nameEn: 'Hadda Hub',
      nameAr: 'فرع حدة',
      descriptionEn: 'Main branch',
      descriptionAr: 'الفرع الرئيسي',
      city: 'Sanaa',
      area: 'Hadda',
      fullAddress: 'Hadda Street, Bldg 10',
      latitude: 15.326711,
      longitude: 44.191234,
      contactPhone: '+967771111111',
      fee: null,
      isActive: true,
      sortOrder: 0,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      nameEn: 'Crater Hub',
      nameAr: 'فرع كريتر',
      descriptionEn: 'Aden hub',
      descriptionAr: 'فرع عدن',
      city: 'Aden',
      area: 'Crater',
      fullAddress: 'Queen Arwa Rd',
      latitude: 12.7794,
      longitude: 45.0367,
      contactPhone: '+967772222222',
      fee: D('750.00'),
      isActive: true,
      sortOrder: 1,
      deletedAt: null,
      createdAt: new Date(),
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      nameEn: 'Inactive Hub',
      nameAr: 'فرع معطل',
      descriptionEn: null,
      descriptionAr: null,
      city: 'Sanaa',
      area: 'Sabeen',
      fullAddress: 'Sabeen Rd',
      latitude: null,
      longitude: null,
      contactPhone: '+967773333333',
      fee: null,
      isActive: false,
      sortOrder: 2,
      deletedAt: null,
      createdAt: new Date(),
    },
  ];
  const addressRows = overrides.addresses ?? [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      customerId: 'cust-1',
      title: 'Home',
      recipientName: 'Amina Ali',
      phone: '+967770000001',
      country: 'YE',
      city: 'Sanaa',
      district: null,
      street: 'Zubairy St',
      buildingNo: null,
      postalCode: null,
      notes: null,
      isDefault: true,
      deletedAt: null,
    },
  ];

  const prisma: Record<string, any> = {
    deliverySettings: {
      findMany: jest.fn(async () => settingsRows),
      findUnique: jest.fn(async ({ where: { method } }: any) => settingsRows.find((s) => s.method === method) ?? null),
      upsert: jest.fn(async ({ create }: any) => create),
      update: jest.fn(async ({ where: { method }, data }: any) => {
        const idx = settingsRows.findIndex((s) => s.method === method);
        settingsRows[idx] = { ...settingsRows[idx], ...data };
        return settingsRows[idx];
      }),
    },
    pickupPoint: {
      findMany: jest.fn(async ({ where }: any) =>
        pickupRows.filter((p) => {
          if (where.deletedAt === null && p.deletedAt !== null) return false;
          if (where.isActive !== undefined && p.isActive !== where.isActive) return false;
          if (where.city?.equals && p.city.toLowerCase() !== where.city.equals.toLowerCase()) return false;
          if (where.area?.equals && p.area.toLowerCase() !== where.area.equals.toLowerCase()) return false;
          return true;
        }),
      ),
      count: jest.fn(async () => pickupRows.length),
      findFirst: jest.fn(async ({ where }: any) =>
        pickupRows.find(
          (p) =>
            p.id === where.id &&
            (where.deletedAt !== null || p.deletedAt === null) &&
            (where.isActive === undefined || p.isActive === where.isActive),
        ) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => ({ id: 'new-pp', createdAt: new Date(), updatedAt: new Date(), deletedAt: null, ...data })),
      update: jest.fn(async ({ where: { id }, data }: any) => {
        const idx = pickupRows.findIndex((p) => p.id === id);
        pickupRows[idx] = { ...pickupRows[idx], ...data };
        return pickupRows[idx];
      }),
      delete: jest.fn(async ({ where: { id } }: any) => ({ id })),
    },
    customerAddress: {
      findFirst: jest.fn(async ({ where }: any) =>
        addressRows.find((a) => a.id === where.id && a.customerId === where.customerId && a.deletedAt === null) ?? null,
      ),
    },
    order: {
      count: jest.fn(async () => 0),
    },
    $transaction: jest.fn(async (ops: any) => (Array.isArray(ops) ? Promise.all(ops) : ops(prisma))),
  };

  const cache = {
    wrap: jest.fn((_k: string, _ttl: number, fn: () => unknown) => fn()),
    delByPrefix: jest.fn(async () => undefined),
  };

  const storeState = {
    storeNameEn: 'SHELY',
    storeNameAr: 'شيلي',
    currency: 'YER',
    taxRatePercent: 5,
    vatNumber: null,
    commercialRegistration: null,
    defaultShippingFee: '1500.00',
    freeShippingThreshold: null,
    maxQuantityPerItem: 20,
    addressEn: null,
    addressAr: null,
    logoUrl: null,
    yerAmountsConfirmed: true,
    ...overrides.store,
  };
  const settings = {
    getStore: jest.fn(async () => storeState),
    set: jest.fn(async (_key: string, value: Record<string, unknown>) => {
      Object.assign(storeState, value);
      return { key: 'STORE', value: storeState };
    }),
  };

  return {
    service: new DeliveryService(prisma as any, cache as any, settings as any),
    prisma,
    cache,
    settings,
    settingsRows,
    pickupRows,
  };
}

describe('Delivery DTO validation', () => {
  const pipe = createValidationPipe();

  it('CreatePickupPointDto accepts bilingual names or fallback name, optional coordinates & fee', async () => {
    const base = {
      nameEn: 'Sanaa Mall',
      nameAr: 'مول صنعاء',
      city: 'Sanaa',
      area: 'Hadda',
      fullAddress: 'Hadda St 12',
      contactPhone: '+967771234567',
    };
    expect((await errorsOf(CreatePickupPointDto, base)).errors).toEqual([]);
    expect((await errorsOf(CreatePickupPointDto, { name: 'Single Name', city: 'Aden', area: 'Crater', fullAddress: 'Main Rd', contactPhone: '771234567' })).errors).toEqual([]);
    expect((await errorsOf(CreatePickupPointDto, { ...base, fee: '500.00', latitude: 15.3694, longitude: 44.191 })).errors).toEqual([]);
    expect((await errorsOf(CreatePickupPointDto, { ...base, fee: null, latitude: null, longitude: null })).errors).toEqual([]);
  });

  it('CreatePickupPointDto rejects missing names, invalid phone, negative fee, and invalid coordinates', async () => {
    const valid = {
      nameEn: 'Branch',
      nameAr: 'فرع',
      city: 'Sanaa',
      area: 'Hadda',
      fullAddress: 'Hadda St 12',
      contactPhone: '+967771234567',
    };
    expect((await errorsOf(CreatePickupPointDto, { ...valid, nameEn: undefined, nameAr: undefined })).errors).toEqual(
      expect.arrayContaining(['nameEn', 'nameAr']),
    );
    expect((await errorsOf(CreatePickupPointDto, { ...valid, contactPhone: 'bad-phone' })).errors).toContain('contactPhone');
    expect((await errorsOf(CreatePickupPointDto, { ...valid, fee: '-10' })).errors).toContain('fee');
    expect((await errorsOf(CreatePickupPointDto, { ...valid, latitude: 95 })).errors).toContain('latitude');
    expect((await errorsOf(CreatePickupPointDto, { ...valid, longitude: -181 })).errors).toContain('longitude');
  });

  it('does not coerce empty string coordinates into 0', async () => {
    const { dto, errors } = await errorsOf(DeliveryDetailsDto, {
      city: 'Sanaa',
      latitude: '',
      longitude: '',
    });
    expect(errors).toEqual([]);
    expect((dto as DeliveryDetailsDto).latitude).toBeUndefined();
    expect((dto as DeliveryDetailsDto).longitude).toBeUndefined();
    expect((await errorsOf(DeliveryDetailsDto, { latitude: 'abc' })).errors).toContain('latitude');
  });

  it('UpdatePickupPointDto allows partial updates without requiring nameEn/nameAr', async () => {
    expect((await errorsOf(UpdatePickupPointDto, { city: 'Taiz' })).errors).toEqual([]);
    expect((await errorsOf(UpdatePickupPointDto, { fee: null, isActive: false })).errors).toEqual([]);
  });

  it('PickupPointFeeDto allows null (clear fee) and non-negative money, rejects missing or negative', async () => {
    expect((await errorsOf(PickupPointFeeDto, { fee: null })).errors).toEqual([]);
    expect((await errorsOf(PickupPointFeeDto, { fee: '350.50' })).errors).toEqual([]);
    expect((await errorsOf(PickupPointFeeDto, {})).errors).toContain('fee');
    expect((await errorsOf(PickupPointFeeDto, { fee: '-1' })).errors).toContain('fee');
    expect((await errorsOf(DeliveryMethodFeeDto, { fee: '0' })).errors).toEqual([]);
  });

  it('ValidationPipe forbids client-supplied fee/price overrides on checkout and delivery validation', async () => {
    await expect(
      pipe.transform({ deliveryMethod: 'HOME_DELIVERY', deliveryFee: '0.00' }, { type: 'body', metatype: CreateOrderDto }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      pipe.transform({ deliveryMethod: 'PICKUP_POINT', shippingFee: '0.00' }, { type: 'body', metatype: ValidateDeliveryDto }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      pipe.transform({ pickupPointId: 'not-a-uuid' }, { type: 'body', metatype: ChangeOrderPickupPointDto }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('Delivery RBAC & auth decorators', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);
  type Ctor = { prototype: object; name: string };
  const handler = (ctrl: Ctor, name: string) => (ctrl.prototype as Record<string, () => unknown>)[name];
  const meta = <T>(key: string, ctrl: Ctor, name: string) => reflector.getAllAndOverride<T>(key, [handler(ctrl, name), ctrl as never]);
  const ctx = (ctrl: Ctor, name: string, user: unknown): ExecutionContext =>
    ({
      getHandler: () => handler(ctrl, name),
      getClass: () => ctrl,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;

  const admin = (permissions: string[]) => ({ type: 'admin', id: 'u1', permissions, isSuperAdmin: false });
  const customer = { type: 'customer', id: 'c1' };

  it('guards admin delivery settings and pickup points behind admin audience + delivery:* permissions', () => {
    const settingsPerms: Record<string, string[]> = {
      list: ['delivery:view'],
      get: ['delivery:view'],
      update: ['delivery:update'],
      setStatus: ['delivery:update'],
      setFee: ['delivery:update'],
    };
    for (const [m, perms] of Object.entries(settingsPerms)) {
      expect(meta(AUDIENCE_KEY, AdminDeliverySettingsController, m)).toBe('admin');
      expect(meta(IS_PUBLIC_KEY, AdminDeliverySettingsController, m)).toBeUndefined();
      expect(meta(PERMISSIONS_KEY, AdminDeliverySettingsController, m)).toEqual(perms);
    }

    const pointPerms: Record<string, string[]> = {
      list: ['delivery:view'],
      get: ['delivery:view'],
      create: ['delivery:create'],
      update: ['delivery:update'],
      setStatus: ['delivery:update'],
      setFee: ['delivery:update'],
      remove: ['delivery:delete'],
    };
    for (const [m, perms] of Object.entries(pointPerms)) {
      expect(meta(AUDIENCE_KEY, AdminPickupPointsController, m)).toBe('admin');
      expect(meta(PERMISSIONS_KEY, AdminPickupPointsController, m)).toEqual(perms);
    }

    expect(() => guard.canActivate(ctx(AdminPickupPointsController, 'create', customer))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx(AdminDeliverySettingsController, 'setFee', admin(['delivery:view'])))).toThrow(/delivery:update/);
    expect(guard.canActivate(ctx(AdminDeliverySettingsController, 'setFee', admin(['delivery:update'])))).toBe(true);
    expect(guard.canActivate(ctx(AdminPickupPointsController, 'remove', { ...admin([]), isSuperAdmin: true }))).toBe(true);
  });

  it('keeps public read routes @Public() and checkout/order routes customer-authenticated', () => {
    for (const m of ['methods', 'pickupPoints', 'pickupPoint']) {
      expect(meta(AUDIENCE_KEY, DeliveryController, m)).toBe('customer');
      expect(meta(IS_PUBLIC_KEY, DeliveryController, m)).toBe(true);
    }
    expect(meta(AUDIENCE_KEY, DeliveryCheckoutController, 'validate')).toBe('customer');
    expect(meta(IS_PUBLIC_KEY, DeliveryCheckoutController, 'validate')).toBeUndefined();
    expect(meta(AUDIENCE_KEY, CustomerOrdersController, 'changePickupPoint')).toBe('customer');
    expect(meta(IS_PUBLIC_KEY, CustomerOrdersController, 'changePickupPoint')).toBeUndefined();
  });
});

describe('DeliveryService logic', () => {
  it('returns only enabled delivery methods with YER fees', async () => {
    const { service, settingsRows } = makeDeliveryService();
    settingsRows[2].isEnabled = false;
    const list = await service.listEnabledMethods('en');
    expect(list.map((m) => [m.method, m.fee, m.currency])).toEqual([
      ['HOME_DELIVERY', '1500.00', 'YER'],
      ['PICKUP_POINT', '400.00', 'YER'],
    ]);
  });

  it('lists only active pickup points with city/area filters and hides inactive point details', async () => {
    const { service } = makeDeliveryService();
    const res = await service.listPublicPickupPoints({ city: 'sanaa', area: 'hadda', page: 1, limit: 20 }, 'ar');
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({
      name: 'فرع حدة',
      deliveryFee: '400.00',
      usesIndividualFee: false,
      currency: 'YER',
    });

    await expect(service.getPublicPickupPoint('33333333-3333-4333-8333-333333333333', 'en')).rejects.toThrow(NotFoundException);
  });

  it('validates HOME_DELIVERY required fields when selected explicitly, while keeping legacy addressId compatible', async () => {
    const { service } = makeDeliveryService();

    // Legacy checkout with saved address lacking district/buildingNo/notes still resolves cleanly
    const legacy = await service.resolveDeliverySelection('cust-1', { addressId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    expect(legacy.deliveryMethod).toBe(DeliveryMethod.HOME_DELIVERY);
    expect(legacy.legacyAddressMode).toBe(true);
    expect(legacy.deliveryFee.toFixed(2)).toBe('1500.00');

    // Explicit HOME_DELIVERY rejects missing required fields
    await expect(
      service.resolveDeliverySelection('cust-1', {
        deliveryMethod: DeliveryMethod.HOME_DELIVERY,
        deliveryDetails: { city: 'Sanaa', street: 'Hadda St' },
      }),
    ).rejects.toThrow(BadRequestException);

    // Explicit HOME_DELIVERY succeeds with all 6 required fields
    const ok = await service.resolveDeliverySelection('cust-1', {
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      deliveryDetails: {
        city: 'Sanaa',
        area: 'Hadda',
        street: 'Iran Street',
        buildingDetails: 'Building 4, Apt 2',
        contactPhone: '+967771234567',
        instructions: 'Call upon arrival',
      },
    });
    expect(ok.deliveryFee.toFixed(2)).toBe('1500.00');
    expect(ok.deliveryDetails).toMatchObject({
      city: 'Sanaa',
      area: 'Hadda',
      street: 'Iran Street',
      buildingDetails: 'Building 4, Apt 2',
      contactPhone: '+967771234567',
      instructions: 'Call upon arrival',
    });
  });

  it('validates PICKUP_POINT, supports individual point fees vs method fallback, and rejects inactive/unknown points', async () => {
    const { service } = makeDeliveryService();

    const p1 = await service.resolveDeliverySelection('cust-1', {
      deliveryMethod: DeliveryMethod.PICKUP_POINT,
      pickupPointId: '11111111-1111-4111-8111-111111111111',
    });
    expect(p1.deliveryFee.toFixed(2)).toBe('400.00'); // method default

    const p2 = await service.resolveDeliverySelection('cust-1', {
      deliveryMethod: DeliveryMethod.PICKUP_POINT,
      pickupPointId: '22222222-2222-4222-8222-222222222222',
    });
    expect(p2.deliveryFee.toFixed(2)).toBe('750.00'); // individual override

    await expect(
      service.resolveDeliverySelection('cust-1', {
        deliveryMethod: DeliveryMethod.PICKUP_POINT,
        pickupPointId: '33333333-3333-4333-8333-333333333333',
      }),
    ).rejects.toThrow(/inactive/i);

    await expect(
      service.resolveDeliverySelection('cust-1', {
        deliveryMethod: DeliveryMethod.PICKUP_POINT,
        pickupPointId: '99999999-9999-4999-8999-999999999999',
      }),
    ).rejects.toThrow(/not found/i);
  });

  it('validates CUSTOM_LOCATION required & optional fields including coordinate pairs', async () => {
    const { service } = makeDeliveryService();

    // Without optional fields
    const minimal = await service.resolveDeliverySelection('cust-1', {
      deliveryMethod: DeliveryMethod.CUSTOM_LOCATION,
      deliveryDetails: {
        city: 'Aden',
        area: 'Mansoora',
        locationName: 'Aden Mall Gate 2',
        addressDescription: 'Near main parking entrance',
        contactPhone: '+967775551111',
      },
    });
    expect(minimal.deliveryFee.toFixed(2)).toBe('2200.00');
    expect(minimal.deliveryDetails).toMatchObject({
      locationName: 'Aden Mall Gate 2',
      latitude: null,
      longitude: null,
      landmark: null,
      instructions: null,
    });

    // With optional fields
    const full = await service.resolveDeliverySelection('cust-1', {
      deliveryMethod: DeliveryMethod.CUSTOM_LOCATION,
      deliveryDetails: {
        city: 'Aden',
        area: 'Mansoora',
        locationName: 'Aden Mall Gate 2',
        addressDescription: 'Near main parking entrance',
        latitude: 12.845612,
        longitude: 44.991234,
        landmark: 'Next to fountain',
        additionalInstructions: 'White car waiting',
        contactPhone: '+967775551111',
      },
    });
    expect(full.deliveryDetails).toMatchObject({
      latitude: 12.845612,
      longitude: 44.991234,
      landmark: 'Next to fountain',
      instructions: 'White car waiting',
    });

    // Unpaired latitude without longitude
    await expect(
      service.resolveDeliverySelection('cust-1', {
        deliveryMethod: DeliveryMethod.CUSTOM_LOCATION,
        deliveryDetails: {
          city: 'Aden',
          area: 'Mansoora',
          locationName: 'Gate',
          addressDescription: 'Main gate',
          latitude: 12.84,
          contactPhone: '+967775551111',
        },
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects disabled delivery methods and syncs HOME_DELIVERY fee to STORE.defaultShippingFee', async () => {
    const { service, settings } = makeDeliveryService();
    await service.adminSetSettingStatus(DeliveryMethod.CUSTOM_LOCATION, false);
    await expect(
      service.resolveDeliverySelection('cust-1', {
        deliveryMethod: DeliveryMethod.CUSTOM_LOCATION,
        deliveryDetails: {
          city: 'Aden',
          area: 'Crater',
          locationName: 'Port',
          addressDescription: 'Gate 1',
          contactPhone: '+967775551111',
        },
      }),
    ).rejects.toThrow(/disabled/i);

    await service.adminSetSettingFee(DeliveryMethod.HOME_DELIVERY, '1800.00');
    expect(settings.set).toHaveBeenCalledWith('STORE', expect.objectContaining({ defaultShippingFee: '1800.00' }));
  });
});
