/* eslint-disable @typescript-eslint/no-explicit-any */
import '../../database/decimal-json';
import { Global, Logger, Module, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  Currency,
  DeliveryMethod,
  OrderStatus,
  PaymentFeeType,
  PaymentMethod,
  PaymentMethodType,
  PaymentStatus,
  Prisma,
  StockState,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { CacheService } from '../../common/cache/cache.service';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { AuthGuard } from '../../common/guards/auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { JWT_AUDIENCE } from '../../common/types/principal';
import configuration from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { SettingsService, type StoreSettings } from '../app-content/settings.service';
import { AccessControlService } from '../auth/access-control.service';
import { CouponsService } from '../coupons/coupons.service';
import { ExchangeRateService } from '../currency/exchange-rate.service';
import { DeliveryService } from '../delivery/delivery.service';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AdminOrdersController, CustomerOrdersController } from '../orders/orders.controller';
import { OrdersService } from '../orders/orders.service';
import { AdminPaymentMethodsController, CustomerPaymentMethodsController } from './payment-methods.controller';
import { PaymentMethodsService } from './payment-methods.service';

const D = (v: string | number) => new Prisma.Decimal(v);
const JWT_SECRET = 'payment-methods-integration-secret';

const IDS = {
  customer: '11111111-1111-4111-8111-111111111111',
  admin: '22222222-2222-4222-8222-222222222222',
  viewer: '33333333-3333-4333-8333-333333333333',
  noPermAdmin: '44444444-4444-4444-8444-444444444444',
  product: '55555555-5555-4555-8555-555555555555',
  codMethod: '66666666-6666-4666-8666-666666666661',
};

function createStatefulMockDb() {
  const store: StoreSettings = {
    storeNameEn: 'SHELY Beauty',
    storeNameAr: 'شيلي',
    currency: 'YER',
    taxRatePercent: 0,
    vatNumber: null,
    commercialRegistration: null,
    defaultShippingFee: '1000.00',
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
      descriptionEn: 'Doorstep',
      descriptionAr: 'للمنزل',
      fee: D('1000.00'),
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
      descriptionEn: 'Pickup',
      descriptionAr: 'استلام',
      fee: D('0.00'),
      isEnabled: true,
      sortOrder: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const paymentMethods: any[] = [
    {
      id: IDS.codMethod,
      code: 'cash-on-delivery',
      type: PaymentMethodType.CASH,
      legacyMethod: PaymentMethod.CASH_ON_DELIVERY,
      nameEn: 'Cash on Delivery',
      nameAr: 'الدفع عند الاستلام',
      providerNameEn: null,
      providerNameAr: null,
      descriptionEn: 'Pay cash on delivery',
      descriptionAr: 'ادفع نقداً عند الاستلام',
      instructionsEn: 'Prepare exact cash in YER',
      instructionsAr: 'جهّز المبلغ بالريال اليمني',
      logoUrl: null,
      beneficiaryName: null,
      accountNumber: null,
      iban: null,
      walletNumber: null,
      phoneNumber: null,
      transferDetailsEn: null,
      transferDetailsAr: null,
      feeType: PaymentFeeType.NONE,
      feeValue: D('0.00'),
      availableCities: [],
      allowedDeliveryMethods: [],
      minOrderAmount: null,
      maxOrderAmount: null,
      requiresTransferProof: false,
      autoMarkPaidOnDelivery: true,
      isActive: true,
      sortOrder: 0,
      deletedAt: null,
      createdAt: new Date('2026-11-01T10:00:00Z'),
      updatedAt: new Date('2026-11-01T10:00:00Z'),
    },
  ];

  const product = {
    id: IDS.product,
    sku: 'SHL-PM-1',
    nameEn: 'Velvet Serum',
    nameAr: 'سيروم مخملي',
    currency: Currency.YER,
    purchasePrice: D('2000.00'),
    sellingPrice: D('5000.00'),
    discountPrice: null,
    purchasePriceYER: D('2000.00'),
    sellingPriceYER: D('5000.00'),
    discountPriceYER: null,
    stockQuantity: 100,
    reservedQuantity: 0,
    status: 'ACTIVE',
    deletedAt: null,
    variants: [],
    images: [{ url: 'https://cdn.shely.test/serum.jpg' }],
  };

  const orders: any[] = [];
  const payments: any[] = [];
  const auditLogs: any[] = [];

  function matchesMethodWhere(row: any, where: any = {}) {
    if (where.id !== undefined) {
      if (typeof where.id === 'string' && row.id !== where.id) return false;
      if (where.id?.in && !where.id.in.includes(row.id)) return false;
      if (where.id?.not && row.id === where.id.not) return false;
    }
    if (where.code !== undefined && row.code !== where.code) return false;
    if (where.type !== undefined && row.type !== where.type) return false;
    if (where.legacyMethod !== undefined && row.legacyMethod !== where.legacyMethod) return false;
    if (where.isActive !== undefined && row.isActive !== where.isActive) return false;
    if (where.deletedAt === null && row.deletedAt !== null) return false;
    if (where.deletedAt?.not === null && row.deletedAt === null) return false;
    if (where.OR) {
      const ok = where.OR.some((clause: any) => {
        const [field, cond] = Object.entries(clause)[0] as [string, any];
        const val = row[field];
        if (typeof val !== 'string') return false;
        const needle = String(cond.contains ?? '');
        return cond.mode === 'insensitive'
          ? val.toLowerCase().includes(needle.toLowerCase())
          : val.includes(needle);
      });
      if (!ok) return false;
    }
    return true;
  }

  function withMethodCounts(row: any, include?: any) {
    if (!include?._count) return { ...row };
    return {
      ...row,
      _count: {
        orders: orders.filter((o) => o.paymentMethodId === row.id).length,
        payments: payments.filter((p) => p.paymentMethodId === row.id).length,
      },
    };
  }

  function sortRows(list: any[], orderBy?: any) {
    const rules = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    if (!rules.length) return list;
    return [...list].sort((a, b) => {
      for (const rule of rules) {
        const [field, dir] = Object.entries(rule)[0] as [string, 'asc' | 'desc'];
        const av = a[field];
        const bv = b[field];
        if (av === bv) continue;
        if (av === null) return dir === 'asc' ? -1 : 1;
        if (bv === null) return dir === 'asc' ? 1 : -1;
        if (av < bv) return dir === 'asc' ? -1 : 1;
        if (av > bv) return dir === 'asc' ? 1 : -1;
      }
      return 0;
    });
  }

  const db: any = {
    store,
    orders,
    payments,
    paymentMethods,
    auditLogs,
    $transaction: async (arg: any) => (typeof arg === 'function' ? arg(db) : Promise.all(arg)),
    $queryRaw: async () => [{ id: 'locked' }],
    $executeRaw: async () => 1,
    auditLog: {
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), ...data };
        auditLogs.push(row);
        return row;
      },
    },
    deliverySettings: {
      findMany: async () => deliverySettings,
      findUnique: async ({ where }: any) => deliverySettings.find((d) => d.method === where.method) ?? null,
    },
    pickupPoint: {
      findFirst: async () => null,
    },
    paymentMethodConfig: {
      findMany: async ({ where, include, orderBy, skip, take }: any = {}) => {
        let rows = paymentMethods.filter((r) => matchesMethodWhere(r, where));
        rows = sortRows(rows, orderBy);
        if (typeof skip === 'number') rows = rows.slice(skip);
        if (typeof take === 'number') rows = rows.slice(0, take);
        return rows.map((r) => withMethodCounts(r, include));
      },
      count: async ({ where }: any = {}) => paymentMethods.filter((r) => matchesMethodWhere(r, where)).length,
      findUnique: async ({ where, include }: any) => {
        const row = paymentMethods.find((r) => (where.id ? r.id === where.id : r.code === where.code));
        return row ? withMethodCounts(row, include) : null;
      },
      findFirst: async ({ where, include, orderBy }: any) => {
        const rows = sortRows(
          paymentMethods.filter((r) => matchesMethodWhere(r, where)),
          orderBy,
        );
        return rows[0] ? withMethodCounts(rows[0], include) : null;
      },
      create: async ({ data, include }: any) => {
        const now = new Date();
        const row = {
          id: randomUUID(),
          legacyMethod: null,
          providerNameEn: null,
          providerNameAr: null,
          descriptionEn: null,
          descriptionAr: null,
          instructionsEn: null,
          instructionsAr: null,
          logoUrl: null,
          beneficiaryName: null,
          accountNumber: null,
          iban: null,
          walletNumber: null,
          phoneNumber: null,
          transferDetailsEn: null,
          transferDetailsAr: null,
          feeType: PaymentFeeType.NONE,
          feeValue: D('0.00'),
          availableCities: [],
          allowedDeliveryMethods: [],
          minOrderAmount: null,
          maxOrderAmount: null,
          requiresTransferProof: false,
          autoMarkPaidOnDelivery: false,
          isActive: true,
          sortOrder: 0,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        paymentMethods.push(row);
        return withMethodCounts(row, include);
      },
      update: async ({ where, data, include }: any) => {
        const row = paymentMethods.find((r) => r.id === where.id);
        if (!row) throw new Error('Not found');
        Object.assign(row, data, { updatedAt: new Date() });
        return withMethodCounts(row, include);
      },
      delete: async ({ where }: any) => {
        const idx = paymentMethods.findIndex((r) => r.id === where.id);
        if (idx >= 0) paymentMethods.splice(idx, 1);
        return { id: where.id };
      },
    },
    product: {
      findMany: async ({ where }: any) => (where?.id?.in?.includes(IDS.product) ? [product] : []),
      update: async () => product,
    },
    cartItem: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
    customer: {
      update: async () => ({ id: IDS.customer }),
    },
    orderItem: {
      findMany: async ({ where }: any) => orders.find((o) => o.id === where.orderId)?.items ?? [],
    },
    orderStatusHistory: {
      create: async ({ data }: any) => {
        const o = orders.find((x) => x.id === data.orderId);
        const h = { id: randomUUID(), createdAt: new Date(), changedBy: null, ...data };
        if (o) o.statusHistory.push(h);
        return h;
      },
    },
    payment: {
      count: async ({ where }: any) =>
        payments.filter((p) => (where?.paymentMethodId ? p.paymentMethodId === where.paymentMethodId : true)).length,
      findUnique: async ({ where }: any) =>
        where.transactionRef ? payments.find((p) => p.transactionRef === where.transactionRef) ?? null : null,
      create: async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          status: 'SUCCEEDED',
          processedAt: new Date(),
          createdAt: new Date(),
          recordedBy: data.recordedById ? { id: data.recordedById, fullName: 'Admin' } : null,
          ...data,
        };
        payments.push(row);
        const o = orders.find((x) => x.id === data.orderId);
        if (o) o.payments.push(row);
        return row;
      },
    },
    order: {
      count: async ({ where }: any = {}) =>
        orders.filter((o) => {
          if (where?.paymentMethodId && o.paymentMethodId !== where.paymentMethodId) return false;
          if (where?.customerId && o.customerId !== where.customerId) return false;
          return true;
        }).length,
      findUnique: async ({ where }: any) => {
        const o = orders.find((x) => (where.id ? x.id === where.id : x.orderNumber === where.orderNumber));
        if (!o) return null;
        return {
          ...o,
          customer: { id: o.customerId, fullName: 'Test Customer', phone: '+967770001234', email: 'c@shely.test', city: 'Sanaa' },
          pickupPoint: null,
          paymentMethodConfig: paymentMethods.find((m) => m.id === o.paymentMethodId) ?? null,
          couponUsage: null,
        };
      },
      findFirst: async ({ where }: any) => {
        const o = orders.find((x) => x.id === where.id && (!where.customerId || x.customerId === where.customerId));
        return o ? { ...o, pickupPoint: null } : null;
      },
      findMany: async ({ where }: any = {}) =>
        orders
          .filter((o) => (!where?.paymentMethodId || o.paymentMethodId === where.paymentMethodId))
          .map((o) => ({
            ...o,
            customer: { id: o.customerId, fullName: 'Test Customer', phone: '+967770001234', email: 'c@shely.test' },
            pickupPoint: null,
            paymentMethodConfig: paymentMethods.find((m) => m.id === o.paymentMethodId) ?? null,
            _count: { items: o.items.length },
          })),
      create: async ({ data }: any) => {
        const id = randomUUID();
        const now = new Date();
        const items = (data.items?.create ?? []).map((it: any) => ({ id: randomUUID(), orderId: id, ...it }));
        const statusHistory = data.statusHistory?.create
          ? [{ id: randomUUID(), orderId: id, createdAt: now, ...data.statusHistory.create }]
          : [];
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
          paymentFeeSnapshot: data.paymentFeeSnapshot ?? D(0),
          taxAmount: data.taxAmount ?? D(0),
          totalAmount: data.totalAmount,
          paidAmount: D(0),
          refundedAmount: D(0),
          currency: data.currency ?? 'YER',
          exchangeRate: data.exchangeRate ?? null,
          couponCode: data.couponCode ?? null,
          paymentMethod: data.paymentMethod,
          paymentMethodId: data.paymentMethodId ?? null,
          paymentMethodSnapshot: data.paymentMethodSnapshot ?? null,
          paymentStatus: data.paymentStatus ?? PaymentStatus.UNPAID,
          shippingAddress: data.shippingAddress,
          deliveryMethodSnapshot: data.deliveryMethodSnapshot ?? null,
          customerNotes: data.customerNotes ?? null,
          adminNotes: null,
          trackingNumber: null,
          cancellationReason: null,
          placedAt: now,
          confirmedAt: null,
          shippedAt: null,
          deliveredAt: null,
          cancelledAt: null,
          returnedAt: null,
          updatedAt: now,
          items,
          payments: [],
          statusHistory,
        };
        orders.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const o = orders.find((x) => x.id === where.id);
        if (!o) throw new Error('Order not found');
        Object.assign(o, data, { updatedAt: new Date() });
        return o;
      },
    },
  };

  return db;
}

describe('Dynamic Payment Methods — Full Acceptance Integration Tests', () => {
  let app: INestApplication;
  let db: ReturnType<typeof createStatefulMockDb>;
  let adminToken: string;
  let viewerToken: string;
  let noPermToken: string;
  let customerToken: string;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    db = createStatefulMockDb();

    const accessControlMock = {
      loadCustomer: jest.fn(async (id: string) =>
        id === IDS.customer ? { type: 'customer', id, email: 'c@shely.ye', fullName: 'Test Customer' } : null,
      ),
      loadAdmin: jest.fn(async (id: string) => {
        if (id === IDS.admin) {
          return {
            type: 'admin',
            id,
            email: 'admin@shely.ye',
            fullName: 'Admin User',
            roles: ['ADMIN'],
            isSuperAdmin: false,
            permissions: [
              'payment_methods:view',
              'payment_methods:create',
              'payment_methods:update',
              'payment_methods:delete',
              'orders:view',
              'orders:update',
              'payments:create',
            ],
          };
        }
        if (id === IDS.viewer) {
          return {
            type: 'admin',
            id,
            email: 'viewer@shely.ye',
            fullName: 'Viewer User',
            roles: ['ORDER_MANAGER'],
            isSuperAdmin: false,
            permissions: ['payment_methods:view', 'orders:view'],
          };
        }
        if (id === IDS.noPermAdmin) {
          return {
            type: 'admin',
            id,
            email: 'noperm@shely.ye',
            fullName: 'No Perm Admin',
            roles: ['GUEST'],
            isSuperAdmin: false,
            permissions: [],
          };
        }
        return null;
      }),
    };

    @Global()
    @Module({
      providers: [
        { provide: PrismaService, useValue: db },
        CacheService,
        { provide: AccessControlService, useValue: accessControlMock },
        { provide: SettingsService, useValue: { getStore: jest.fn(async () => db.store) } },
        {
          provide: InventoryService,
          useValue: {
            transaction: jest.fn(async (fn: any) => fn(db)),
            reserve: jest.fn(async () => undefined),
            commitReservation: jest.fn(async () => undefined),
            release: jest.fn(async () => undefined),
            restock: jest.fn(async () => undefined),
          },
        },
        { provide: CouponsService, useValue: { evaluate: jest.fn(async () => null), redeem: jest.fn(), revert: jest.fn() } },
        { provide: NotificationsService, useValue: { notifyAdmins: jest.fn(async () => undefined), notifyCustomer: jest.fn(async () => undefined) } },
        { provide: ExchangeRateService, useValue: { lockedRate: jest.fn(async () => D('140.0000')) } },
      ],
      exports: [
        PrismaService,
        CacheService,
        AccessControlService,
        SettingsService,
        InventoryService,
        CouponsService,
        NotificationsService,
        ExchangeRateService,
      ],
    })
    class TestInfraModule {}

    const moduleRef = await Test.createTestingModule({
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
        AdminPaymentMethodsController,
        CustomerPaymentMethodsController,
        AdminOrdersController,
        CustomerOrdersController,
      ],
      providers: [
        DeliveryService,
        PaymentMethodsService,
        OrdersService,
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    await app.init();

    const jwt = moduleRef.get(JwtService);
    const sign = (sub: string, typ: 'customer' | 'admin', email: string) =>
      jwt.signAsync({ sub, typ, email }, { audience: JWT_AUDIENCE[typ], expiresIn: '15m' });
    adminToken = await sign(IDS.admin, 'admin', 'admin@shely.ye');
    viewerToken = await sign(IDS.viewer, 'admin', 'viewer@shely.ye');
    noPermToken = await sign(IDS.noPermAdmin, 'admin', 'noperm@shely.ye');
    customerToken = await sign(IDS.customer, 'customer', 'c@shely.ye');
  });

  afterAll(async () => {
    await app.close();
  });

  const baseHomeDelivery = {
    deliveryMethod: DeliveryMethod.HOME_DELIVERY,
    deliveryDetails: {
      city: 'Sanaa',
      area: 'Hadda',
      street: 'Hadda St',
      buildingDetails: 'Villa 12',
      contactPhone: '+967770001234',
      instructions: 'Call on arrival',
    },
    items: [{ productId: IDS.product, quantity: 2 }],
  };

  let createdWalletId: string;
  let createdOrderId: string;

  it('AC1 & AC2: Admin creates a dynamic wallet method with logo, bilingual details, fee & city rules and it becomes immediately available in customer API', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/admin/payment-methods')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: PaymentMethodType.ELECTRONIC_WALLET,
        nameEn: 'Jawali Wallet',
        nameAr: 'محفظة جوالي',
        providerNameEn: 'Jawali Financial',
        providerNameAr: 'شركة جوالي للخدمات المالية',
        descriptionEn: 'Instant mobile wallet transfer',
        descriptionAr: 'تحويل فوري عبر المحفظة الإلكترونية',
        instructionsEn: 'Transfer to wallet 777123456 and keep the receipt number.',
        instructionsAr: 'قم بالتحويل إلى المحفظة 777123456 واحتفظ برقم الإيصال.',
        logoUrl: '/uploads/payment-methods/jawali.png',
        beneficiaryName: 'SHELY Store',
        walletNumber: '777123456',
        phoneNumber: '+967777123456',
        feeType: PaymentFeeType.FIXED,
        feeValue: '250.00',
        availableCities: ['Sanaa', 'Aden'],
        allowedDeliveryMethods: [DeliveryMethod.HOME_DELIVERY, DeliveryMethod.PICKUP_POINT],
        requiresTransferProof: true,
        isActive: true,
      })
      .expect(201);

    createdWalletId = createRes.body.data.id;
    expect(createRes.body.data).toMatchObject({
      code: 'jawali-wallet',
      type: 'ELECTRONIC_WALLET',
      isCustomerAvailable: true,
      feeType: 'FIXED',
      feeValue: '250.00',
      logoUrl: expect.stringMatching(/\/uploads\/payment-methods\/jawali\.png$/),
      availableCities: ['Sanaa', 'Aden'],
      canHardDelete: true,
    });

    // Public Flutter endpoint returns active method for Sanaa (Arabic localized)
    const arPublic = await request(app.getHttpServer())
      .get('/api/v1/payment-methods?city=Sanaa&orderAmount=10000.00')
      .set('Accept-Language', 'ar')
      .expect(200);
    const jawaliAr = arPublic.body.data.find((m: any) => m.id === createdWalletId);
    expect(jawaliAr).toBeDefined();
    expect(jawaliAr.name).toBe('محفظة جوالي');
    expect(jawaliAr.providerName).toBe('شركة جوالي للخدمات المالية');
    expect(jawaliAr.estimatedFee).toBe('250.00');
    expect(jawaliAr.accountIdentifier).toBe('777123456');

    // Filtered out for unsupported city (Taiz)
    const taizPublic = await request(app.getHttpServer())
      .get('/api/v1/payment-methods?city=Taiz')
      .set('Accept-Language', 'en')
      .expect(200);
    expect(taizPublic.body.data.find((m: any) => m.id === createdWalletId)).toBeUndefined();
  });

  it('AC7: Customer checkout computes authoritative payment fee and preserves an immutable snapshot on Order and Payment', async () => {
    // Rejects city mismatch even via crafted checkout payload
    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        ...baseHomeDelivery,
        deliveryDetails: { ...baseHomeDelivery.deliveryDetails, city: 'Taiz' },
        paymentMethodId: createdWalletId,
      })
      .expect(400);

    // Succeeds for supported city (Sanaa)
    const orderRes = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        ...baseHomeDelivery,
        paymentMethodId: createdWalletId,
      })
      .expect(201);

    createdOrderId = orderRes.body.data.id;
    // Subtotal 10000 + shipping 1000 + payment fee 250 = 11250.00
    expect(orderRes.body.data.paymentMethodId).toBe(createdWalletId);
    expect(orderRes.body.data.paymentFeeSnapshot).toBe('250.00');
    expect(orderRes.body.data.totalAmount).toBe('11250.00');
    expect(orderRes.body.data.paymentMethodSnapshot).toMatchObject({
      paymentMethodId: createdWalletId,
      code: 'jawali-wallet',
      type: 'ELECTRONIC_WALLET',
      nameEn: 'Jawali Wallet',
      nameAr: 'محفظة جوالي',
      providerNameEn: 'Jawali Financial',
      providerNameAr: 'شركة جوالي للخدمات المالية',
      beneficiaryName: 'SHELY Store',
      accountIdentifier: '777123456',
      walletNumber: '777123456',
      logoUrl: expect.stringMatching(/\/uploads\/payment-methods\/jawali\.png$/),
      feeAmount: '250.00',
      currency: 'YER',
    });
    expect(typeof orderRes.body.data.paymentMethodSnapshot.snapshotAt).toBe('string');

    // Admin records a payment transaction referencing the dynamic method -> Payment also gets immutable snapshot
    const payRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${createdOrderId}/payments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amount: '11250.00',
        paymentMethodId: createdWalletId,
        transactionRef: 'JWL-990011',
      })
      .expect(201);

    expect(payRes.body.data.paymentMethodId).toBe(createdWalletId);
    expect(payRes.body.data.paymentMethodSnapshot).toMatchObject({
      paymentMethodId: createdWalletId,
      nameEn: 'Jawali Wallet',
      nameAr: 'محفظة جوالي',
      accountIdentifier: '777123456',
    });
  });

  it('AC3 & AC4: Disabling a method hides it from Flutter API AND blocks crafted checkout/validate API requests', async () => {
    const disableRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/payment-methods/${createdWalletId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);
    expect(disableRes.body.data.isCustomerAvailable).toBe(false);
    expect(disableRes.body.data.status).toBe('DISABLED');

    // Disappears immediately from GET /payment-methods (cache invalidated)
    const listRes = await request(app.getHttpServer()).get('/api/v1/payment-methods?city=Sanaa').expect(200);
    expect(listRes.body.data.find((m: any) => m.id === createdWalletId)).toBeUndefined();

    // Direct GET /payment-methods/:id returns 404
    await request(app.getHttpServer()).get(`/api/v1/payment-methods/${createdWalletId}`).expect(404);

    // Crafted POST /payment-methods/validate rejected with 400
    await request(app.getHttpServer())
      .post('/api/v1/payment-methods/validate')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ paymentMethodId: createdWalletId, city: 'Sanaa', orderAmount: '10000.00' })
      .expect(400);

    // Crafted POST /orders with disabled paymentMethodId rejected with 400
    const craftedOrder = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ ...baseHomeDelivery, paymentMethodId: createdWalletId })
      .expect(400);
    expect(craftedOrder.body.message).toMatch(/disabled/i);
  });

  it('AC5 & AC6: Re-enabling and editing a payment method restores availability without altering historical order/payment snapshots', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/payment-methods/${createdWalletId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true })
      .expect(200);

    // Admin edits name, account, instructions, fee, and logo
    await request(app.getHttpServer())
      .put(`/api/v1/admin/payment-methods/${createdWalletId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nameEn: 'Jawali Pro Wallet',
        nameAr: 'محفظة جوالي برو',
        beneficiaryName: 'SHELY Cosmetics LLC',
        walletNumber: '777999000',
        instructionsEn: 'Updated new instructions',
        feeType: PaymentFeeType.FIXED,
        feeValue: '500.00',
        logoUrl: '/uploads/payment-methods/jawali-v2.png',
      })
      .expect(200);

    // Public API serves the updated details
    const publicRes = await request(app.getHttpServer()).get(`/api/v1/payment-methods/${createdWalletId}`).set('Accept-Language', 'en').expect(200);
    expect(publicRes.body.data).toMatchObject({
      name: 'Jawali Pro Wallet',
      walletNumber: '777999000',
      feeValue: '500.00',
      logoUrl: expect.stringMatching(/\/uploads\/payment-methods\/jawali-v2\.png$/),
    });

    // Historical order & its payment STILL retain original snapshot values!
    const histOrder = await request(app.getHttpServer())
      .get(`/api/v1/admin/orders/${createdOrderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(histOrder.body.data.paymentMethodSnapshot).toMatchObject({
      nameEn: 'Jawali Wallet',
      nameAr: 'محفظة جوالي',
      beneficiaryName: 'SHELY Store',
      walletNumber: '777123456',
      feeAmount: '250.00',
      logoUrl: expect.stringMatching(/\/uploads\/payment-methods\/jawali\.png$/),
    });
    expect(histOrder.body.data.payments[0].paymentMethodSnapshot).toMatchObject({
      nameEn: 'Jawali Wallet',
      walletNumber: '777123456',
    });
  });

  it('AC8: Deleting a referenced payment method archives it safely (preserving history) while deleting an unused method permanently removes it; restore reactivates archived method', async () => {
    // 1. Unused method -> permanently deleted
    const unusedRes = await request(app.getHttpServer())
      .post('/api/v1/admin/payment-methods')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: PaymentMethodType.MONEY_TRANSFER,
        nameEn: 'Al-Najm Express',
        nameAr: 'النجم إكسبرس',
        isActive: true,
      })
      .expect(201);
    const unusedId = unusedRes.body.data.id;

    const hardDel = await request(app.getHttpServer())
      .delete(`/api/v1/admin/payment-methods/${unusedId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(hardDel.body.data).toMatchObject({ deleted: true, archived: false, permanent: true });
    await request(app.getHttpServer())
      .get(`/api/v1/admin/payment-methods/${unusedId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    // 2. Referenced method (has order + payment) -> soft-deleted / archived
    const softDel = await request(app.getHttpServer())
      .delete(`/api/v1/admin/payment-methods/${createdWalletId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(softDel.body.data).toMatchObject({
      deleted: true,
      archived: true,
      permanent: false,
      ordersCount: 1,
      paymentsCount: 1,
    });

    // Archived method cannot be used in new orders
    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ ...baseHomeDelivery, paymentMethodId: createdWalletId })
      .expect(400);

    // Historical order & payment records remain completely intact!
    const histOrder = await request(app.getHttpServer())
      .get(`/api/v1/admin/orders/${createdOrderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(histOrder.body.data.paymentMethodId).toBe(createdWalletId);
    expect(histOrder.body.data.paymentMethodSnapshot.nameEn).toBe('Jawali Wallet');
    expect(histOrder.body.data.payments).toHaveLength(1);

    // 3. Restore archived method -> immediately reactivated without duplicating or breaking history
    const restoreRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/payment-methods/${createdWalletId}/restore`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ activate: true })
      .expect(200);
    expect(restoreRes.body.data).toMatchObject({
      id: createdWalletId,
      isArchived: false,
      isActive: true,
      isCustomerAvailable: true,
    });
  });

  it('Reordering payment methods updates checkout order immediately', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/admin/payment-methods/reorder')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ids: [createdWalletId, IDS.codMethod] })
      .expect(200);

    const publicRes = await request(app.getHttpServer()).get('/api/v1/payment-methods?city=Sanaa').expect(200);
    expect(publicRes.body.data.map((m: any) => m.id)).toEqual([createdWalletId, IDS.codMethod]);
  });

  it('AC9: Enforces RBAC permissions and writes AuditLog records for all admin mutations', async () => {
    // Customer token rejected on admin routes
    await request(app.getHttpServer())
      .get('/api/v1/admin/payment-methods')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(401);

    // Admin with zero permissions gets 403 on list
    await request(app.getHttpServer())
      .get('/api/v1/admin/payment-methods')
      .set('Authorization', `Bearer ${noPermToken}`)
      .expect(403);

    // Viewer (payment_methods:view only) can read, but gets 403 on create/update/status/reorder/restore/delete
    await request(app.getHttpServer())
      .get('/api/v1/admin/payment-methods')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/admin/payment-methods')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ type: PaymentMethodType.CUSTOM, nameEn: 'Blocked', nameAr: 'محظور' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/payment-methods/${createdWalletId}/status`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ isActive: false })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/payment-methods/${createdWalletId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(403);

    // AuditInterceptor recorded CREATE, UPDATE, STATUS_CHANGE, DELETE, RESTORE, REORDER under PaymentMethod entity
    const pmAudits = db.auditLogs.filter((l: any) => l.entityType === 'PaymentMethod');
    const actions = new Set(pmAudits.map((l: any) => l.action));
    expect(actions.has('CREATE')).toBe(true);
    expect(actions.has('UPDATE')).toBe(true);
    expect(actions.has('STATUS_CHANGE')).toBe(true);
    expect(actions.has('DELETE')).toBe(true);
    expect(actions.has('RESTORE')).toBe(true);
    expect(actions.has('REORDER')).toBe(true);
  });
});
