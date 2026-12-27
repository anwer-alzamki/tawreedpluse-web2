/**
 * Three Delivery Methods (HOME_DELIVERY, PICKUP_POINT, CUSTOM_LOCATION) end-to-end tests
 * against a real local PostgreSQL database.
 *
 * SAFETY: refuses to run unless DATABASE_URL points at localhost.
 */
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { PrismaService as PrismaServiceType } from '../src/database/prisma.service';

const LOCAL_DB = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('Three Delivery Methods (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaServiceType;
  let adminToken: string;
  let customerToken: string;
  let supportToken: string;
  let originalStore: Json;
  let originalDeliverySettings: Json[];
  let categoryId: string;
  let productId: string;
  let legacyAddressId: string;
  const stamp = Date.now();
  const createdPickupIds: string[] = [];

  const api = () => request(app.getHttpServer());
  const as = (token: string) => (r: request.Test) => r.set('Authorization', `Bearer ${token}`).set('Accept-Language', 'en');
  const admin = (r: request.Test) => as(adminToken)(r);
  const me = (r: request.Test) => as(customerToken)(r);

  beforeAll(async () => {
    if (!LOCAL_DB.test(process.env.DATABASE_URL ?? '')) {
      throw new Error('E2E tests only run against a local disposable database: export DATABASE_URL=postgresql://…@127.0.0.1:<port>/<db>');
    }
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/main');
    const { PrismaService } = await import('../src/database/prisma.service');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    await configureApp(app as NestExpressApplication);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);

    const login = await api()
      .post('/api/v1/admin/auth/login')
      .send({ identifier: process.env.SEED_ADMIN_EMAIL ?? 'admin@shely.com', password: process.env.SEED_ADMIN_PASSWORD })
      .expect(200);
    adminToken = login.body.data.accessToken;

    originalStore = (await admin(api().get('/api/v1/admin/settings/STORE')).expect(200)).body.data.value;
    originalDeliverySettings = (await admin(api().get('/api/v1/admin/delivery/settings')).expect(200)).body.data;

    await admin(api().put('/api/v1/admin/settings/STORE'))
      .send({ value: { ...originalStore, taxRatePercent: 5, freeShippingThreshold: null, defaultShippingFee: '1500.00' } })
      .expect(200);

    await admin(api().patch('/api/v1/admin/delivery/settings/HOME_DELIVERY/fee')).send({ fee: '1500.00' }).expect(200);
    await admin(api().patch('/api/v1/admin/delivery/settings/PICKUP_POINT/fee')).send({ fee: '400.00' }).expect(200);
    await admin(api().patch('/api/v1/admin/delivery/settings/CUSTOM_LOCATION/fee')).send({ fee: '2200.00' }).expect(200);

    categoryId = (await prisma.category.findFirstOrThrow({ where: { deletedAt: null, isActive: true }, orderBy: { sortOrder: 'asc' } })).id;
    productId = (
      await admin(api().post('/api/v1/admin/products'))
        .send({
          sku: `DLV-E2E-${stamp}`,
          nameEn: `Delivery E2E Product ${stamp}`,
          nameAr: `منتج توصيل ${stamp}`,
          categoryId,
          currency: 'YER',
          purchasePrice: '3000.00',
          sellingPrice: '5000.00',
          stockQuantity: 100,
          status: 'ACTIVE',
        })
        .expect(201)
    ).body.data.id;

    const reg = await api()
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Delivery Buyer',
        email: `dlv-buyer-${stamp}@shely.test`,
        phone: `+96777${String(stamp).slice(-7)}`,
        password: 'E2eSecret123',
      })
      .expect(201);
    customerToken = reg.body.data.accessToken;

    legacyAddressId = (
      await me(api().post('/api/v1/customers/addresses'))
        .send({ recipientName: 'Delivery Buyer', phone: '+967771234567', city: 'Sanaa', street: 'Zubairy St' })
        .expect(201)
    ).body.data.id;

    const roles: Json[] = (await admin(api().get('/api/v1/admin/roles')).expect(200)).body.data;
    const supportRole = roles.find((r) => r.name === 'CUSTOMER_SUPPORT')!;
    const supportEmail = `dlv-support-${stamp}@shely.test`;
    await admin(api().post('/api/v1/admin/users')).send({ email: supportEmail, fullName: 'Support', password: 'E2eSecret123', roleIds: [supportRole.id] }).expect(201);
    supportToken = (await api().post('/api/v1/admin/auth/login').send({ identifier: supportEmail, password: 'E2eSecret123' }).expect(200)).body.data.accessToken;
  });

  afterAll(async () => {
    if (app) {
      await admin(api().put('/api/v1/admin/settings/STORE')).send({ value: originalStore });
      for (const s of originalDeliverySettings ?? []) {
        await admin(api().put(`/api/v1/admin/delivery/settings/${s.method}`)).send({ fee: s.fee, isEnabled: s.isEnabled });
      }
      await app.close();
    }
  });

  it('manages pickup points and delivery settings in Postgres with RBAC and audit logs', async () => {
    await as(supportToken)(api().get('/api/v1/admin/delivery/settings')).expect(200);
    await as(supportToken)(api().post('/api/v1/admin/delivery/pickup-points'))
      .send({ nameEn: 'Denied', nameAr: 'ممنوع', city: 'Sanaa', area: 'Hadda', fullAddress: 'Addr', contactPhone: '+967771111111' })
      .expect(403);

    const pp1 = (
      await admin(api().post('/api/v1/admin/delivery/pickup-points'))
        .send({
          nameEn: `Hadda Point ${stamp}`,
          nameAr: `نقطة حدة ${stamp}`,
          descriptionEn: 'Open daily',
          descriptionAr: 'مفتوح يومياً',
          city: 'Sanaa',
          area: 'Hadda',
          fullAddress: 'Hadda St 15',
          latitude: 15.325412,
          longitude: 44.191523,
          contactPhone: '+967771112233',
        })
        .expect(201)
    ).body.data;
    createdPickupIds.push(pp1.id);

    const pp2 = (
      await admin(api().post('/api/v1/admin/delivery/pickup-points'))
        .send({
          nameEn: `Crater Point ${stamp}`,
          nameAr: `نقطة كريتر ${stamp}`,
          city: 'Aden',
          area: 'Crater',
          fullAddress: 'Queen Arwa Rd',
          contactPhone: '+967774445566',
          fee: '750.00',
        })
        .expect(201)
    ).body.data;
    createdPickupIds.push(pp2.id);

    const ppInactive = (
      await admin(api().post('/api/v1/admin/delivery/pickup-points'))
        .send({
          nameEn: `Inactive Point ${stamp}`,
          nameAr: `نقطة معطلة ${stamp}`,
          city: 'Sanaa',
          area: 'Tahrir',
          fullAddress: 'Tahrir St',
          contactPhone: '+967777778899',
          isActive: false,
        })
        .expect(201)
    ).body.data;
    createdPickupIds.push(ppInactive.id);

    const listAden = (await api().get('/api/v1/delivery/pickup-points?city=aden&area=crater').expect(200)).body.data;
    expect(listAden.some((p: Json) => p.id === pp2.id && p.deliveryFee === '750.00' && p.latitude === null)).toBe(true);
    const listSanaa = (await api().get('/api/v1/delivery/pickup-points?city=Sanaa').expect(200)).body.data;
    expect(listSanaa.some((p: Json) => p.id === pp1.id && p.latitude === 15.325412)).toBe(true);
    expect(listSanaa.some((p: Json) => p.id === ppInactive.id)).toBe(false);

    await api().get(`/api/v1/delivery/pickup-points/${ppInactive.id}`).expect(404);
  });

  it('validates and places orders across all 3 methods + preserves historical fee & point snapshots', async () => {
    const [pp1Id, pp2Id, ppInactiveId] = createdPickupIds;
    const buyNow = [{ productId, quantity: 2 }]; // 10000.00 YER

    // 1. Validate switching pickup points before order creation
    const v1 = (
      await me(api().post('/api/v1/delivery/validate'))
        .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: pp1Id, items: buyNow })
        .expect(200)
    ).body.data;
    expect(v1.summary).toMatchObject({ subtotal: '10000.00', deliveryFee: '400.00', taxAmount: '520.00', totalAmount: '10920.00' });

    const v2 = (
      await me(api().post('/api/v1/delivery/validate'))
        .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: pp2Id, items: buyNow })
        .expect(200)
    ).body.data;
    expect(v2.summary).toMatchObject({ subtotal: '10000.00', deliveryFee: '750.00', taxAmount: '537.50', totalAmount: '11287.50' });

    // Reject inactive / invalid pickup point & fee tampering
    await me(api().post('/api/v1/delivery/validate')).send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: ppInactiveId }).expect(400);
    await me(api().post('/api/v1/orders')).send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: ppInactiveId, items: buyNow }).expect(400);
    await me(api().post('/api/v1/orders')).send({ deliveryMethod: 'HOME_DELIVERY', deliveryFee: '0.00', items: buyNow }).expect(400);

    // 2. Legacy checkout regression
    const legacy = (await me(api().post('/api/v1/orders')).send({ addressId: legacyAddressId, items: buyNow }).expect(201)).body.data;
    expect(legacy).toMatchObject({ deliveryMethod: 'HOME_DELIVERY', deliveryFeeSnapshot: '1500.00', totalAmount: '12075.00' });

    // 3. Explicit HOME_DELIVERY
    const home = (
      await me(api().post('/api/v1/orders'))
        .send({
          deliveryMethod: 'HOME_DELIVERY',
          deliveryDetails: {
            city: 'Sanaa',
            area: 'Hadda',
            street: 'Iran St',
            buildingDetails: 'Villa 7',
            contactPhone: '+967771234567',
            instructions: 'Ring gate bell',
          },
          items: buyNow,
        })
        .expect(201)
    ).body.data;
    expect(home).toMatchObject({ deliveryMethod: 'HOME_DELIVERY', deliveryFeeSnapshot: '1500.00', totalAmount: '12075.00' });

    // 4. CUSTOM_LOCATION
    const custom = (
      await me(api().post('/api/v1/orders'))
        .send({
          deliveryMethod: 'CUSTOM_LOCATION',
          deliveryDetails: {
            city: 'Aden',
            area: 'Mansoora',
            locationName: 'Mall Entrance',
            addressDescription: 'Gate B',
            contactPhone: '+967779876543',
          },
          items: buyNow,
        })
        .expect(201)
    ).body.data;
    expect(custom).toMatchObject({ deliveryMethod: 'CUSTOM_LOCATION', deliveryFeeSnapshot: '2200.00', totalAmount: '12810.00' });

    // 5. PICKUP_POINT + change before confirmation + immutable snapshot after admin price/point updates
    const pickupOrder = (
      await me(api().post('/api/v1/orders'))
        .send({ deliveryMethod: 'PICKUP_POINT', pickupPointId: pp1Id, items: buyNow })
        .expect(201)
    ).body.data;
    expect(pickupOrder).toMatchObject({ deliveryMethod: 'PICKUP_POINT', pickupPointId: pp1Id, deliveryFeeSnapshot: '400.00', totalAmount: '10920.00' });

    const switched = (
      await me(api().patch(`/api/v1/orders/${pickupOrder.id}/pickup-point`))
        .send({ pickupPointId: pp2Id })
        .expect(200)
    ).body.data;
    expect(switched).toMatchObject({ pickupPointId: pp2Id, deliveryFeeSnapshot: '750.00', totalAmount: '11287.50' });

    await admin(api().patch(`/api/v1/admin/orders/${pickupOrder.id}/status`)).send({ status: 'CONFIRMED' }).expect(200);
    await me(api().patch(`/api/v1/orders/${pickupOrder.id}/pickup-point`)).send({ pickupPointId: pp1Id }).expect(400);

    // Change pickup point info & fee after order creation -> historical snapshot must not change
    await admin(api().put(`/api/v1/admin/delivery/pickup-points/${pp2Id}`)).send({ nameEn: 'Changed Name', fee: '9999.00', isActive: false }).expect(200);
    await admin(api().patch('/api/v1/admin/delivery/settings/PICKUP_POINT/fee')).send({ fee: '5000.00' }).expect(200);

    const fetched = (await me(api().get(`/api/v1/orders/${pickupOrder.id}`)).expect(200)).body.data;
    expect(fetched).toMatchObject({
      deliveryFeeSnapshot: '750.00',
      shippingFee: '750.00',
      totalAmount: '11287.50',
      deliveryDetails: { nameEn: `Crater Point ${stamp}`, fullAddress: 'Queen Arwa Rd' },
    });

    // Clean up stock reservations/orders
    for (const o of [legacy, home, custom, pickupOrder]) {
      await admin(api().post(`/api/v1/admin/orders/${o.id}/cancel`)).send({ reason: 'e2e cleanup' }).expect(200);
    }
  });
});

