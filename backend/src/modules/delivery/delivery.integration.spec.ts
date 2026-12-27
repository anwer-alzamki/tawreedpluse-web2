/* eslint-disable @typescript-eslint/no-explicit-any */
import '../../database/decimal-json';
import { Global, Logger, Module, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Currency, DeliveryMethod, DiscountType, OrderStatus, PaymentMethod, PaymentStatus, Prisma, StockState } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { CacheService } from '../../common/cache/cache.service';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { AuthGuard } from '../../common/guards/auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { JWT_AUDIENCE } from '../../common/types/principal';
import configuration from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { SettingsService, type StoreSettings } from '../app-content/settings.service';
import { AccessControlService } from '../auth/access-control.service';
import { CouponsService } from '../coupons/coupons.service';
import { ExchangeRateService } from '../currency/exchange-rate.service';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AdminOrdersController, CustomerOrdersController, DeliveryCheckoutController } from '../orders/orders.controller';
import { OrdersService } from '../orders/orders.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { AdminDeliverySettingsController, AdminPickupPointsController, DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';

const D = (v: string | number) => new Prisma.Decimal(v);
const JWT_SECRET = 'delivery-integration-secret';

const IDS = {
  customer: '11111111-1111-4111-8111-111111111111',
  otherCustomer: '22222222-2222-4222-8222-222222222222',
  admin: '33333333-3333-4333-8333-333333333333',
  viewer: '44444444-4444-4444-8444-444444444444',
  address: '55555555-5555-4555-8555-555555555555',
  product: '66666666-6666-4666-8666-666666666666',
  ppActive1: '77777777-7777-4777-8777-777777777771',
  ppActive2: '77777777-7777-4777-8777-777777777772',
  ppInactive: '77777777-7777-4777-8777-777777777773',
};

function createStatefulMockDb() {
  const store: StoreSettings = {
    storeNameEn: 'SHELY Beauty',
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
  };

  const deliverySettings = [
    {
      id: 'ds-1',
      method: DeliveryMethod.HOME_DELIVERY,
      nameEn: 'Home Delivery',
      nameAr: 'توصيل للمنزل',
      descriptionEn: 'Deliver directly to your home address',
      descriptionAr: 'التوصيل مباشرة إلى عنوان منزلك',
      fee: D('1500.00'),
      isEnabled: true,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'ds-2',
      method: DeliveryMethod.PICKUP_POINT,
      nameEn: 'Pickup Point',
      nameAr: 'نقطة استلام',
      descriptionEn: 'Collect your order from an active pickup point',
      descriptionAr: 'استلم طلبك من نقطة استلام',
      fee: D('400.00'),
      isEnabled: true,
      sortOrder: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'ds-3',
      method: DeliveryMethod.CUSTOM_LOCATION,
      nameEn: 'Custom Location',
      nameAr: 'موقع مخصص',
      descriptionEn: 'Deliver to a custom meeting location',
      descriptionAr: 'التوصيل إلى موقع مخصص',
      fee: D('2200.00'),
      isEnabled: true,
      sortOrder: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const pickupPoints: any[] = [
    {
      id: IDS.ppActive1,
      nameEn: 'Hadda Center',
      nameAr: 'مركز حدة',
      descriptionEn: 'Open 9am-9pm',
      descriptionAr: 'مفتوح 9 صباحاً - 9 مساءً',
      city: 'Sanaa',
      area: 'Hadda',
      fullAddress: 'Hadda St, Near Plaza',
      latitude: 15.325412,
      longitude: 44.191523,
      contactPhone: '+967771110001',
      fee: null,
      isActive: true,
      sortOrder: 0,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: IDS.ppActive2,
      nameEn: 'Crater Express',
      nameAr: 'نقطة كريتر',
      descriptionEn: 'Express counter',
      descriptionAr: 'نقطة استلام سريعة',
      city: 'Aden',
      area: 'Crater',
      fullAddress: 'Queen Arwa St, Bldg 8',
      latitude: 12.779411,
      longitude: 45.036712,
      contactPhone: '+967771110002',
      fee: D('750.00'),
      isActive: true,
      sortOrder: 1,
      deletedAt: null,
      createdAt: new Date(),
    },
    {
      id: IDS.ppInactive,
      nameEn: 'Closed Point',
      nameAr: 'نقطة مغلقة',
      descriptionEn: null,
      descriptionAr: null,
      city: 'Sanaa',
      area: 'Tahrir',
      fullAddress: 'Tahrir Sq',
      latitude: null,
      longitude: null,
      contactPhone: '+967771110003',
      fee: null,
      isActive: false,
      sortOrder: 2,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const addresses = [
    {
      id: IDS.address,
      customerId: IDS.customer,
      title: 'Home',
      recipientName: 'Layla',
      phone: '+967770001122',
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

  const products = [
    {
      id: IDS.product,
      sku: 'SHL-LIP-YER',
      slug: 'matte-lipstick',
      nameEn: 'Matte Lipstick',
      nameAr: 'أحمر شفاه',
      currency: Currency.YER,
      purchasePrice: D('3000.00'),
      sellingPrice: D('5000.00'),
      discountPrice: null,
      purchasePriceYER: D('3000.00'),
      sellingPriceYER: D('5000.00'),
      discountPriceYER: null,
      stockQuantity: 100,
      reservedQuantity: 0,
      status: 'ACTIVE',
      deletedAt: null,
      category: { isActive: true },
      variants: [],
      images: [{ url: '/images/products/lipstick/lipstick-01.png' }],
    },
  ];

  const cartItems = [{ id: 'cart-1', customerId: IDS.customer, productId: IDS.product, variantId: null, quantity: 2 }];

  const coupons = [
    {
      id: 'coupon-1',
      code: 'SAVE1000',
      descriptionEn: '1000 YER off',
      descriptionAr: 'خصم 1000 ريال',
      discountType: DiscountType.FIXED,
      discountValue: D('1000.00'),
      minOrderAmount: D('2000.00'),
      maxDiscount: null,
      usageLimit: 100,
      usedCount: 0,
      perCustomerLimit: 10,
      startDate: new Date(Date.now() - 86_400_000),
      endDate: new Date(Date.now() + 86_400_000),
      isActive: true,
      deletedAt: null,
    },
  ];
  const couponUsages: any[] = [];
  const orders: any[] = [];
  const orderHistory: any[] = [];

  const filterPickup = (where: any) =>
    pickupPoints.filter((p) => {
      if (where?.id && p.id !== where.id) return false;
      if (where?.deletedAt === null && p.deletedAt !== null) return false;
      if (where?.isActive !== undefined && p.isActive !== where.isActive) return false;
      if (where?.city?.equals && p.city.toLowerCase() !== where.city.equals.toLowerCase()) return false;
      if (where?.area?.equals && p.area.toLowerCase() !== where.area.equals.toLowerCase()) return false;
      return true;
    });

  const db: any = {
    deliverySettings: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        deliverySettings
          .filter((d) => (where?.isEnabled === undefined ? true : d.isEnabled === where.isEnabled))
          .sort((a, b) => a.sortOrder - b.sortOrder),
      ),
      findUnique: jest.fn(async ({ where: { method } }: any) => deliverySettings.find((d) => d.method === method) ?? null),
      upsert: jest.fn(async ({ create }: any) => create),
      update: jest.fn(async ({ where: { method }, data }: any) => {
        const idx = deliverySettings.findIndex((d) => d.method === method);
        deliverySettings[idx] = { ...deliverySettings[idx], ...data, updatedAt: new Date() };
        return deliverySettings[idx];
      }),
    },
    pickupPoint: {
      findMany: jest.fn(async ({ where, skip = 0, take = 20 }: any = {}) => filterPickup(where).slice(skip, skip + take)),
      count: jest.fn(async ({ where }: any = {}) => filterPickup(where).length),
      findFirst: jest.fn(async ({ where }: any) => filterPickup(where)[0] ?? null),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), deletedAt: null, ...data };
        pickupPoints.push(row);
        return row;
      }),
      update: jest.fn(async ({ where: { id }, data }: any) => {
        const idx = pickupPoints.findIndex((p) => p.id === id);
        pickupPoints[idx] = { ...pickupPoints[idx], ...data, updatedAt: new Date() };
        return pickupPoints[idx];
      }),
      delete: jest.fn(async ({ where: { id } }: any) => {
        const idx = pickupPoints.findIndex((p) => p.id === id);
        const [removed] = pickupPoints.splice(idx, 1);
        return removed;
      }),
    },
    customerAddress: {
      findFirst: jest.fn(async ({ where }: any) =>
        addresses.find((a) => a.id === where.id && a.customerId === where.customerId && a.deletedAt === null) ?? null,
      ),
    },
    cartItem: {
      findMany: jest.fn(async ({ where }: any) => cartItems.filter((c) => c.customerId === where.customerId)),
      deleteMany: jest.fn(async ({ where }: any) => {
        for (let i = cartItems.length - 1; i >= 0; i--) {
          if (cartItems[i].customerId === where.customerId) cartItems.splice(i, 1);
        }
      }),
    },
    product: {
      findMany: jest.fn(async ({ where }: any) => {
        const ids: string[] = where?.id?.in ?? [];
        return products.filter((p) => ids.includes(p.id));
      }),
    },
    coupon: {
      findFirst: jest.fn(async ({ where }: any) => coupons.find((c) => c.code === where.code && c.deletedAt === null) ?? null),
      update: jest.fn(async ({ where: { id }, data }: any) => {
        const c = coupons.find((x) => x.id === id)!;
        if (data.usedCount?.increment) c.usedCount += data.usedCount.increment;
        return c;
      }),
    },
    couponUsage: {
      count: jest.fn(async ({ where }: any) => couponUsages.filter((u) => u.couponId === where.couponId && u.customerId === where.customerId).length),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), usedAt: new Date(), ...data };
        couponUsages.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: any) => couponUsages.find((u) => u.orderId === where.orderId) ?? null),
      delete: jest.fn(async ({ where }: any) => {
        const idx = couponUsages.findIndex((u) => u.id === where.id);
        if (idx >= 0) couponUsages.splice(idx, 1);
      }),
    },
    customer: {
      update: jest.fn(async () => ({})),
    },
    order: {
      findUnique: jest.fn(async ({ where }: any) => {
        const o = orders.find((x) => (where.id ? x.id === where.id : x.orderNumber === where.orderNumber)) ?? null;
        if (!o) return null;
        return {
          ...o,
          pickupPoint: o.pickupPointId ? pickupPoints.find((p) => p.id === o.pickupPointId) ?? null : null,
          customer: { id: o.customerId, fullName: 'Layla', phone: '+967770001122', email: null, city: 'Sanaa' },
          payments: [],
          statusHistory: orderHistory.filter((h) => h.orderId === o.id),
          couponUsage: null,
        };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const o = orders.find((x) => x.id === where.id && (!where.customerId || x.customerId === where.customerId)) ?? null;
        if (!o) return null;
        return {
          ...o,
          pickupPoint: o.pickupPointId ? pickupPoints.find((p) => p.id === o.pickupPointId) ?? null : null,
          statusHistory: orderHistory.filter((h) => h.orderId === o.id).map((h) => ({ toStatus: h.toStatus, createdAt: h.createdAt })),
        };
      }),
      findMany: jest.fn(async ({ where }: any = {}) =>
        orders
          .filter((o) => (!where?.customerId || o.customerId === where.customerId) && (!where?.deliveryMethod || o.deliveryMethod === where.deliveryMethod))
          .map((o) => ({
            ...o,
            pickupPoint: o.pickupPointId ? pickupPoints.find((p) => p.id === o.pickupPointId) ?? null : null,
            customer: { id: o.customerId, fullName: 'Layla', phone: '+967770001122', email: null },
            _count: { items: o.items.length },
          })),
      ),
      count: jest.fn(async ({ where }: any = {}) => {
        if (where?.pickupPointId) return orders.filter((o) => o.pickupPointId === where.pickupPointId).length;
        return orders.filter((o) => (!where?.customerId || o.customerId === where.customerId) && (!where?.deliveryMethod || o.deliveryMethod === where.deliveryMethod)).length;
      }),
      create: jest.fn(async ({ data }: any) => {
        const id = randomUUID();
        const items = (data.items?.create ?? []).map((l: any) => ({ id: randomUUID(), orderId: id, ...l }));
        const row = {
          id,
          orderNumber: data.orderNumber,
          customerId: data.customerId,
          status: data.status ?? OrderStatus.PENDING,
          stockState: data.stockState ?? StockState.RESERVED,
          deliveryMethod: data.deliveryMethod,
          pickupPointId: data.pickupPointId ?? null,
          subtotal: data.subtotal,
          discountAmount: data.discountAmount ?? D(0),
          shippingFee: data.shippingFee ?? D(0),
          deliveryFeeSnapshot: data.deliveryFeeSnapshot ?? D(0),
          taxAmount: data.taxAmount ?? D(0),
          totalAmount: data.totalAmount,
          paidAmount: D(0),
          refundedAmount: D(0),
          currency: data.currency ?? 'YER',
          exchangeRate: data.exchangeRate ?? null,
          couponCode: data.couponCode ?? null,
          paymentMethod: data.paymentMethod ?? PaymentMethod.CASH_ON_DELIVERY,
          paymentMethodId: data.paymentMethodId ?? null,
          paymentFeeSnapshot: data.paymentFeeSnapshot ?? D(0),
          paymentMethodSnapshot: data.paymentMethodSnapshot ?? null,
          paymentStatus: data.paymentStatus ?? PaymentStatus.UNPAID,
          shippingAddress: data.shippingAddress,
          deliveryMethodSnapshot: data.deliveryMethodSnapshot ?? null,
          customerNotes: data.customerNotes ?? null,
          adminNotes: null,
          trackingNumber: null,
          cancellationReason: null,
          placedAt: new Date(),
          confirmedAt: null,
          shippedAt: null,
          deliveredAt: null,
          cancelledAt: null,
          returnedAt: null,
          updatedAt: new Date(),
          items,
        };
        orders.push(row);
        if (data.statusHistory?.create) {
          orderHistory.push({ id: randomUUID(), orderId: id, createdAt: new Date(), ...data.statusHistory.create });
        }
        return row;
      }),
      update: jest.fn(async ({ where: { id }, data }: any) => {
        const idx = orders.findIndex((o) => o.id === id);
        orders[idx] = { ...orders[idx], ...data, updatedAt: new Date() };
        return orders[idx];
      }),
    },
    orderItem: {
      findMany: jest.fn(async ({ where }: any) => orders.find((o) => o.id === where.orderId)?.items ?? []),
    },
    orderStatusHistory: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), ...data };
        orderHistory.push(row);
        return row;
      }),
    },
    paymentMethodConfig: {
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(async () => null),
      findUnique: jest.fn(async () => null),
      count: jest.fn(async () => 0),
    },
    $queryRaw: jest.fn(async () => []),
    $executeRaw: jest.fn(async () => 0),
    $transaction: jest.fn(async (ops: any) => (Array.isArray(ops) ? Promise.all(ops) : ops(db))),
  };

  return { db, store, deliverySettings, pickupPoints, cartItems, orders };
}

@Global()
@Module({
  providers: [CacheService],
  exports: [CacheService],
})
class TestInfraModule {}

describe('Three Delivery Methods HTTP API (integration)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let state: ReturnType<typeof createStatefulMockDb>;
  let customerToken: string;
  let otherCustomerToken: string;
  let adminToken: string;
  let viewerToken: string;

  const api = () => request(app.getHttpServer());
  const bearer = (t: string) => (r: request.Test) => r.set('Authorization', `Bearer ${t}`).set('Accept-Language', 'en');

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    state = createStatefulMockDb();

    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              ...configuration(),
              nodeEnv: 'test',
              jwt: { accessSecret: JWT_SECRET, accessTtl: '15m', refreshTtlDays: 30 },
            }),
          ],
        }),
        JwtModule.register({
          global: true,
          secret: JWT_SECRET,
          signOptions: { issuer: 'shely-api', algorithm: 'HS256' },
          verifyOptions: { issuer: 'shely-api', algorithms: ['HS256'] },
        }),
        TestInfraModule,
      ],
      controllers: [
        AdminDeliverySettingsController,
        AdminPickupPointsController,
        DeliveryController,
        AdminOrdersController,
        CustomerOrdersController,
        DeliveryCheckoutController,
      ],
      providers: [
        DeliveryService,
        PaymentMethodsService,
        OrdersService,
        CouponsService,
        { provide: PrismaService, useValue: state.db },
        {
          provide: SettingsService,
          useValue: {
            getStore: jest.fn(async () => state.store),
            set: jest.fn(async (_k: string, val: Record<string, unknown>) => {
              Object.assign(state.store, val);
              return { key: 'STORE', value: state.store };
            }),
          },
        },
        {
          provide: InventoryService,
          useValue: {
            transaction: jest.fn(async (fn: any) => fn(state.db)),
            reserve: jest.fn(async () => undefined),
            commitReservation: jest.fn(async () => undefined),
            release: jest.fn(async () => undefined),
            restock: jest.fn(async () => undefined),
          },
        },
        {
          provide: NotificationsService,
          useValue: { notifyAdmins: jest.fn(async () => undefined), notifyCustomer: jest.fn(async () => undefined) },
        },
        { provide: ExchangeRateService, useValue: { lockedRate: jest.fn(async () => D('140')) } },
        {
          provide: AccessControlService,
          useValue: {
            loadCustomer: async (id: string) => ({ type: 'customer', id, email: `${id}@shely.test`, fullName: 'Layla' }),
            loadAdmin: async (id: string) =>
              id === IDS.admin
                ? { type: 'admin', id, email: 'admin@shely.test', fullName: 'Admin', permissions: ['delivery:view', 'delivery:create', 'delivery:update', 'delivery:delete', 'orders:view', 'orders:update'], isSuperAdmin: false }
                : { type: 'admin', id, email: 'viewer@shely.test', fullName: 'Viewer', permissions: ['delivery:view', 'orders:view'], isSuperAdmin: false },
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();

    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    await app.init();
    await app.listen(0, '127.0.0.1');

    jwt = mod.get(JwtService);
    const sign = (sub: string, typ: 'customer' | 'admin') =>
      jwt.signAsync({ sub, typ, email: `${sub}@shely.test` }, { audience: JWT_AUDIENCE[typ], expiresIn: '15m' });
    customerToken = await sign(IDS.customer, 'customer');
    otherCustomerToken = await sign(IDS.otherCustomer, 'customer');
    adminToken = await sign(IDS.admin, 'admin');
    viewerToken = await sign(IDS.viewer, 'admin');
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  it('lists enabled delivery methods and active pickup points with city/area filtering', async () => {
    const methods = (await api().get('/api/v1/delivery/methods').set('Accept-Language', 'ar').expect(200)).body.data;
    expect(methods.map((m: any) => [m.method, m.fee, m.name, m.currency])).toEqual([
      ['HOME_DELIVERY', '1500.00', 'توصيل للمنزل', 'YER'],
      ['PICKUP_POINT', '400.00', 'نقطة استلام', 'YER'],
      ['CUSTOM_LOCATION', '2200.00', 'موقع مخصص', 'YER'],
    ]);

    const sanaaPoints = (await api().get('/api/v1/delivery/pickup-points?city=Sanaa').expect(200)).body.data;
    expect(sanaaPoints).toHaveLength(1);
    expect(sanaaPoints[0]).toMatchObject({ id: IDS.ppActive1, deliveryFee: '400.00', city: 'Sanaa', area: 'Hadda' });

    const adenPoints = (await api().get('/api/v1/delivery/pickup-points?city=Aden&area=Crater').expect(200)).body.data;
    expect(adenPoints).toHaveLength(1);
    expect(adenPoints[0]).toMatchObject({ id: IDS.ppActive2, deliveryFee: '750.00', usesIndividualFee: true });

    await api().get(`/api/v1/delivery/pickup-points/${IDS.ppActive1}`).expect(200);
    await api().get(`/api/v1/delivery/pickup-points/${IDS.ppInactive}`).expect(404);
    await api().get('/api/v1/delivery/pickup-points/not-a-uuid').expect(400);
  });

  it('validates checkout delivery details and computes server-side YER totals across all three methods', async () => {
    // Switching pickup point during checkout updates fee & total
    const first = (
      await bearer(customerToken)(api().post('/api/v1/delivery/validate'))
        .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: IDS.ppActive1, couponCode: 'SAVE1000' })
        .expect(200)
    ).body.data;
    // Subtotal: 2 * 5000 = 10000; discount: 1000; delivery: 400; tax 5% of (9000+400)=470; total = 9870
    expect(first).toMatchObject({
      valid: true,
      deliveryMethod: 'PICKUP_POINT',
      deliveryFee: '400.00',
      summary: { subtotal: '10000.00', discountAmount: '1000.00', deliveryFee: '400.00', taxAmount: '470.00', totalAmount: '9870.00', currency: 'YER' },
    });

    const switched = (
      await bearer(customerToken)(api().post('/api/v1/delivery/validate'))
        .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: IDS.ppActive2, couponCode: 'SAVE1000' })
        .expect(200)
    ).body.data;
    // Subtotal: 10000; discount: 1000; delivery: 750; tax 5% of 9750 = 487.50; total = 10237.50
    expect(switched).toMatchObject({
      valid: true,
      deliveryFee: '750.00',
      summary: { deliveryFee: '750.00', taxAmount: '487.50', totalAmount: '10237.50' },
    });

    // Rejects inactive pickup point, invalid pickupPointId, missing HOME_DELIVERY fields, and client fee tampering
    await bearer(customerToken)(api().post('/api/v1/delivery/validate'))
      .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: IDS.ppInactive })
      .expect(400);
    await bearer(customerToken)(api().post('/api/v1/delivery/validate'))
      .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: 'bad' })
      .expect(400);
    await bearer(customerToken)(api().post('/api/v1/delivery/validate'))
      .send({ deliveryMethod: 'HOME_DELIVERY', deliveryDetails: { city: 'Sanaa' } })
      .expect(400);
    await bearer(customerToken)(api().post('/api/v1/delivery/validate'))
      .send({ deliveryMethod: 'HOME_DELIVERY', deliveryFee: '0.00' })
      .expect(400);
  });

  it('places orders for HOME_DELIVERY, PICKUP_POINT, CUSTOM_LOCATION, and legacy addressId, preserving historical snapshots', async () => {
    const buyNow = [{ productId: IDS.product, quantity: 1 }]; // 5000 YER

    // 1. Legacy addressId checkout regression
    const legacyOrder = (
      await bearer(customerToken)(api().post('/api/v1/orders'))
        .send({ addressId: IDS.address, items: buyNow })
        .expect(201)
    ).body.data;
    expect(legacyOrder).toMatchObject({
      deliveryMethod: 'HOME_DELIVERY',
      pickupPointId: null,
      shippingFee: '1500.00',
      deliveryFeeSnapshot: '1500.00',
      taxAmount: '325.00',
      totalAmount: '6825.00',
    });

    // 2. Explicit HOME_DELIVERY
    const homeOrder = (
      await bearer(customerToken)(api().post('/api/v1/orders'))
        .send({
          deliveryMethod: 'HOME_DELIVERY',
          deliveryDetails: {
            city: 'Sanaa',
            area: 'Hadda',
            street: 'Iran Street',
            buildingDetails: 'Building 9, Floor 2',
            contactPhone: '+967771234567',
            instructions: 'Call 10 minutes before arrival',
          },
          items: buyNow,
        })
        .expect(201)
    ).body.data;
    expect(homeOrder).toMatchObject({
      deliveryMethod: 'HOME_DELIVERY',
      deliveryFeeSnapshot: '1500.00',
      deliveryDetails: {
        city: 'Sanaa',
        area: 'Hadda',
        street: 'Iran Street',
        buildingDetails: 'Building 9, Floor 2',
        contactPhone: '+967771234567',
        instructions: 'Call 10 minutes before arrival',
      },
    });

    // 3. CUSTOM_LOCATION (with optional coords, landmark, instructions)
    const customOrder = (
      await bearer(customerToken)(api().post('/api/v1/orders'))
        .send({
          deliveryMethod: 'CUSTOM_LOCATION',
          deliveryDetails: {
            city: 'Taiz',
            area: 'Jamal St',
            locationName: 'Al-Saeed Park Gate',
            addressDescription: 'South pedestrian gate',
            latitude: 13.5795,
            longitude: 44.0209,
            landmark: 'Opposite bookstore',
            instructions: 'White car',
            contactPhone: '+967779998887',
          },
          items: buyNow,
        })
        .expect(201)
    ).body.data;
    expect(customOrder).toMatchObject({
      deliveryMethod: 'CUSTOM_LOCATION',
      deliveryFeeSnapshot: '2200.00',
      totalAmount: '7560.00', // (5000 + 2200) * 1.05 = 7560.00
      deliveryDetails: { locationName: 'Al-Saeed Park Gate', latitude: 13.5795, longitude: 44.0209 },
    });

    // 4. PICKUP_POINT + change before confirmation + historical snapshot preservation
    const ppOrder = (
      await bearer(customerToken)(api().post('/api/v1/orders'))
        .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: IDS.ppActive1, items: buyNow })
        .expect(201)
    ).body.data;
    expect(ppOrder).toMatchObject({
      deliveryMethod: 'PICKUP_POINT',
      pickupPointId: IDS.ppActive1,
      deliveryFeeSnapshot: '400.00',
      totalAmount: '5670.00',
    });

    // Customer switches pickup point while PENDING
    const updatedOrder = (
      await bearer(customerToken)(api().patch(`/api/v1/orders/${ppOrder.id}/pickup-point`))
        .send({ pickupPointId: IDS.ppActive2 })
        .expect(200)
    ).body.data;
    expect(updatedOrder).toMatchObject({
      pickupPointId: IDS.ppActive2,
      deliveryFeeSnapshot: '750.00',
      shippingFee: '750.00',
      totalAmount: '6037.50',
      deliveryDetails: { nameEn: 'Crater Express', fullAddress: 'Queen Arwa St, Bldg 8' },
    });

    // Another customer cannot modify this order
    await bearer(otherCustomerToken)(api().patch(`/api/v1/orders/${ppOrder.id}/pickup-point`))
      .send({ pickupPointId: IDS.ppActive1 })
      .expect(404);

    // Confirm the order -> pickup point can no longer be changed
    await bearer(adminToken)(api().patch(`/api/v1/admin/orders/${ppOrder.id}/status`))
      .send({ status: 'CONFIRMED' })
      .expect(200);
    await bearer(customerToken)(api().patch(`/api/v1/orders/${ppOrder.id}/pickup-point`))
      .send({ pickupPointId: IDS.ppActive1 })
      .expect(400);

    // Admin updates pickup point name, fee, and deactivates it + updates delivery settings fees
    await bearer(adminToken)(api().put(`/api/v1/admin/delivery/pickup-points/${IDS.ppActive2}`))
      .send({ nameEn: 'Renamed Crater Hub', fee: '3000.00', isActive: false })
      .expect(200);
    await bearer(adminToken)(api().patch('/api/v1/admin/delivery/settings/PICKUP_POINT/fee'))
      .send({ fee: '999.00' })
      .expect(200);

    // Historical order preserves original fee & pickup point snapshot!
    const historical = (await bearer(customerToken)(api().get(`/api/v1/orders/${ppOrder.id}`)).expect(200)).body.data;
    expect(historical).toMatchObject({
      deliveryFeeSnapshot: '750.00',
      shippingFee: '750.00',
      totalAmount: '6037.50',
      deliveryDetails: { nameEn: 'Crater Express', fullAddress: 'Queen Arwa St, Bldg 8' },
      deliveryMethodSnapshot: { method: 'PICKUP_POINT', pickupPointFee: '750.00' },
    });
  });

  it('enforces admin RBAC and allows full pickup point & delivery settings management', async () => {
    await api().get('/api/v1/admin/delivery/settings').expect(401);
    await bearer(customerToken)(api().get('/api/v1/admin/delivery/settings')).expect(401);
    await bearer(viewerToken)(api().get('/api/v1/admin/delivery/settings')).expect(200);
    await bearer(viewerToken)(api().patch('/api/v1/admin/delivery/settings/CUSTOM_LOCATION/status')).send({ isEnabled: false }).expect(403);

    // Disable CUSTOM_LOCATION -> hidden from public methods and rejected on checkout
    await bearer(adminToken)(api().patch('/api/v1/admin/delivery/settings/CUSTOM_LOCATION/status')).send({ isEnabled: false }).expect(200);
    const methods = (await api().get('/api/v1/delivery/methods').expect(200)).body.data;
    expect(methods.map((m: any) => m.method)).not.toContain('CUSTOM_LOCATION');

    await bearer(customerToken)(api().post('/api/v1/orders'))
      .send({
        deliveryMethod: 'CUSTOM_LOCATION',
        deliveryDetails: {
          city: 'Aden',
          area: 'Crater',
          locationName: 'Port',
          addressDescription: 'Gate 1',
          contactPhone: '+967771234567',
        },
        items: [{ productId: IDS.product, quantity: 1 }],
      })
      .expect(400);

    // Admin creates, activates/deactivates, and soft/hard deletes pickup point
    const created = (
      await bearer(adminToken)(api().post('/api/v1/admin/delivery/pickup-points'))
        .send({
          nameEn: 'Taiz Branch',
          nameAr: 'فرع تعز',
          city: 'Taiz',
          area: 'Hawban',
          fullAddress: 'Main Rd',
          contactPhone: '+967774445566',
          fee: '600.00',
        })
        .expect(201)
    ).body.data;
    expect(created).toMatchObject({ fee: '600.00', effectiveFee: '600.00', isActive: true });

    await bearer(adminToken)(api().patch(`/api/v1/admin/delivery/pickup-points/${created.id}/fee`)).send({ fee: null }).expect(200);
    const afterClear = (await bearer(adminToken)(api().get(`/api/v1/admin/delivery/pickup-points/${created.id}`)).expect(200)).body.data;
    expect(afterClear).toMatchObject({ fee: null, effectiveFee: '999.00' });

    const delUnused = (await bearer(adminToken)(api().delete(`/api/v1/admin/delivery/pickup-points/${created.id}`)).expect(200)).body.data;
    expect(delUnused.permanent).toBe(true);

    // Deleting a pickup point referenced by orders soft-deletes it while keeping historical order intact
    const delUsed = (await bearer(adminToken)(api().delete(`/api/v1/admin/delivery/pickup-points/${IDS.ppActive2}`)).expect(200)).body.data;
    expect(delUsed.permanent).toBe(false);
    await api().get(`/api/v1/delivery/pickup-points/${IDS.ppActive2}`).expect(404);
  });
});
