/* eslint-disable @typescript-eslint/no-explicit-any */
import '../../database/decimal-json';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  Currency,
  CustomerStatus,
  DeliveryMethod,
  InvoiceDeliveryStatus,
  OrderStatus,
  PaymentMethod,
  PaymentMethodType,
  PaymentFeeType,
  PaymentStatus,
  Prisma,
  ProductStatus,
  StockState,
  WholesaleQualificationStatus,
  WhatsAppConversationStatus,
  WhatsAppMessageDirection,
  WhatsAppMessageStatus,
} from '@prisma/client';
import { createHmac, randomUUID } from 'crypto';
import type { IncomingMessage } from 'http';
import request from 'supertest';
import { CacheService } from '../../common/cache/cache.service';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { AuthGuard } from '../../common/guards/auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { QueueService } from '../../common/queue/queue.service';
import { StorageService } from '../../common/storage/storage.service';
import { JWT_ACCEPTED_ISSUERS, JWT_AUDIENCE, JWT_ISSUER } from '../../common/types/principal';
import configuration from '../../config/configuration';
import { PrismaService } from '../../database/prisma.service';
import { GeminiAiClient } from '../ai-assistant/gemini-ai.client';
import { SettingsService, type StoreSettings } from '../app-content/settings.service';
import { AccessControlService } from '../auth/access-control.service';
import { TokenService } from '../auth/token.service';
import { CartService } from '../cart/cart.service';
import { CouponsService } from '../coupons/coupons.service';
import { ExchangeRateService } from '../currency/exchange-rate.service';
import { AdminCustomersController } from '../customers/customers.controller';
import { CustomersService } from '../customers/customers.service';
import { DeliveryService } from '../delivery/delivery.service';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrdersService } from '../orders/orders.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { ProductsController } from '../products/products.controller';
import { ProductsPublicService } from '../products/products-public.service';
import { GeminiCommerceService } from './gemini-commerce.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppCommerceToolsService } from './whatsapp-commerce.tools';
import { AdminWhatsAppController, WhatsAppWebhookController } from './whatsapp.controller';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import { WhatsAppService } from './whatsapp.service';
import { WholesaleQualificationService } from './wholesale-qualification.service';

const D = (v: string | number) => new Prisma.Decimal(v);
const JWT_SECRET = 'whatsapp-integration-secret';
const WA_APP_SECRET = 'wa-integration-app-secret';
const WA_VERIFY_TOKEN = 'wa-integration-verify-token';

const IDS = {
  admin: '10000000-0000-4000-8000-000000000001',
  noPermAdmin: '10000000-0000-4000-8000-000000000002',
  customerA: '20000000-0000-4000-8000-000000000001',
  customerB: '20000000-0000-4000-8000-000000000002',
  cat: '30000000-0000-4000-8000-000000000001',
  prodA: '40000000-0000-4000-8000-000000000001',
  prodUnpriced: '40000000-0000-4000-8000-000000000002',
  prodDraft: '40000000-0000-4000-8000-000000000003',
  pmCod: '50000000-0000-4000-8000-000000000001',
};

function signMeta(body: unknown, secret = WA_APP_SECRET) {
  const raw = JSON.stringify(body);
  const sig = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return { raw, sig };
}

function createStatefulMockDb() {
  const store: StoreSettings = {
    storeNameEn: 'Tawreed Plus',
    storeNameAr: 'توريد بلس',
    currency: 'YER',
    taxRatePercent: 0,
    vatNumber: null,
    commercialRegistration: null,
    defaultShippingFee: '0.00',
    freeShippingThreshold: null,
    maxQuantityPerItem: 20,
    addressEn: 'Aden - Khormaksar',
    addressAr: 'عدن - خور مكسر',
    logoUrl: null,
    yerAmountsConfirmed: true,
  };

  const appSettings: Array<{ key: string; value: any }> = [
    { key: 'CONTACT_INFO', value: { whatsapp: '+967770000111', phone: '02238214', email: 'sales@tawreedpluse.ye' } },
  ];
  const orderInvoices: any[] = [];
  const storedUploads: any[] = [];

  const categories = [{ id: IDS.cat, nameEn: 'Paper', nameAr: 'ورقيات', slug: 'paper', isActive: true, deletedAt: null }];
  const products: any[] = [
    {
      id: IDS.prodA,
      sku: 'A4-DOUBLE-A',
      slug: 'double-a-a4',
      nameEn: 'Double A Copy Paper A4',
      nameAr: 'ورق تصوير دبل ايه A4',
      shortDescEn: '80gsm 500 sheets',
      shortDescAr: '80 جرام 500 ورقة',
      descriptionEn: 'Premium A4 paper',
      descriptionAr: 'ورق تصوير ممتاز A4',
      categoryId: IDS.cat,
      category: categories[0],
      subcategory: null,
      brand: null,
      currency: Currency.YER,
      purchasePrice: D('3000.00'),
      sellingPrice: D('4500.00'),
      discountPrice: null,
      purchasePriceYER: D('3000.00'),
      sellingPriceYER: D('4500.00'),
      discountPriceYER: null,
      stockQuantity: 10,
      reservedQuantity: 0,
      minStockAlert: 2,
      status: ProductStatus.ACTIVE,
      isFeatured: true,
      isBestSeller: false,
      isNewArrival: true,
      soldCount: 0,
      deletedAt: null,
      images: [{ id: 'img-1', url: '/images/products/paper/a4.png', altText: 'A4', sortOrder: 0, isPrimary: true, role: 'MAIN', mediaType: 'IMAGE', variantId: null }],
      variants: [],
      createdAt: new Date(),
    },
    {
      id: IDS.prodUnpriced,
      sku: 'UNPRICED-SAR',
      slug: 'unpriced-sar',
      nameEn: 'Unpriced SAR Paper',
      nameAr: 'ورق غير مسعر',
      shortDescEn: null,
      shortDescAr: null,
      descriptionEn: '',
      descriptionAr: '',
      categoryId: IDS.cat,
      category: categories[0],
      subcategory: null,
      brand: null,
      currency: Currency.SAR,
      purchasePrice: D('10.00'),
      sellingPrice: D('20.00'),
      discountPrice: null,
      purchasePriceYER: null,
      sellingPriceYER: null,
      discountPriceYER: null,
      stockQuantity: 10,
      reservedQuantity: 0,
      minStockAlert: 2,
      status: ProductStatus.ACTIVE,
      isFeatured: false,
      isBestSeller: false,
      isNewArrival: false,
      soldCount: 0,
      deletedAt: null,
      images: [],
      variants: [],
      createdAt: new Date(),
    },
    {
      id: IDS.prodDraft,
      sku: 'DRAFT-ITEM',
      slug: 'draft-item',
      nameEn: 'Draft Item',
      nameAr: 'منتج مسودة',
      shortDescEn: null,
      shortDescAr: null,
      descriptionEn: '',
      descriptionAr: '',
      categoryId: IDS.cat,
      category: categories[0],
      subcategory: null,
      brand: null,
      currency: Currency.YER,
      purchasePrice: D('1000.00'),
      sellingPrice: D('2000.00'),
      discountPrice: null,
      purchasePriceYER: D('1000.00'),
      sellingPriceYER: D('2000.00'),
      discountPriceYER: null,
      stockQuantity: 10,
      reservedQuantity: 0,
      minStockAlert: 2,
      status: ProductStatus.DRAFT,
      isFeatured: false,
      isBestSeller: false,
      isNewArrival: false,
      soldCount: 0,
      deletedAt: null,
      images: [],
      variants: [],
      createdAt: new Date(),
    },
  ];

  const customers: any[] = [
    {
      id: IDS.customerB,
      fullName: 'Other Customer',
      phone: '+967733333333',
      email: null,
      passwordHash: 'hash',
      status: CustomerStatus.ACTIVE,
      qualificationStatus: WholesaleQualificationStatus.ELIGIBLE,
      isWholesaleBuyer: true,
      businessName: 'Al-Noor Wholesale',
      businessAddress: 'Aden - Crater',
      qualificationNotes: null,
      qualifiedAt: new Date(),
      qualificationReviewedAt: new Date(),
      qualificationReviewedBy: IDS.admin,
      orderCount: 1,
      totalSpend: D('0.00'),
      lastOrderAt: null,
      lastLoginAt: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const waCustomers: any[] = [];
  const conversations: any[] = [];
  const messages: any[] = [];
  const webhookEvents: any[] = [];
  const toolLogs: any[] = [];
  const auditLogs: any[] = [];
  const cartItems: any[] = [];
  const orders: any[] = [
    {
      id: 'ord-b-1',
      orderNumber: 'TWD-261227-90001',
      customerId: IDS.customerB,
      status: OrderStatus.CONFIRMED,
      stockState: StockState.DEDUCTED,
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      subtotal: D('4500.00'),
      discountAmount: D('0.00'),
      shippingFee: D('0.00'),
      deliveryFeeSnapshot: D('0.00'),
      taxAmount: D('0.00'),
      paymentFeeSnapshot: D('0.00'),
      totalAmount: D('4500.00'),
      paidAmount: D('0.00'),
      refundedAmount: D('0.00'),
      currency: 'YER',
      paymentMethod: PaymentMethod.CASH_ON_DELIVERY,
      paymentMethodId: IDS.pmCod,
      paymentStatus: PaymentStatus.UNPAID,
      shippingAddress: { city: 'Aden' },
      items: [{ productNameEn: 'Secret B Item', productNameAr: 'منتج ب', variantTitle: null, sku: 'SEC-B', quantity: 1, unitPrice: D('4500.00'), totalPrice: D('4500.00') }],
      placedAt: new Date(),
    },
  ];
  const deliverySettings = [
    {
      id: 'ds-home',
      method: DeliveryMethod.HOME_DELIVERY,
      nameEn: 'Home Delivery',
      nameAr: 'توصيل للمنزل',
      descriptionEn: 'Home delivery',
      descriptionAr: 'توصيل للمنزل',
      fee: D('0.00'),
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
      descriptionEn: 'Pickup point',
      descriptionAr: 'نقطة استلام',
      fee: D('0.00'),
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
      descriptionEn: 'Custom location',
      descriptionAr: 'موقع مخصص',
      fee: D('1500.00'),
      isEnabled: true,
      sortOrder: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const paymentMethods = [
    {
      id: IDS.pmCod,
      code: 'cod',
      type: PaymentMethodType.CASH,
      legacyMethod: PaymentMethod.CASH_ON_DELIVERY,
      nameEn: 'Cash on Delivery',
      nameAr: 'الدفع عند الاستلام',
      providerNameEn: null,
      providerNameAr: null,
      descriptionEn: 'Pay cash on delivery',
      descriptionAr: 'ادفع نقداً عند الاستلام',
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
      autoMarkPaidOnDelivery: true,
      isActive: true,
      sortOrder: 0,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  // Serialize transaction locks for concurrent order tests.
  let txChain = Promise.resolve();

  const txClient: any = {
    $queryRaw: jest.fn(async (query: any) => {
      const strings = Array.isArray(query?.strings) ? query.strings : Array.isArray(query) ? query : [String(query ?? '')];
      const sql = strings.join(' ');
      if (sql.includes('FROM products')) {
        return products
          .filter((p) => p.deletedAt === null)
          .map((p) => ({
            id: p.id,
            sku: p.sku,
            nameEn: p.nameEn,
            nameAr: p.nameAr,
            stockQuantity: p.stockQuantity,
            reservedQuantity: p.reservedQuantity,
            minStockAlert: p.minStockAlert,
            currency: p.currency,
            purchasePrice: p.purchasePrice,
            purchasePriceYER: p.purchasePriceYER,
          }));
      }
      return [];
    }),
    $executeRaw: jest.fn(async (query: any, ...args: any[]) => {
      const strings = Array.isArray(query?.strings) ? query.strings : Array.isArray(query) ? query : [String(query ?? '')];
      const vals = Array.isArray(query?.values) ? query.values : args;
      const sql = strings.join(' ');
      if (sql.includes('UPDATE products SET "reservedQuantity"') && vals.length >= 2) {
        const [delta, productId] = vals as [number, string];
        const p = products.find((x) => x.id === productId);
        if (p) {
          p.reservedQuantity = Math.max(0, p.reservedQuantity + Number(delta));
          return 1;
        }
      }
      return 0;
    }),
    product: {
      fields: { reservedQuantity: 'reservedQuantity' },
      findMany: jest.fn(async ({ where }: any) => {
        const matchNode = (p: any, node: any): boolean => {
          if (!node) return true;
          if (Array.isArray(node.AND)) return node.AND.every((n: any) => matchNode(p, n));
          if (Array.isArray(node.OR)) return node.OR.some((n: any) => matchNode(p, n));
          if (node.id?.in && !node.id.in.includes(p.id)) return false;
          if (node.deletedAt === null && p.deletedAt !== null) return false;
          if (node.status && p.status !== node.status) return false;
          if (node.sellingPriceYER?.not === null && p.sellingPriceYER === null) return false;
          if (node.category?.isActive && !p.category.isActive) return false;
          if (node.stockQuantity?.gt && !(p.stockQuantity > p.reservedQuantity)) return false;
          if (node.nameEn?.contains) return p.nameEn.toLowerCase().includes(String(node.nameEn.contains).toLowerCase());
          if (node.nameAr?.contains) return p.nameAr.includes(String(node.nameAr.contains));
          if (node.sku?.contains) return p.sku.toLowerCase().includes(String(node.sku.contains).toLowerCase());
          if (node.shortDescEn?.contains) return (p.shortDescEn ?? '').toLowerCase().includes(String(node.shortDescEn.contains).toLowerCase());
          if (node.shortDescAr?.contains) return (p.shortDescAr ?? '').includes(String(node.shortDescAr.contains));
          return true;
        };
        return products.filter((p) => matchNode(p, where));
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          products.find((p) => {
            if (where?.id && p.id !== where.id) return false;
            if (where?.OR) {
              const ok = where.OR.some((c: any) => (c.id && p.id === c.id) || (c.slug && p.slug === c.slug));
              if (!ok) return false;
            }
            if (where?.deletedAt === null && p.deletedAt !== null) return false;
            if (where?.status && p.status !== where.status) return false;
            if (where?.sellingPriceYER?.not === null && p.sellingPriceYER === null) return false;
            return true;
          }) ?? null
        );
      }),
      findUnique: jest.fn(async ({ where }: any) => products.find((p) => p.id === where.id) ?? null),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const p = products.find((x) => x.id === where.id);
        if (!p) throw new Error('Product not found');
        return p;
      }),
      count: jest.fn(async ({ where }: any) => {
        return (await txClient.product.findMany({ where })).length;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const p = products.find((x) => x.id === where.id);
        if (!p) throw new Error('Product not found');
        if (data.reservedQuantity?.increment) p.reservedQuantity += data.reservedQuantity.increment;
        if (data.reservedQuantity?.decrement) p.reservedQuantity -= data.reservedQuantity.decrement;
        return p;
      }),
    },
    productVariant: {
      count: jest.fn(async () => 0),
    },
    category: {
      findMany: jest.fn(async () => categories),
      findFirst: jest.fn(async () => null),
    },
    customer: {
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          customers.find((c) => {
            if (where?.id && c.id !== where.id) return false;
            if (where?.phone?.in && !where.phone.in.includes(c.phone)) return false;
            if (where?.deletedAt === null && c.deletedAt !== null) return false;
            return true;
          }) ?? null
        );
      }),
      findUnique: jest.fn(async ({ where }: any) => customers.find((c) => c.id === where.id) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          orderCount: 0,
          totalSpend: D('0.00'),
          lastOrderAt: null,
          lastLoginAt: null,
          qualificationStatus: WholesaleQualificationStatus.NEW,
          isWholesaleBuyer: null,
          businessName: null,
          businessAddress: null,
          qualificationNotes: null,
          qualifiedAt: null,
          qualificationReviewedAt: null,
          qualificationReviewedBy: null,
          deletedAt: null,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        customers.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const c = customers.find((x) => x.id === where.id);
        if (!c) return null;
        if (data.orderCount?.increment) c.orderCount += data.orderCount.increment;
        const copy = { ...data };
        delete copy.orderCount;
        Object.assign(c, copy, { updatedAt: new Date() });
        return c;
      }),
    },
    customerAddress: {
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
    },
    deliverySettings: {
      findUnique: jest.fn(async ({ where }: any) => deliverySettings.find((d) => d.method === where.method) ?? null),
      findMany: jest.fn(async () => deliverySettings),
      upsert: jest.fn(async ({ where, create }: any) => {
        const existing = deliverySettings.find((d) => d.method === where.method);
        if (existing) return existing;
        const row = { id: randomUUID(), ...create, createdAt: new Date(), updatedAt: new Date() };
        deliverySettings.push(row);
        return row;
      }),
    },
    pickupPoint: {
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    },
    paymentMethodConfig: {
      findMany: jest.fn(async () => paymentMethods),
      findUnique: jest.fn(async ({ where }: any) => paymentMethods.find((p) => p.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: any) => paymentMethods.find((p) => !where.legacyMethod || p.legacyMethod === where.legacyMethod) ?? null),
    },
    cartItem: {
      findMany: jest.fn(async ({ where }: any) => {
        return cartItems
          .filter((ci) => ci.customerId === where.customerId)
          .map((ci) => ({
            ...ci,
            product: products.find((p) => p.id === ci.productId),
            variant: null,
          }));
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          cartItems.find(
            (ci) => ci.customerId === where.customerId && ci.productId === where.productId && ci.variantId === (where.variantId ?? null),
          ) ?? null
        );
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), ...data, createdAt: new Date(), updatedAt: new Date() };
        cartItems.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = cartItems.find((ci) => ci.id === where.id);
        if (row) Object.assign(row, data, { updatedAt: new Date() });
        return row;
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        let count = 0;
        for (let i = cartItems.length - 1; i >= 0; i--) {
          const ci = cartItems[i];
          if (ci.customerId === where.customerId && (!where.id || ci.id === where.id)) {
            cartItems.splice(i, 1);
            count++;
          }
        }
        return { count };
      }),
    },
    order: {
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          orders.find((o) => {
            if (where.id && o.id !== where.id) return false;
            if (where.customerId && o.customerId !== where.customerId) return false;
            if (where.idempotencyKey && o.idempotencyKey !== where.idempotencyKey) return false;
            if (where.orderNumber && o.orderNumber !== where.orderNumber) return false;
            return true;
          }) ?? null
        );
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const row = orders.find((o) => o.id === where.id);
        if (!row) return null;
        const customer = customers.find((c) => c.id === row.customerId);
        const wc = waCustomers.find((w) => w.customerId === row.customerId) ?? null;
        return {
          ...row,
          customer: customer ? { ...customer, whatsappAccount: wc } : null,
        };
      }),
      findMany: jest.fn(async ({ where }: any) => orders.filter((o) => !where?.customerId || o.customerId === where.customerId)),
      groupBy: jest.fn(async () => []),
      aggregate: jest.fn(async () => ({ _sum: { totalAmount: D('0.00') }, _count: 0 })),
      create: jest.fn(async ({ data }: any) => {
        if (data.idempotencyKey && orders.some((o) => o.idempotencyKey === data.idempotencyKey)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: '5.22.0' });
        }
        const row = {
          id: randomUUID(),
          ...data,
          items: data.items?.create ?? [],
          statusHistory: data.statusHistory?.create ? [data.statusHistory.create] : [],
          payments: [],
          pickupPoint: null,
          paymentMethodConfig: paymentMethods[0],
          customer: customers.find((c) => c.id === data.customerId),
          placedAt: new Date(),
          updatedAt: new Date(),
        };
        orders.push(row);
        return row;
      }),
    },
    whatsAppCustomer: {
      findUnique: jest.fn(async ({ where }: any) => {
        const w = waCustomers.find((x) => (where.waId ? x.waId === where.waId : x.id === where.id));
        if (!w) return null;
        return { ...w, customer: customers.find((c) => c.id === w.customerId) };
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), ...data, createdAt: new Date(), updatedAt: new Date() };
        waCustomers.push(row);
        return { ...row, customer: customers.find((c) => c.id === row.customerId) };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const w = waCustomers.find((x) => x.id === where.id);
        if (w) Object.assign(w, data, { updatedAt: new Date() });
        return w;
      }),
    },
    whatsAppConversation: {
      findFirst: jest.fn(async ({ where }: any) => {
        const matches = conversations
          .filter((c) => {
            if (where?.id && c.id !== where.id) return false;
            if (where?.waCustomerId && c.waCustomerId !== where.waCustomerId) return false;
            if (where?.status?.in && !where.status.in.includes(c.status)) return false;
            if (where?.waCustomer?.customer?.deletedAt === null) {
              const wc = waCustomers.find((x) => x.id === c.waCustomerId);
              const cu = wc ? customers.find((u) => u.id === wc.customerId) : null;
              if (!cu || cu.deletedAt !== null) return false;
            }
            return true;
          })
          .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
        const hit = matches[0];
        if (!hit) return null;
        const wc = waCustomers.find((x) => x.id === hit.waCustomerId);
        return {
          ...hit,
          waCustomer: wc ? { ...wc, customer: customers.find((cu) => cu.id === wc.customerId) ?? null } : null,
          _count: {
            messages: messages.filter((m) => m.conversationId === hit.id).length,
            aiToolLogs: toolLogs.filter((t) => t.conversationId === hit.id).length,
          },
        };
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const c = conversations.find((x) => x.id === where.id);
        if (!c) return null;
        const wc = waCustomers.find((x) => x.id === c.waCustomerId);
        return {
          ...c,
          waCustomer: wc ? { ...wc, customer: customers.find((cu) => cu.id === wc.customerId) } : null,
          messages: messages.filter((m) => m.conversationId === c.id),
          aiToolLogs: toolLogs.filter((t) => t.conversationId === c.id),
        };
      }),
      findMany: jest.fn(async ({ where, skip = 0, take }: any = {}) => {
        const matchesConv = (c: any) => {
          const wc = waCustomers.find((x) => x.id === c.waCustomerId);
          const cu = wc ? customers.find((u) => u.id === wc.customerId) : null;
          if (where?.waCustomer?.customer?.deletedAt === null && (!cu || cu.deletedAt !== null)) return false;
          if (where?.status && c.status !== where.status) return false;
          if (where?.lastMessageAt?.gte && c.lastMessageAt < where.lastMessageAt.gte) return false;
          if (where?.lastMessageAt?.lte && c.lastMessageAt > where.lastMessageAt.lte) return false;
          if (where?.messages?.some) {
            const cond = where.messages.some;
            const hasUnread = messages.some(
              (m) =>
                m.conversationId === c.id &&
                (!cond.direction || m.direction === cond.direction) &&
                (!cond.status?.not || m.status !== cond.status.not),
            );
            if (!hasUnread) return false;
          }
          if (Array.isArray(where?.OR)) {
            const ok = where.OR.some((clause: any) => {
              const target = clause.waCustomer;
              if (!target || !wc) return false;
              if (target.profileName?.contains) {
                return (wc.profileName ?? '').toLowerCase().includes(String(target.profileName.contains).toLowerCase());
              }
              if (target.phone?.contains) {
                return (wc.phone ?? '').toLowerCase().includes(String(target.phone.contains).toLowerCase());
              }
              if (target.waId?.contains) {
                return (wc.waId ?? '').toLowerCase().includes(String(target.waId.contains).toLowerCase());
              }
              if (target.customer?.fullName?.contains && cu) {
                return (cu.fullName ?? '').toLowerCase().includes(String(target.customer.fullName.contains).toLowerCase());
              }
              if (target.customer?.phone?.contains && cu) {
                return (cu.phone ?? '').toLowerCase().includes(String(target.customer.phone.contains).toLowerCase());
              }
              if (target.customer?.businessName?.contains && cu) {
                return (cu.businessName ?? '').toLowerCase().includes(String(target.customer.businessName.contains).toLowerCase());
              }
              return false;
            });
            if (!ok) return false;
          }
          return true;
        };

        const filtered = conversations
          .filter(matchesConv)
          .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
        const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
        return sliced.map((c) => {
          const wc = waCustomers.find((x) => x.id === c.waCustomerId);
          const convMsgs = messages
            .filter((m) => m.conversationId === c.id)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          return {
            ...c,
            waCustomer: wc ? { ...wc, customer: customers.find((cu) => cu.id === wc.customerId) ?? null } : null,
            messages: convMsgs.slice(0, 1),
            _count: {
              messages: convMsgs.length,
              aiToolLogs: toolLogs.filter((t) => t.conversationId === c.id).length,
            },
          };
        });
      }),
      count: jest.fn(async ({ where }: any = {}) => {
        const rows = await txClient.whatsAppConversation.findMany({ where });
        return rows.length;
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), draftCheckout: null, lastOrderId: null, lastMessageAt: new Date(), ...data, createdAt: new Date(), updatedAt: new Date() };
        conversations.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const c = conversations.find((x) => x.id === where.id);
        if (c) Object.assign(c, data, { updatedAt: new Date() });
        return c;
      }),
    },
    whatsAppMessage: {
      findUnique: jest.fn(async ({ where }: any) => messages.find((m) => m.externalMessageId === where.externalMessageId) ?? null),
      findMany: jest.fn(async ({ where, orderBy, skip = 0, take }: any) => {
        const list = messages.filter((m) => m.conversationId === where.conversationId && (!where.textBody?.not || m.textBody));
        const primaryOrder = Array.isArray(orderBy) ? orderBy[0]?.createdAt : orderBy?.createdAt;
        if (primaryOrder === 'asc') {
          const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
          return take !== undefined ? sorted.slice(skip, skip + take) : sorted.slice(skip);
        }
        if (primaryOrder === 'desc' && skip !== undefined && take !== undefined && !where.textBody?.not) {
          const sorted = [...list].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
          return sorted.slice(skip, skip + take);
        }
        return list.slice(-(take ?? 10)).reverse();
      }),
      count: jest.fn(async ({ where }: any) => {
        return messages.filter(
          (m) =>
            (!where?.conversationId || m.conversationId === where.conversationId) &&
            (!where?.direction || m.direction === where.direction) &&
            (!where?.status?.not || m.status !== where.status.not),
        ).length;
      }),
      groupBy: jest.fn(async ({ where }: any) => {
        const convIds: string[] = where?.conversationId?.in ?? [];
        return convIds
          .map((cid) => ({
            conversationId: cid,
            _count: {
              _all: messages.filter(
                (m) =>
                  m.conversationId === cid &&
                  (!where?.direction || m.direction === where.direction) &&
                  (!where?.status?.not || m.status !== where.status.not),
              ).length,
            },
          }))
          .filter((g) => g._count._all > 0);
      }),
      create: jest.fn(async ({ data }: any) => {
        if (data.externalMessageId && messages.some((m) => m.externalMessageId === data.externalMessageId)) {
          throw new Prisma.PrismaClientKnownRequestError('Duplicate wamid', { code: 'P2002', clientVersion: '5.22.0' });
        }
        const row = { id: randomUUID(), status: WhatsAppMessageStatus.RECEIVED, ...data, createdAt: new Date(), updatedAt: new Date() };
        messages.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const m = messages.find((x) => x.id === where.id);
        if (m) Object.assign(m, data, { updatedAt: new Date() });
        return m;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const m of messages) {
          if (
            (!where?.conversationId || m.conversationId === where.conversationId) &&
            (!where?.direction || m.direction === where.direction) &&
            (!where?.status?.not || m.status !== where.status.not)
          ) {
            Object.assign(m, data, { updatedAt: new Date() });
            count++;
          }
        }
        return { count };
      }),
    },
    whatsAppWebhookEvent: {
      create: jest.fn(async ({ data }: any) => {
        if (webhookEvents.some((e) => e.dedupKey === data.dedupKey)) {
          throw new Prisma.PrismaClientKnownRequestError('Duplicate dedupKey', { code: 'P2002', clientVersion: '5.22.0' });
        }
        const row = { id: randomUUID(), attempts: 0, lastError: null, processedAt: null, ...data, createdAt: new Date(), updatedAt: new Date() };
        webhookEvents.push(row);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const e of webhookEvents) {
          if (e.id === where.id && (!where.status?.in || where.status.in.includes(e.status))) {
            if (data.status) e.status = data.status;
            if (data.attempts?.increment) e.attempts += data.attempts.increment;
            count++;
          }
        }
        return { count };
      }),
      findUnique: jest.fn(async ({ where }: any) => webhookEvents.find((e) => e.id === where.id) ?? null),
      findMany: jest.fn(async () => [...webhookEvents]),
      count: jest.fn(async () => webhookEvents.length),
      update: jest.fn(async ({ where, data }: any) => {
        const e = webhookEvents.find((x) => x.id === where.id);
        if (e) {
          if (data.attempts?.increment) e.attempts += data.attempts.increment;
          const rest = { ...data };
          delete rest.attempts;
          Object.assign(e, rest, { updatedAt: new Date() });
        }
        return e;
      }),
    },
    aiToolLog: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), ...data, createdAt: new Date() };
        toolLogs.push(row);
        return row;
      }),
    },
    auditLog: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), ...data, createdAt: new Date() };
        auditLogs.push(row);
        return row;
      }),
    },
    adminNote: { create: jest.fn(async ({ data }: any) => ({ id: randomUUID(), ...data })) },
    appSetting: {
      findUnique: jest.fn(async ({ where }: any) => appSettings.find((s) => s.key === where.key) ?? null),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const idx = appSettings.findIndex((s) => s.key === where.key);
        if (idx >= 0) {
          appSettings[idx] = { ...appSettings[idx], ...update, updatedAt: new Date() };
          return appSettings[idx];
        }
        const row = { id: randomUUID(), ...create, createdAt: new Date(), updatedAt: new Date() };
        appSettings.push(row);
        return row;
      }),
    },
    orderInvoice: {
      findUnique: jest.fn(async ({ where }: any) => orderInvoices.find((i) => i.orderId === where.orderId || i.id === where.id) ?? null),
      create: jest.fn(async ({ data }: any) => {
        if (orderInvoices.some((i) => i.orderId === data.orderId)) {
          throw new Prisma.PrismaClientKnownRequestError('Duplicate invoice', { code: 'P2002', clientVersion: '5.22.0' });
        }
        const row = {
          id: randomUUID(),
          customerDeliveryStatus: InvoiceDeliveryStatus.PENDING,
          adminDeliveryStatus: InvoiceDeliveryStatus.PENDING,
          customerAttempts: 0,
          adminAttempts: 0,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        orderInvoices.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const inv = orderInvoices.find((i) => i.id === where.id);
        if (!inv) return null;
        if (data.customerAttempts?.increment) inv.customerAttempts += data.customerAttempts.increment;
        if (data.adminAttempts?.increment) inv.adminAttempts += data.adminAttempts.increment;
        const rest = { ...data };
        delete rest.customerAttempts;
        delete rest.adminAttempts;
        Object.assign(inv, rest, { updatedAt: new Date() });
        return inv;
      }),
    },
    storedUpload: {
      findUnique: jest.fn(async ({ where }: any) => storedUploads.find((u) => u.key === where.key) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), ...data, createdAt: new Date() };
        storedUploads.push(row);
        return row;
      }),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    $transaction: async (arg: any) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      const run = txChain.then(() => arg(txClient));
      txChain = run.catch(() => undefined);
      return run;
    },
  };

  return { db: txClient, state: { store, appSettings, orderInvoices, storedUploads, products, customers, waCustomers, conversations, messages, webhookEvents, toolLogs, auditLogs, cartItems, orders, deliverySettings } };
}

describe('WhatsApp AI Commerce Integration', () => {
  let app: NestExpressApplication;
  let jwt: JwtService;
  let mock: ReturnType<typeof createStatefulMockDb>;
  let ordersService: OrdersService;
  let toolsService: WhatsAppCommerceToolsService;
  let fetchCalls: Array<{ url: string; body: any }> = [];
  let geminiHandler: (payload: any) => { status?: number; body: any };
  let waDocumentShouldFail = false;
  let fetchSpy: jest.SpyInstance;
  let savedEnv: Record<string, string | undefined>;
  let qualificationService: WholesaleQualificationService;
  let customersService: CustomersService;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  beforeEach(async () => {
    savedEnv = { ...process.env };
    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://unused@localhost/unused',
      JWT_ACCESS_SECRET: JWT_SECRET,
      PUBLIC_URL: 'https://api.tawreedpluse.ye',
      REDIS_URL: '',
      GEMINI_AI_ENABLED: 'true',
      GEMINI_API_KEY: 'test-gemini-key',
      GEMINI_AI_MODEL: 'gemini-flash-lite-latest',
      WHATSAPP_ENABLED: 'true',
      WHATSAPP_VERIFY_TOKEN: WA_VERIFY_TOKEN,
      WHATSAPP_APP_SECRET: WA_APP_SECRET,
      WHATSAPP_ACCESS_TOKEN: 'test-wa-token',
      WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      WHATSAPP_PROCESSING_MODE: 'inline',
    });

    mock = createStatefulMockDb();
    fetchCalls = [];
    waDocumentShouldFail = false;
    geminiHandler = () => ({ body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ replyText: 'أهلاً بك!' }) }] }, finishReason: 'STOP' }] } });

    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input: any, init?: RequestInit) => {
      const url = String(input);
      let body: any = null;
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      } else if (init?.body) {
        body = { multipart: true };
      }
      fetchCalls.push({ url, body });

      if (url.includes('generativelanguage.googleapis.com')) {
        const res = geminiHandler(body);
        const status = res.status ?? 200;
        return new Response(JSON.stringify(res.body), { status, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('graph.facebook.com') && url.endsWith('/media')) {
        return new Response(JSON.stringify({ id: 'wa-media-pdf-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('graph.facebook.com')) {
        if (waDocumentShouldFail && body?.type === 'document') {
          return new Response(JSON.stringify({ error: { message: 'Temporary WA media send outage' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({ messages: [{ id: `wamid.out.${fetchCalls.length}` }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [configuration], cache: false }),
        JwtModule.register({
          global: true,
          secret: JWT_SECRET,
          signOptions: { issuer: JWT_ISSUER, algorithm: 'HS256' },
          verifyOptions: { issuer: [...JWT_ACCEPTED_ISSUERS], algorithms: ['HS256'] },
        }),
      ],
      controllers: [WhatsAppWebhookController, AdminWhatsAppController, AdminCustomersController, ProductsController],
      providers: [
        CacheService,
        { provide: QueueService, useValue: { driver: 'inline', register: jest.fn(), add: jest.fn() } },
        StorageService,
        GeminiAiClient,
        ProductsPublicService,
        InventoryService,
        CartService,
        DeliveryService,
        PaymentMethodsService,
        CouponsService,
        OrdersService,
        CustomersService,
        { provide: TokenService, useValue: { revokeAllFor: jest.fn(async () => undefined) } },
        WhatsAppClient,
        WhatsAppCustomerService,
        WholesaleQualificationService,
        InvoicePdfService,
        WhatsAppCommerceToolsService,
        GeminiCommerceService,
        WhatsAppService,
        { provide: PrismaService, useValue: mock.db },
        { provide: SettingsService, useValue: { getStore: jest.fn(async () => mock.state.store) } },
        { provide: ExchangeRateService, useValue: { lockedRate: jest.fn(async () => null) } },
        { provide: NotificationsService, useValue: { notifyAdmins: jest.fn(async () => undefined), notifyCustomer: jest.fn(async () => undefined) } },
        {
          provide: AccessControlService,
          useValue: {
            invalidateCustomer: jest.fn(async () => undefined),
            loadCustomer: async (id: string) => {
              const c = mock.state.customers.find((cu) => cu.id === id);
              if (!c || c.deletedAt || c.status !== CustomerStatus.ACTIVE) return null;
              return {
                type: 'customer',
                id,
                email: c.email ?? null,
                fullName: c.fullName,
                qualificationStatus: c.qualificationStatus,
              };
            },
            loadAdmin: async (id: string) =>
              id === IDS.admin
                ? {
                    type: 'admin',
                    id,
                    email: 'admin@tawreedpluse.ye',
                    fullName: 'Admin',
                    roles: ['ADMIN'],
                    permissions: ['whatsapp:view', 'orders:view', 'customers:view', 'customers:update'],
                  }
                : { type: 'admin', id, email: 'noperm@tawreedpluse.ye', fullName: 'NoPerm', roles: ['VIEWER'], permissions: [] },
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
    app.setGlobalPrefix('api/v1');
    app.useBodyParser('json', {
      limit: '1mb',
      verify: (req: IncomingMessage & { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
        req.rawBody = buf;
      },
    });
    app.useGlobalPipes(createValidationPipe());
    await app.init();

    jwt = moduleRef.get(JwtService);
    ordersService = moduleRef.get(OrdersService);
    toolsService = moduleRef.get(WhatsAppCommerceToolsService);
    qualificationService = moduleRef.get(WholesaleQualificationService);
    customersService = moduleRef.get(CustomersService);
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    process.env = savedEnv;
    await app.close();
  });

  it('verifies Meta webhook GET challenge and rejects invalid verify tokens', async () => {
    const ok = await request(app.getHttpServer())
      .get('/api/v1/whatsapp/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': WA_VERIFY_TOKEN, 'hub.challenge': 'challenge-12345' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('challenge-12345');

    const bad = await request(app.getHttpServer())
      .get('/api/v1/whatsapp/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'challenge-12345' });
    expect(bad.status).toBe(403);
  });

  it('rejects missing or invalid X-Hub-Signature-256 on POST webhook', async () => {
    const payload = { object: 'whatsapp_business_account', entry: [] };
    const noSig = await request(app.getHttpServer()).post('/api/v1/whatsapp/webhook').send(payload);
    expect(noSig.status).toBe(401);

    const badSig = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', `sha256=${'a'.repeat(64)}`)
      .send(payload);
    expect(badSig.status).toBe(401);
  });

  it('runs the full Arabic qualification + WhatsApp shopping flow, generates PDF invoices for customer & admin, and deduplicates retries', async () => {
    await mock.db.appSetting.upsert({
      where: { key: 'WHATSAPP_CONTROLS' },
      create: { key: 'WHATSAPP_CONTROLS', value: { manualSendEnabled: true, autoReplyEnabled: true }, isPublic: false },
      update: { value: { manualSendEnabled: true, autoReplyEnabled: true } },
    });
    const sendSignedWebhook = async (id: string, body: Record<string, any>) => {
      const payload = {
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: { contacts: [{ wa_id: '967771918046', profile: { name: 'أنور' } }], messages: [{ id, from: '967771918046', ...body }] } }] }],
      };
      const signed = signMeta(payload);
      return request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', signed.sig)
        .set('Content-Type', 'application/json')
        .send(signed.raw);
    };

    // Step 0: Mandatory 3-question wholesale qualification before Gemini or wholesale prices run
    const q1 = await sendSignedWebhook('wamid.qual.1', { type: 'text', text: { body: 'مرحباً' } });
    expect(q1.status).toBe(200);
    expect(fetchCalls.some((c) => c.url.includes('generativelanguage.googleapis.com'))).toBe(false);

    const q2 = await sendSignedWebhook('wamid.qual.2', {
      type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id: 'QUAL_YES', title: 'نعم، صاحب محل/جملة' } },
    });
    expect(q2.status).toBe(200);
    expect(mock.state.customers[1].qualificationStatus).toBe(WholesaleQualificationStatus.QUALIFICATION_PENDING);

    await sendSignedWebhook('wamid.qual.3', { type: 'text', text: { body: 'مكتبة النور التجارية' } });
    await sendSignedWebhook('wamid.qual.4', { type: 'text', text: { body: 'عدن - خور مكسر - شارع المطار' } });
    expect(mock.state.customers[1].qualificationStatus).toBe(WholesaleQualificationStatus.ELIGIBLE);
    expect(mock.state.customers[1].businessName).toBe('مكتبة النور التجارية');
    expect(fetchCalls.some((c) => c.url.includes('generativelanguage.googleapis.com'))).toBe(false);

    let turn = 0;
    geminiHandler = (reqBody) => {
      turn++;
      const lastParts = reqBody.contents[reqBody.contents.length - 1].parts;
      const hasToolResp = lastParts.some((p: any) => p.functionResponse);

      // Turn 1: Customer asks for A4 paper -> Gemini calls search_products
      if (turn === 1 && !hasToolResp) {
        return {
          body: {
            candidates: [
              {
                content: {
                  parts: [{ functionCall: { id: 'fc-1', name: 'search_products', args: { query: 'A4' } } }],
                },
              },
            ],
          },
        };
      }
      if (turn === 2 && hasToolResp) {
        const searchToolRes = lastParts[0].functionResponse.response.result;
        // Verify unpriced and draft products are excluded from search results
        expect(searchToolRes.products).toHaveLength(1);
        expect(searchToolRes.products[0].productId).toBe(IDS.prodA);
        return {
          body: {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        replyText: 'تفضل ورق دبل ايه A4 المتوفر لدينا بسعر 4500 ر.ي. هل ترغب بإضافة كرتون للسلة؟',
                        productIdsToShow: [IDS.prodA],
                        quickAction: 'NONE',
                      }),
                    },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
          },
        };
      }

      // Turn 2 of customer: wants 2 units delivered to Aden Khormaksar, Cash on Delivery -> Gemini calls add_to_cart + calculate_cart
      if (turn === 3 && !hasToolResp) {
        return {
          body: {
            candidates: [
              {
                content: {
                  parts: [{ functionCall: { id: 'fc-2', name: 'add_to_cart', args: { productId: IDS.prodA, quantity: 2 } } }],
                },
              },
            ],
          },
        };
      }
      if (turn === 4 && hasToolResp) {
        return {
          body: {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        id: 'fc-3',
                        name: 'calculate_cart',
                        args: {
                          deliveryMethod: 'HOME_DELIVERY',
                          city: 'عدن',
                          area: 'خور مكسر',
                          street: 'شارع المطار',
                          buildingDetails: 'مبنى 5',
                          contactPhone: '771918046',
                          instructions: 'بجانب البوابة الرئيسية',
                          paymentMethodId: IDS.pmCod,
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        };
      }
      return {
        body: {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      replyText: 'ملخص طلبك:\n2 × ورق دبل ايه A4\nالتوصيل: 0.00 ر.ي (مجاني)\nالإجمالي النهائي: 9000.00 ر.ي\nاضغط تأكيد لإتمام الطلب.',
                      quickAction: 'CONFIRM_ORDER',
                    }),
                  },
                ],
              },
              finishReason: 'STOP',
            },
          ],
        },
      };
    };

    // Step A: Search inbound message
    const msg1 = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: '967771918046', profile: { name: 'أنور' } }],
                messages: [{ id: 'wamid.in.1', from: '967771918046', type: 'text', text: { body: 'أريد ورق تصوير A4' } }],
              },
            },
          ],
        },
      ],
    };
    const signed1 = signMeta(msg1);
    const res1 = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', signed1.sig)
      .set('Content-Type', 'application/json')
      .send(signed1.raw);
    expect(res1.status).toBe(200);
    expect(res1.body.data).toMatchObject({ received: true, accepted: 1, duplicates: 0 });

    // Duplicate delivery of wamid.in.1 must be deduplicated
    const dup1 = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', signed1.sig)
      .set('Content-Type', 'application/json')
      .send(signed1.raw);
    expect(dup1.status).toBe(200);
    expect(dup1.body.data).toMatchObject({ received: true, accepted: 0, duplicates: 1 });

    // Verify product image was sent over Graph API with HTTPS URL & caption
    const waImageCall = fetchCalls.find((c) => c.url.includes('graph.facebook.com') && c.body?.type === 'image');
    expect(waImageCall).toBeDefined();
    expect(waImageCall!.body.image.link).toMatch(/^https:\/\//);
    expect(waImageCall!.body.image.caption).toContain('4500.00');

    // Step B: Add to cart + calculate quote
    const msg2 = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.in.2',
                    from: '967771918046',
                    type: 'text',
                    text: { body: 'أضف 2 مع توصيل عدن خور مكسر شارع المطار مبنى 5 الدفع عند الاستلام' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const signed2 = signMeta(msg2);
    const res2 = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', signed2.sig)
      .set('Content-Type', 'application/json')
      .send(signed2.raw);
    expect(res2.status).toBe(200);

    const conv = mock.state.conversations[0];
    expect(conv.status).toBe(WhatsAppConversationStatus.AWAITING_CONFIRMATION);
    const hash = conv.draftCheckout.confirmationHash;
    expect(hash).toBeTruthy();

    // Verify interactive Confirm/Cancel buttons were sent
    const confirmBtnMsg = fetchCalls.find(
      (c) => c.url.includes('graph.facebook.com') && c.body?.type === 'interactive' && c.body?.interactive?.action?.buttons?.[0]?.reply?.id === `CONFIRM_ORDER:${hash}`,
    );
    expect(confirmBtnMsg).toBeDefined();
    expect(confirmBtnMsg!.body.interactive.action.buttons[0].reply.id).toBe(`CONFIRM_ORDER:${hash}`);

    // Step C: Customer clicks Confirm Order button
    const msg3 = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.in.3',
                    from: '967771918046',
                    type: 'interactive',
                    interactive: { type: 'button_reply', button_reply: { id: `CONFIRM_ORDER:${hash}`, title: 'تأكيد الطلب' } },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const signed3 = signMeta(msg3);
    const res3 = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', signed3.sig)
      .set('Content-Type', 'application/json')
      .send(signed3.raw);
    expect(res3.status).toBe(200);

    // Order created with TWD- prefix, free delivery default total (9000.00), stock reserved (2), cart cleared, PDF sent to customer + Dashboard admin WhatsApp
    expect(mock.state.orders).toHaveLength(2); // 1 seeded B order + 1 new WA order
    const createdOrder = mock.state.orders[1];
    expect(createdOrder.orderNumber).toMatch(/^TWD-/);
    expect(createdOrder.totalAmount.toFixed(2)).toBe('9000.00');
    expect(mock.state.products[0].reservedQuantity).toBe(2);
    expect(mock.state.cartItems).toHaveLength(0);
    expect(mock.state.auditLogs.some((a) => a.entityType === 'WhatsAppOrder')).toBe(true);
    expect(mock.state.toolLogs.some((t) => t.toolName === 'confirm_order' && t.success)).toBe(true);
    expect(mock.state.orderInvoices).toHaveLength(1);
    expect(mock.state.orderInvoices[0]).toMatchObject({
      invoiceNumber: `INV-${createdOrder.orderNumber}`,
      customerDeliveryStatus: InvoiceDeliveryStatus.SENT,
      adminDeliveryStatus: InvoiceDeliveryStatus.SENT,
      adminPhone: '967770000111',
    });
    const docSends = fetchCalls.filter((c) => c.url.includes('graph.facebook.com') && c.body?.type === 'document');
    expect(docSends.map((d) => d.body.to)).toEqual(expect.arrayContaining(['967771918046', '967770000111']));

    // Step D: Duplicate confirmation attempt (new wamid clicking same old hash) must NOT create a second order
    const msg4 = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: 'wamid.in.4',
                    from: '967771918046',
                    type: 'interactive',
                    interactive: { type: 'button_reply', button_reply: { id: `CONFIRM_ORDER:${hash}`, title: 'تأكيد الطلب' } },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const signed4 = signMeta(msg4);
    await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', signed4.sig)
      .set('Content-Type', 'application/json')
      .send(signed4.raw);
    expect(mock.state.orders).toHaveLength(2);

    // Step E: Delivery status webhook updates outbound message status and does not downgrade READ
    const outWamid = mock.state.messages.find((m) => m.direction === WhatsAppMessageDirection.OUTBOUND && m.externalMessageId)?.externalMessageId;
    const stPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  { id: outWamid, status: 'read', timestamp: '1700000200', recipient_id: '967771918046' },
                  { id: outWamid, status: 'delivered', timestamp: '1700000205', recipient_id: '967771918046' },
                ],
              },
            },
          ],
        },
      ],
    };
    const signedSt = signMeta(stPayload);
    const stRes = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', signedSt.sig)
      .set('Content-Type', 'application/json')
      .send(signedSt.raw);
    expect(stRes.status).toBe(200);
    expect(stRes.body.data.statusesUpdated).toBe(2);
    const trackedMsg = mock.state.messages.find((m) => m.externalMessageId === outWamid);
    expect(trackedMsg.status).toBe(WhatsAppMessageStatus.READ);

    // Step F: Customer isolation check - Customer A cannot retrieve Customer B's order
    const isolated = await toolsService.executeTool(
      'get_order_status',
      { orderNumber: 'TWD-261227-90001' },
      {
        conversationId: conv.id,
        customerId: createdOrder.customerId,
        lang: 'en',
        model: 'gemini-flash-lite-latest',
        allowOrderConfirmation: false,
        discoveredProducts: new Map(),
        draftCheckout: {},
      },
    );
    expect(isolated).toMatchObject({ ok: false, errorCode: 'ORDER_NOT_FOUND' });

    const ownOrder = await toolsService.executeTool(
      'get_order_status',
      { orderNumber: createdOrder.orderNumber },
      {
        conversationId: conv.id,
        customerId: createdOrder.customerId,
        lang: 'en',
        model: 'gemini-flash-lite-latest',
        allowOrderConfirmation: false,
        discoveredProducts: new Map(),
        draftCheckout: {},
      },
    );
    expect(ownOrder).toMatchObject({ ok: true });
    expect((ownOrder as any).order.orderNumber).toBe(createdOrder.orderNumber);
  });

  it('handles Gemini failures gracefully in English without crashing or fabricating orders', async () => {
    await mock.db.appSetting.upsert({
      where: { key: 'WHATSAPP_CONTROLS' },
      create: { key: 'WHATSAPP_CONTROLS', value: { manualSendEnabled: true, autoReplyEnabled: true }, isPublic: false },
      update: { value: { manualSendEnabled: true, autoReplyEnabled: true } },
    });
    // Seed an already-ELIGIBLE customer so the qualification gate does not intercept and Gemini fallback runs.
    const eligCust = await mock.db.customer.create({
      data: {
        fullName: 'Eligible EN Buyer',
        phone: '+967771918047',
        passwordHash: 'hash',
        status: CustomerStatus.ACTIVE,
        qualificationStatus: WholesaleQualificationStatus.ELIGIBLE,
        isWholesaleBuyer: true,
        businessName: 'Aden Mart',
        businessAddress: 'Aden',
        qualifiedAt: new Date(),
      },
    });
    expect(eligCust.id).toBeTruthy();

    geminiHandler = () => ({ status: 503, body: { error: { code: 503, message: 'Service Unavailable' } } });

    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [{ id: 'wamid.en.fail', from: '967771918047', type: 'text', text: { body: 'Double A' } }],
              },
            },
          ],
        },
      ],
    };
    const signed = signMeta(payload);
    const res = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', signed.sig)
      .set('Content-Type', 'application/json')
      .send(signed.raw);
    expect(res.status).toBe(200);
    expect(mock.state.orders).toHaveLength(1); // no order created
    const outbound = mock.state.messages.filter((m) => m.direction === WhatsAppMessageDirection.OUTBOUND);
    expect(outbound.length).toBeGreaterThanOrEqual(1);
    expect(outbound.some((m) => m.textBody?.includes('Tawreed Plus'))).toBe(true);
  });

  it('prevents overselling on concurrent order attempts and deduplicates same idempotencyKey', async () => {
    mock.state.products[0].stockQuantity = 6;
    mock.state.products[0].reservedQuantity = 0;

    // 1. Same idempotencyKey concurrently -> only 1 order created, 4 reserved
    const dto = {
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      deliveryDetails: { city: 'Aden', area: 'Khormaksar', street: 'Airport', buildingDetails: '1', contactPhone: '771918046', instructions: 'Main gate' },
      paymentMethodId: IDS.pmCod,
      items: [{ productId: IDS.prodA, quantity: 4 }],
    };
    const [r1, r2] = await Promise.all([
      ordersService.create(IDS.customerB, dto, 'en', { idempotencyKey: 'idem-same-1' }),
      ordersService.create(IDS.customerB, dto, 'en', { idempotencyKey: 'idem-same-1' }),
    ]);
    expect(r1.id).toBe(r2.id);
    expect(mock.state.products[0].reservedQuantity).toBe(4);

    // 2. Two concurrent distinct orders each wanting remaining 2 units -> only one can succeed
    const dto2 = { ...dto, items: [{ productId: IDS.prodA, quantity: 2 }] };
    const results = await Promise.allSettled([
      ordersService.create(IDS.customerB, dto2, 'en', { idempotencyKey: 'idem-race-a' }),
      ordersService.create(IDS.customerB, dto2, 'en', { idempotencyKey: 'idem-race-b' }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(mock.state.products[0].reservedQuantity).toBe(6);
  });

  it('enforces admin RBAC on /admin/whatsapp/* endpoints and supports legacy shely-* tokens alongside tawreed-*', async () => {
    const custToken = await jwt.signAsync({ sub: IDS.customerB, typ: 'customer', email: null }, { audience: JWT_AUDIENCE.customer });
    const legacyCustToken = await jwt.signAsync({ sub: IDS.customerB, typ: 'customer', email: null }, { audience: 'shely-customer', issuer: 'shely-api' });
    const noPermToken = await jwt.signAsync({ sub: IDS.noPermAdmin, typ: 'admin', email: 'noperm@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });
    const adminToken = await jwt.signAsync({ sub: IDS.admin, typ: 'admin', email: 'admin@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });

    const unauth = await request(app.getHttpServer()).get('/api/v1/admin/whatsapp/conversations');
    expect(unauth.status).toBe(401);

    const cust = await request(app.getHttpServer()).get('/api/v1/admin/whatsapp/conversations').set('Authorization', `Bearer ${custToken}`);
    expect(cust.status).toBe(401);

    const noPerm = await request(app.getHttpServer()).get('/api/v1/admin/whatsapp/conversations').set('Authorization', `Bearer ${noPermToken}`);
    expect(noPerm.status).toBe(403);

    const ok = await request(app.getHttpServer()).get('/api/v1/admin/whatsapp/conversations').set('Authorization', `Bearer ${adminToken}`);
    expect(ok.status).toBe(200);

    // Legacy customer token still works to view wholesale prices for an ELIGIBLE customer
    const legacyProducts = await request(app.getHttpServer()).get('/api/v1/products').set('Authorization', `Bearer ${legacyCustToken}`);
    expect(legacyProducts.status).toBe(200);
    expect(legacyProducts.body.data[0].price).toBe('4500.00');
  });

  it('prevents wholesale price disclosure, blocks non-eligible retail shoppers, and supports admin approval/suspension sync', async () => {
    await mock.db.appSetting.upsert({
      where: { key: 'WHATSAPP_CONTROLS' },
      create: { key: 'WHATSAPP_CONTROLS', value: { manualSendEnabled: true, autoReplyEnabled: true }, isPublic: false },
      update: { value: { manualSendEnabled: true, autoReplyEnabled: true } },
    });
    // 1. Unauthenticated /products redacts wholesale YER prices
    const anonProducts = await request(app.getHttpServer()).get('/api/v1/products');
    expect(anonProducts.status).toBe(200);
    expect(anonProducts.body.data[0].price).toBeNull();
    expect(anonProducts.body.data[0].priceHidden).toBe(true);

    const anonDetail = await request(app.getHttpServer()).get(`/api/v1/products/${IDS.prodA}`);
    expect(anonDetail.status).toBe(200);
    expect(anonDetail.body.data.price).toBeNull();
    expect(anonDetail.body.data.priceHidden).toBe(true);

    // 2. Retail WhatsApp user answers NO -> NOT_ELIGIBLE, Gemini is never called, prices stay hidden
    const sendNoMsg = async (id: string, text: string) => {
      const signed = signMeta({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: { messages: [{ id, from: '967779990001', type: 'text', text: { body: text } }] } }] }],
      });
      return request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', signed.sig)
        .set('Content-Type', 'application/json')
        .send(signed.raw);
    };

    await sendNoMsg('wamid.retail.1', 'hi');
    await sendNoMsg('wamid.retail.2', 'no');
    const retailCust = mock.state.customers.find((c) => c.phone === '+967779990001');
    expect(retailCust.qualificationStatus).toBe(WholesaleQualificationStatus.NOT_ELIGIBLE);
    expect(fetchCalls.some((c) => c.url.includes('generativelanguage.googleapis.com'))).toBe(false);

    // Unqualified customer token still gets redacted prices & blocked cart/order endpoints
    const retailToken = await jwt.signAsync({ sub: retailCust.id, typ: 'customer', email: null }, { audience: JWT_AUDIENCE.customer });
    const retailProducts = await request(app.getHttpServer()).get('/api/v1/products').set('Authorization', `Bearer ${retailToken}`);
    expect(retailProducts.status).toBe(200);
    expect(retailProducts.body.data[0].priceHidden).toBe(true);
    await expect(qualificationService.assertEligible(retailCust.id)).rejects.toThrow();

    // 3. Admin approves -> ELIGIBLE, can view prices; Admin suspends -> syncs CustomerStatus.SUSPENDED and blocks WA
    const adminToken = await jwt.signAsync({ sub: IDS.admin, typ: 'admin', email: 'admin@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });
    const approveRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/customers/${retailCust.id}/qualification`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ELIGIBLE', businessName: 'Approved Mart', businessAddress: 'Sanaa' });
    expect(approveRes.status).toBe(200);
    expect(retailCust.qualificationStatus).toBe(WholesaleQualificationStatus.ELIGIBLE);

    const eligibleProducts = await request(app.getHttpServer()).get('/api/v1/products').set('Authorization', `Bearer ${retailToken}`);
    expect(eligibleProducts.body.data[0].price).toBe('4500.00');
    expect(eligibleProducts.body.data[0].priceHidden).toBe(false);

    await customersService.setQualification(
      retailCust.id,
      { status: WholesaleQualificationStatus.SUSPENDED, notes: 'Policy violation' },
      IDS.admin,
    );
    expect(retailCust.status).toBe(CustomerStatus.SUSPENDED);

    await sendNoMsg('wamid.retail.3', 'أريد طلب');
    expect(fetchCalls.some((c) => c.url.includes('generativelanguage.googleapis.com'))).toBe(false);
    const blockedReply = mock.state.messages.filter((m) => m.direction === WhatsAppMessageDirection.OUTBOUND).pop();
    expect(blockedReply.textBody).toContain('إيقاف');
  });

  it('keeps created orders intact when PDF WhatsApp delivery fails and supports idempotent retry + PDF download', async () => {
    // Configure non-zero admin delivery fee in settings & simulate temporary WA document send outage
    mock.state.deliverySettings[0].fee = D('1000.00');
    waDocumentShouldFail = true;

    const order = await ordersService.create(
      IDS.customerB,
      {
        deliveryMethod: DeliveryMethod.HOME_DELIVERY,
        deliveryDetails: { city: 'Aden', area: 'Crater', street: 'Market', buildingDetails: 'Shop 2', contactPhone: '733333333', instructions: 'Call before arrival' },
        paymentMethodId: IDS.pmCod,
        items: [{ productId: IDS.prodA, quantity: 2 }],
      },
      'en',
      { idempotencyKey: 'idem-pdf-fail-1' },
    );
    expect(order.orderNumber).toMatch(/^TWD-/);
    expect(order.totalAmount.toFixed(2)).toBe('10000.00'); // 9000 + 1000 delivery - 0 discount

    // Trigger PDF delivery while WA fails -> order remains intact, failure recorded for retry
    const adminToken = await jwt.signAsync({ sub: IDS.admin, typ: 'admin', email: 'admin@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });
    const firstTry = await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/invoices/${order.id}/retry`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(firstTry.status).toBe(201);
    expect(firstTry.body.data.customerStatus).toBe(InvoiceDeliveryStatus.FAILED);
    expect(firstTry.body.data.adminStatus).toBe(InvoiceDeliveryStatus.FAILED);
    expect(mock.state.orders.find((o) => o.id === order.id)?.status).toBe(OrderStatus.PENDING);

    // Recovery: retry delivers PDF both to customer & Dashboard admin WhatsApp
    waDocumentShouldFail = false;
    const retryRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/invoices/${order.id}/retry`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(retryRes.status).toBe(201);
    expect(retryRes.body.data.customerStatus).toBe(InvoiceDeliveryStatus.SENT);
    expect(retryRes.body.data.adminStatus).toBe(InvoiceDeliveryStatus.SENT);

    // Calling retry again must not duplicate already-SENT deliveries
    const beforeDocCount = fetchCalls.filter((c) => c.body?.type === 'document').length;
    await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/invoices/${order.id}/retry`)
      .set('Authorization', `Bearer ${adminToken}`);
    const afterDocCount = fetchCalls.filter((c) => c.body?.type === 'document').length;
    expect(afterDocCount).toBe(beforeDocCount);

    // Download generated PDF via admin endpoint
    const pdfRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/whatsapp/invoices/${order.id}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('enforces verified test recipients, tags TEST MODE replies, and exposes non-secret sandbox-status in sandbox mode', async () => {
    await mock.db.appSetting.upsert({
      where: { key: 'WHATSAPP_CONTROLS' },
      create: { key: 'WHATSAPP_CONTROLS', value: { manualSendEnabled: true, autoReplyEnabled: true }, isPublic: false },
      update: { value: { manualSendEnabled: true, autoReplyEnabled: true } },
    });
    await app.close();
    Object.assign(process.env, {
      NODE_ENV: 'development',
      WHATSAPP_SANDBOX_MODE: 'true',
      WHATSAPP_TEST_RECIPIENTS: '967771918046',
      WHATSAPP_API_VERSION: 'v25.0',
      WHATSAPP_PHONE_NUMBER_ID: '1526680273863603',
    });

    const sandboxModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [configuration], cache: false }),
        JwtModule.register({
          global: true,
          secret: JWT_SECRET,
          signOptions: { issuer: JWT_ISSUER, algorithm: 'HS256' },
          verifyOptions: { issuer: [...JWT_ACCEPTED_ISSUERS], algorithms: ['HS256'] },
        }),
      ],
      controllers: [WhatsAppWebhookController, AdminWhatsAppController],
      providers: [
        CacheService,
        { provide: QueueService, useValue: { driver: 'inline', register: jest.fn(), add: jest.fn() } },
        StorageService,
        GeminiAiClient,
        ProductsPublicService,
        InventoryService,
        CartService,
        DeliveryService,
        PaymentMethodsService,
        CouponsService,
        OrdersService,
        CustomersService,
        { provide: TokenService, useValue: { revokeAllFor: jest.fn(async () => undefined) } },
        WhatsAppClient,
        WhatsAppCustomerService,
        WholesaleQualificationService,
        InvoicePdfService,
        WhatsAppCommerceToolsService,
        GeminiCommerceService,
        WhatsAppService,
        { provide: PrismaService, useValue: mock.db },
        { provide: SettingsService, useValue: { getStore: jest.fn(async () => mock.state.store) } },
        { provide: ExchangeRateService, useValue: { lockedRate: jest.fn(async () => null) } },
        { provide: NotificationsService, useValue: { notifyAdmins: jest.fn(async () => undefined), notifyCustomer: jest.fn(async () => undefined) } },
        {
          provide: AccessControlService,
          useValue: {
            invalidateCustomer: jest.fn(async () => undefined),
            loadCustomer: async () => null,
            loadAdmin: async (id: string) =>
              id === IDS.admin
                ? {
                    type: 'admin',
                    id,
                    email: 'admin@tawreedpluse.ye',
                    fullName: 'Admin',
                    roles: ['ADMIN'],
                    permissions: ['whatsapp:view'],
                  }
                : null,
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();

    app = sandboxModule.createNestApplication<NestExpressApplication>({ rawBody: true });
    app.setGlobalPrefix('api/v1');
    app.useBodyParser('json', {
      limit: '1mb',
      verify: (req: IncomingMessage & { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
        req.rawBody = buf;
      },
    });
    app.useGlobalPipes(createValidationPipe());
    await app.init();
    jwt = sandboxModule.get(JwtService);

    // 1. Unverified number is blocked in TEST MODE without calling Meta or Gemini
    const blockedSigned = signMeta({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ value: { messages: [{ id: 'wamid.unverified.1', from: '967700000000', type: 'text', text: { body: 'مرحبا' } }] } }] }],
    });
    const blockedRes = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', blockedSigned.sig)
      .set('Content-Type', 'application/json')
      .send(blockedSigned.raw);
    expect(blockedRes.status).toBe(200);
    expect(blockedRes.body.data).toMatchObject({ received: true, mode: 'TEST_MODE', sandboxMode: true });
    expect(fetchCalls.some((c) => c.url.includes('graph.facebook.com'))).toBe(false);

    // 2. Verified test recipient (967771918046) receives TEST MODE reply via v25.0 test phone ID
    const verifiedSigned = signMeta({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ value: { contacts: [{ wa_id: '967771918046', profile: { name: 'Tester' } }], messages: [{ id: 'wamid.verified.1', from: '967771918046', type: 'text', text: { body: 'hello' } }] } }] }],
    });
    const verifiedRes = await request(app.getHttpServer())
      .post('/api/v1/whatsapp/webhook')
      .set('x-hub-signature-256', verifiedSigned.sig)
      .set('Content-Type', 'application/json')
      .send(verifiedSigned.raw);
    expect(verifiedRes.status).toBe(200);
    expect(verifiedRes.body.data).toMatchObject({ received: true, mode: 'TEST_MODE', accepted: 1 });
    const graphCalls = fetchCalls.filter((c) => c.url.includes('https://graph.facebook.com/v25.0/1526680273863603/messages'));
    expect(graphCalls.length).toBeGreaterThanOrEqual(1);
    const replyCall = graphCalls.find((c) => c.body?.type === 'interactive' || c.body?.type === 'text');
    expect(replyCall).toBeDefined();
    const sentText = replyCall!.body?.interactive?.body?.text ?? replyCall!.body?.text?.body;
    expect(sentText).toContain('[TEST MODE]');

    // 3. Admin sandbox-status endpoint returns status without exposing secrets
    const adminToken = await jwt.signAsync({ sub: IDS.admin, typ: 'admin', email: 'admin@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });
    const statusRes = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/sandbox-status')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data).toEqual({
      mode: 'TEST_MODE',
      enabled: true,
      autoReplyEnabled: true,
      sandboxMode: true,
      apiVersion: 'v25.0',
      phoneNumberId: '1526680273863603',
      verifiedTestRecipientCount: 1,
      hasAccessToken: true,
      hasAppSecret: true,
      hasVerifyToken: true,
    });
  });

  it('Phase 2 receive-only webhook: verifies rawBody signature, stores inbound messages, rejects invalid/missing secret, deduplicates, ignores status/unsupported safely, and logs without PII or secrets', async () => {
    await app.close();
    Object.assign(process.env, {
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'prod-jwt-secret-must-be-at-least-32-chars',
      WHATSAPP_ENABLED: 'false',
      WHATSAPP_TEST_MODE: 'false',
      WHATSAPP_AUTO_REPLY_ENABLED: 'false',
      WHATSAPP_APP_SECRET: WA_APP_SECRET,
      WHATSAPP_VERIFY_TOKEN: WA_VERIFY_TOKEN,
    });
    delete process.env.WHATSAPP_SANDBOX_MODE;
    delete process.env.WHATSAPP_TEST_RECIPIENTS;

    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    try {
      const phase2Module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [configuration], cache: false }),
          JwtModule.register({
            global: true,
            secret: JWT_SECRET,
            signOptions: { issuer: JWT_ISSUER, algorithm: 'HS256' },
            verifyOptions: { issuer: [...JWT_ACCEPTED_ISSUERS], algorithms: ['HS256'] },
          }),
        ],
        controllers: [WhatsAppWebhookController, AdminWhatsAppController],
        providers: [
          CacheService,
          { provide: QueueService, useValue: { driver: 'inline', register: jest.fn(), add: jest.fn() } },
          StorageService,
          GeminiAiClient,
          ProductsPublicService,
          InventoryService,
          CartService,
          DeliveryService,
          PaymentMethodsService,
          CouponsService,
          OrdersService,
          CustomersService,
          { provide: TokenService, useValue: { revokeAllFor: jest.fn(async () => undefined) } },
          WhatsAppClient,
          WhatsAppCustomerService,
          WholesaleQualificationService,
          InvoicePdfService,
          WhatsAppCommerceToolsService,
          GeminiCommerceService,
          WhatsAppService,
          { provide: PrismaService, useValue: mock.db },
          { provide: SettingsService, useValue: { getStore: jest.fn(async () => mock.state.store) } },
          { provide: ExchangeRateService, useValue: { lockedRate: jest.fn(async () => null) } },
          { provide: NotificationsService, useValue: { notifyAdmins: jest.fn(async () => undefined), notifyCustomer: jest.fn(async () => undefined) } },
          {
            provide: AccessControlService,
            useValue: {
              invalidateCustomer: jest.fn(async () => undefined),
              loadCustomer: async () => null,
              loadAdmin: async () => null,
            },
          },
          { provide: APP_GUARD, useClass: AuthGuard },
          { provide: APP_GUARD, useClass: PermissionsGuard },
          { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
          { provide: APP_FILTER, useClass: AllExceptionsFilter },
        ],
      }).compile();

      app = phase2Module.createNestApplication<NestExpressApplication>({ rawBody: true });
      app.setGlobalPrefix('api/v1');
      app.useBodyParser('json', {
        limit: '1mb',
        verify: (req: IncomingMessage & { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
          req.rawBody = buf;
        },
      });
      app.useGlobalPipes(createValidationPipe());
      await app.init();

      // 1. Valid incoming text message -> 200, stored safely, NO Gemini calls, NO WhatsApp replies
      const inboundPayload = {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: '1526680273863603' },
                  contacts: [{ wa_id: '967771918046', profile: { name: 'Tester' } }],
                  messages: [
                    {
                      id: 'wamid.phase2.txt.1',
                      from: '967771918046',
                      timestamp: '1735320000',
                      type: 'text',
                      text: { body: 'مرحبا اختبار المرحلة الثانية' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const signedInbound = signMeta(inboundPayload);
      const okRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', signedInbound.sig)
        .set('Content-Type', 'application/json')
        .send(signedInbound.raw);
      expect(okRes.status).toBe(200);
      expect(okRes.body.data).toMatchObject({ received: true, receiveOnly: true, accepted: 1, duplicates: 0, statusesUpdated: 0 });
      expect(fetchCalls).toHaveLength(0);

      const storedInbound = mock.state.messages.find((m) => m.externalMessageId === 'wamid.phase2.txt.1');
      expect(storedInbound).toBeDefined();
      expect(storedInbound).toMatchObject({
        direction: 'INBOUND',
        type: 'TEXT',
        textBody: 'مرحبا اختبار المرحلة الثانية',
      });
      expect(storedInbound.payload.timestampIso).toBe('2024-12-27T17:20:00.000Z');

      // 2. Duplicate message ID is ignored idempotently
      const dupRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', signedInbound.sig)
        .set('Content-Type', 'application/json')
        .send(signedInbound.raw);
      expect(dupRes.status).toBe(200);
      expect(dupRes.body.data).toMatchObject({ received: true, receiveOnly: true, accepted: 0, duplicates: 1, statusesUpdated: 0 });
      expect(mock.state.messages.filter((m) => m.externalMessageId === 'wamid.phase2.txt.1')).toHaveLength(1);

      // 3. Unsupported message type (audio) is accepted safely without crashing or replying
      const unsupportedSigned = signMeta({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  messages: [{ id: 'wamid.phase2.audio.1', from: '967771918046', timestamp: '1735320010', type: 'audio', audio: { id: 'aud-1' } }],
                },
              },
            ],
          },
        ],
      });
      const unsupRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', unsupportedSigned.sig)
        .set('Content-Type', 'application/json')
        .send(unsupportedSigned.raw);
      expect(unsupRes.status).toBe(200);
      expect(unsupRes.body.data).toMatchObject({ received: true, receiveOnly: true, accepted: 1, duplicates: 0 });
      expect(fetchCalls).toHaveLength(0);

      // 4. Status callbacks (sent, delivered, read, failed) are not treated as customer messages
      const statusSigned = signMeta({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  statuses: [
                    { id: 'wamid.out.phase2', status: 'sent', timestamp: '1735320020', recipient_id: '967771918046' },
                    { id: 'wamid.out.phase2', status: 'delivered', timestamp: '1735320021', recipient_id: '967771918046' },
                    { id: 'wamid.out.phase2', status: 'read', timestamp: '1735320022', recipient_id: '967771918046' },
                    { id: 'wamid.out.phase2.err', status: 'failed', timestamp: '1735320023', recipient_id: '967771918046', errors: [{ code: 131047, title: 'Re-engagement message' }] },
                  ],
                },
              },
            ],
          },
        ],
      });
      const msgCountBeforeStatus = mock.state.messages.length;
      const stRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', statusSigned.sig)
        .set('Content-Type', 'application/json')
        .send(statusSigned.raw);
      expect(stRes.status).toBe(200);
      expect(stRes.body.data).toMatchObject({ received: true, accepted: 4, statusesUpdated: 4 });
      expect(mock.state.messages).toHaveLength(msgCountBeforeStatus);
      expect(fetchCalls).toHaveLength(0);

      // 5. Invalid signature and tampered rawBody are rejected with 401
      const badSigRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', `sha256=${'f'.repeat(64)}`)
        .set('Content-Type', 'application/json')
        .send(signedInbound.raw);
      expect(badSigRes.status).toBe(401);

      const tamperedRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', signedInbound.sig)
        .set('Content-Type', 'application/json')
        .send(Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] })));
      expect(tamperedRes.status).toBe(401);

      // 6. Signed malformed payloads return clean 400 (top-level) or 200 (nested invalid sub-fields) instead of 500
      const malformedTop = signMeta({ wrong: 'shape' });
      const malTopRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', malformedTop.sig)
        .set('Content-Type', 'application/json')
        .send(malformedTop.raw);
      expect(malTopRes.status).toBe(400);

      const malformedNested = signMeta({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ field: 'messages', value: { messages: 'not-an-array', statuses: [null] } }] }],
      });
      const malNestedRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', malformedNested.sig)
        .set('Content-Type', 'application/json')
        .send(malformedNested.raw);
      expect(malNestedRes.status).toBe(200);
      expect(malNestedRes.body.data).toMatchObject({ received: true, accepted: 0 });

      // 7. GET verification succeeds with WHATSAPP_ENABLED=false, WHATSAPP_AUTO_REPLY_ENABLED=false, WHATSAPP_TEST_MODE=false
      const validGet = await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .set('User-Agent', 'facebookexternalhit/1.1')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': WA_VERIFY_TOKEN, 'hub.challenge': 'challenge-phase2-ok' });
      expect(validGet.status).toBe(200);
      expect(validGet.headers['content-type']).toContain('text/plain');
      expect(validGet.text).toBe('challenge-phase2-ok');

      // Incorrect token -> 403 JSON
      const badTokenGet = await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .set('User-Agent', 'facebookexternalhit/1.1')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong-token-value', 'hub.challenge': 'challenge-1' });
      expect(badTokenGet.status).toBe(403);
      expect(badTokenGet.headers['content-type']).toContain('application/json');

      // Missing token -> 403 JSON
      const missingTokenGet = await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .query({ 'hub.mode': 'subscribe', 'hub.challenge': 'challenge-1' });
      expect(missingTokenGet.status).toBe(403);
      expect(missingTokenGet.headers['content-type']).toContain('application/json');

      // Bare crawler GET without params -> 403 JSON safely
      const crawlerGet = await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .set('User-Agent', 'facebookexternalhit/1.1');
      expect(crawlerGet.status).toBe(403);
      expect(crawlerGet.headers['content-type']).toContain('application/json');

      // Array query params -> 403 JSON safely
      const arrayTokenGet = await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': [WA_VERIFY_TOKEN, 'extra'], 'hub.challenge': 'challenge-1' });
      expect(arrayTokenGet.status).toBe(403);

      // Missing challenge -> 403 JSON safely
      const missingChallengeGet = await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': WA_VERIFY_TOKEN });
      expect(missingChallengeGet.status).toBe(403);

      // POST missing signature -> still 401
      const missingSigPost = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .send(signedInbound.raw);
      expect(missingSigPost.status).toBe(401);

      // Empty body without signature (e.g. unsigned Swagger UI request) -> 401 with hasSignatureHeader=false, hasRawBody=false
      const emptyUnsignedPost = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .send();
      expect(emptyUnsignedPost.status).toBe(401);

      // Exact raw-body bytes (not re-serialized JSON) must match signature: pretty-printed bytes signed -> 200; compact JSON with same signature -> 401
      const prettyRaw = Buffer.from(
        JSON.stringify(
          {
            object: 'whatsapp_business_account',
            entry: [
              {
                changes: [
                  {
                    field: 'messages',
                    value: {
                      messaging_product: 'whatsapp',
                      contacts: [{ wa_id: '967771918046', profile: { name: 'Raw Tester' } }],
                      messages: [{ id: 'wamid.phase2.rawbytes.1', from: '967771918046', type: 'text', text: { body: 'raw check' } }],
                    },
                  },
                ],
              },
            ],
          },
          null,
          2,
        ),
        'utf8',
      );
      const prettySig = `sha256=${createHmac('sha256', WA_APP_SECRET).update(prettyRaw).digest('hex')}`;
      const compactSameJson = Buffer.from(JSON.stringify(JSON.parse(prettyRaw.toString('utf8'))), 'utf8');
      expect(prettyRaw.equals(compactSameJson)).toBe(false);

      const compactMismatch = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', prettySig)
        .set('Content-Type', 'application/json')
        .send(compactSameJson.toString('utf8'));
      expect(compactMismatch.status).toBe(401);

      const exactPrettyOk = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', prettySig)
        .set('Content-Type', 'application/json')
        .send(prettyRaw.toString('utf8'));
      expect(exactPrettyOk.status).toBe(200);
      expect(exactPrettyOk.body.data).toMatchObject({ received: true, receiveOnly: true, accepted: 1, duplicates: 0 });
      expect(fetchCalls).toHaveLength(0);

      // 8. Structured logs contain NO secrets, phone numbers, challenge values, or customer message text
      const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls].flat().map(String).join('\n');
      expect(allLogs).toContain('whatsapp.inbound.received');
      expect(allLogs).toContain('whatsapp.webhook.duplicate_ignored');
      expect(allLogs).toContain('whatsapp.status.processed');
      expect(allLogs).toContain('whatsapp.webhook.get_verification_failed');
      expect(allLogs).not.toContain(WA_APP_SECRET);
      expect(allLogs).not.toContain(WA_VERIFY_TOKEN);
      expect(allLogs).not.toContain('wrong-token-value');
      expect(allLogs).not.toContain('challenge-phase2-ok');
      expect(allLogs).not.toContain('967771918046');
      expect(allLogs).not.toContain('مرحبا اختبار المرحلة الثانية');
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('provides permission-guarded, paginated, filtered, customer-isolated WhatsApp Inbox endpoints with DB-only mark-as-read and zero outbound calls', async () => {
    await app.close();
    Object.assign(process.env, {
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'prod-jwt-secret-must-be-at-least-32-chars',
      WHATSAPP_ENABLED: 'false',
      WHATSAPP_AUTO_REPLY_ENABLED: 'false',
      WHATSAPP_TEST_MODE: 'false',
      WHATSAPP_APP_SECRET: WA_APP_SECRET,
      WHATSAPP_VERIFY_TOKEN: WA_VERIFY_TOKEN,
    });
    delete process.env.WHATSAPP_SANDBOX_MODE;
    delete process.env.WHATSAPP_TEST_RECIPIENTS;

    const inboxModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [configuration], cache: false }),
        JwtModule.register({
          global: true,
          secret: JWT_SECRET,
          signOptions: { issuer: JWT_ISSUER, algorithm: 'HS256' },
          verifyOptions: { issuer: [...JWT_ACCEPTED_ISSUERS], algorithms: ['HS256'] },
        }),
      ],
      controllers: [WhatsAppWebhookController, AdminWhatsAppController],
      providers: [
        CacheService,
        { provide: QueueService, useValue: { driver: 'inline', register: jest.fn(), add: jest.fn() } },
        StorageService,
        GeminiAiClient,
        ProductsPublicService,
        InventoryService,
        CartService,
        DeliveryService,
        PaymentMethodsService,
        CouponsService,
        OrdersService,
        CustomersService,
        { provide: TokenService, useValue: { revokeAllFor: jest.fn(async () => undefined) } },
        WhatsAppClient,
        WhatsAppCustomerService,
        WholesaleQualificationService,
        InvoicePdfService,
        WhatsAppCommerceToolsService,
        GeminiCommerceService,
        WhatsAppService,
        { provide: PrismaService, useValue: mock.db },
        { provide: SettingsService, useValue: { getStore: jest.fn(async () => mock.state.store) } },
        { provide: ExchangeRateService, useValue: { lockedRate: jest.fn(async () => null) } },
        { provide: NotificationsService, useValue: { notifyAdmins: jest.fn(async () => undefined), notifyCustomer: jest.fn(async () => undefined) } },
        {
          provide: AccessControlService,
          useValue: {
            invalidateCustomer: jest.fn(async () => undefined),
            loadCustomer: async (id: string) => {
              const c = mock.state.customers.find((cu) => cu.id === id);
              if (!c || c.deletedAt || c.status !== CustomerStatus.ACTIVE) return null;
              return { type: 'customer', id, email: c.email ?? null, fullName: c.fullName, qualificationStatus: c.qualificationStatus };
            },
            loadAdmin: async (id: string) =>
              id === IDS.admin
                ? {
                    type: 'admin',
                    id,
                    email: 'admin@tawreedpluse.ye',
                    fullName: 'Admin',
                    roles: ['ADMIN'],
                    permissions: ['whatsapp:view', 'orders:view', 'customers:view', 'customers:update'],
                  }
                : { type: 'admin', id, email: 'noperm@tawreedpluse.ye', fullName: 'NoPerm', roles: ['VIEWER'], permissions: [] },
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();

    app = inboxModule.createNestApplication<NestExpressApplication>({ rawBody: true });
    app.setGlobalPrefix('api/v1');
    app.useBodyParser('json', {
      limit: '1mb',
      verify: (req: IncomingMessage & { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
        req.rawBody = buf;
      },
    });
    app.useGlobalPipes(createValidationPipe());
    await app.init();
    jwt = inboxModule.get(JwtService);

    const adminToken = await jwt.signAsync({ sub: IDS.admin, typ: 'admin', email: 'admin@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });
    const noPermToken = await jwt.signAsync({ sub: IDS.noPermAdmin, typ: 'admin', email: 'noperm@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });
    const custToken = await jwt.signAsync({ sub: IDS.customerB, typ: 'customer', email: null }, { audience: JWT_AUDIENCE.customer });

    // 1. Empty state returns clean paginated structure
    const emptyRes = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.data).toEqual([]);
    expect(emptyRes.body.meta).toMatchObject({ page: 1, limit: 20, total: 0, totalPages: 1 });

    // 2. Seed two distinct WhatsApp customers + conversations via signed webhook ingestion (receive-only)
    const ingest = async (id: string, from: string, name: string, body: string) => {
      const signed = signMeta({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  contacts: [{ wa_id: from, profile: { name } }],
                  messages: [{ id, from, timestamp: '1735320000', type: 'text', text: { body } }],
                },
              },
            ],
          },
        ],
      });
      const res = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('x-hub-signature-256', signed.sig)
        .set('Content-Type', 'application/json')
        .send(signed.raw);
      expect(res.status).toBe(200);
    };

    await ingest('wamid.inbox.a1', '967771110001', 'Al-Fajr Store', 'Hello first');
    await ingest('wamid.inbox.a2', '967771110001', 'Al-Fajr Store', 'Second question');
    await ingest('wamid.inbox.a3', '967771110001', 'Al-Fajr Store', 'Third question');
    await ingest('wamid.inbox.b1', '967772220002', 'Al-Shams Market', 'Need catalog');
    expect(fetchCalls).toHaveLength(0);

    // Adjust timestamps & status to test chronological ordering, status filter, and date-range filtering
    const convA = mock.state.conversations[0];
    const convB = mock.state.conversations[1];
    convA.lastMessageAt = new Date('2026-12-28T10:00:00.000Z');
    convB.lastMessageAt = new Date('2026-12-20T10:00:00.000Z');
    convB.status = 'ESCALATED' as any;

    const convAMsgs = mock.state.messages.filter((m) => m.conversationId === convA.id);
    convAMsgs[0].createdAt = new Date('2026-12-28T09:50:00.000Z');
    convAMsgs[1].createdAt = new Date('2026-12-28T09:55:00.000Z');
    convAMsgs[2].createdAt = new Date('2026-12-28T10:00:00.000Z');

    // Add a soft-deleted customer conversation that must be isolated (excluded from list and 404 on detail/messages/read)
    const deletedCust = {
      id: randomUUID(),
      fullName: 'Deleted User',
      phone: '+967779999999',
      email: null,
      passwordHash: 'hash',
      status: CustomerStatus.SUSPENDED,
      qualificationStatus: WholesaleQualificationStatus.SUSPENDED,
      orderCount: 0,
      totalSpend: D('0.00'),
      deletedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mock.state.customers.push(deletedCust);
    const deletedWa = {
      id: randomUUID(),
      waId: '967779999999',
      phone: '+967779999999',
      profileName: 'Deleted User',
      locale: 'ar',
      customerId: deletedCust.id,
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mock.state.waCustomers.push(deletedWa);
    const deletedConv = {
      id: randomUUID(),
      waCustomerId: deletedWa.id,
      status: 'ACTIVE',
      stage: 'BROWSING',
      draftCheckout: { secretDraft: true },
      lastOrderId: null,
      lastMessageAt: new Date('2026-12-28T12:00:00.000Z'),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mock.state.conversations.push(deletedConv as any);

    // 3. RBAC enforcement across new endpoints
    for (const [method, url] of [
      ['get', `/api/v1/admin/whatsapp/conversations/${convA.id}`],
      ['get', `/api/v1/admin/whatsapp/conversations/${convA.id}/messages`],
      ['patch', `/api/v1/admin/whatsapp/conversations/${convA.id}/read`],
    ] as const) {
      expect((await request(app.getHttpServer())[method](url)).status).toBe(401);
      expect((await request(app.getHttpServer())[method](url).set('Authorization', `Bearer ${custToken}`)).status).toBe(401);
      expect((await request(app.getHttpServer())[method](url).set('Authorization', `Bearer ${noPermToken}`)).status).toBe(403);
    }

    // Soft-deleted customer conversation cannot be accessed
    expect(
      (await request(app.getHttpServer()).get(`/api/v1/admin/whatsapp/conversations/${deletedConv.id}`).set('Authorization', `Bearer ${adminToken}`)).status,
    ).toBe(404);
    expect(
      (await request(app.getHttpServer()).get(`/api/v1/admin/whatsapp/conversations/${deletedConv.id}/messages`).set('Authorization', `Bearer ${adminToken}`)).status,
    ).toBe(404);
    expect(
      (await request(app.getHttpServer()).patch(`/api/v1/admin/whatsapp/conversations/${deletedConv.id}/read`).set('Authorization', `Bearer ${adminToken}`)).status,
    ).toBe(404);

    // 4. Paginated list, unreadCount, search, status, date-range, and unreadOnly filtering
    const page1 = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .query({ page: 1, limit: 1 })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.meta).toMatchObject({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect(page1.body.data).toHaveLength(1);
    expect(page1.body.data[0]).toMatchObject({
      id: convA.id,
      unreadCount: 3,
      messageCount: 3,
      lastMessage: { textBody: 'Third question', direction: 'INBOUND', status: 'RECEIVED' },
    });
    // Must never leak raw provider payloads, externalMessageId, or draftCheckout
    expect(page1.body.data[0].draftCheckout).toBeUndefined();
    expect(page1.body.data[0].lastMessage.payload).toBeUndefined();
    expect(page1.body.data[0].lastMessage.externalMessageId).toBeUndefined();

    const searchByName = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .query({ search: 'Shams' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchByName.status).toBe(200);
    expect(searchByName.body.data.map((d: any) => d.id)).toEqual([convB.id]);

    const searchByPhone = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .query({ search: '0771110001' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchByPhone.status).toBe(200);
    expect(searchByPhone.body.data.map((d: any) => d.id)).toEqual([convA.id]);

    const byStatus = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .query({ status: 'ESCALATED' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.data.map((d: any) => d.id)).toEqual([convB.id]);

    const byDate = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .query({ from: '2026-12-27', to: '2026-12-29' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(byDate.status).toBe(200);
    expect(byDate.body.data.map((d: any) => d.id)).toEqual([convA.id]);

    const badDate = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .query({ from: 'not-a-date' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(badDate.status).toBe(400);

    // 5. Conversation detail includes associated customer & zero cross-customer orders
    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/whatsapp/conversations/${convA.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data).toMatchObject({
      id: convA.id,
      unreadCount: 3,
      messageCount: 3,
      waCustomer: {
        waId: '967771110001',
        customer: { fullName: 'Al-Fajr Store', phone: '+967771110001' },
      },
      recentOrders: [],
    });
    expect(detailRes.body.data.waCustomer.customer.passwordHash).toBeUndefined();
    expect(detailRes.body.data.draftCheckout).toBeUndefined();

    // 6. Message history pagination & ordering (chronological asc & desc)
    const msgPageAsc = await request(app.getHttpServer())
      .get(`/api/v1/admin/whatsapp/conversations/${convA.id}/messages`)
      .query({ page: 1, limit: 2, sortOrder: 'asc' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(msgPageAsc.status).toBe(200);
    expect(msgPageAsc.body.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(msgPageAsc.body.data.map((m: any) => m.textBody)).toEqual(['Hello first', 'Second question']);
    expect(msgPageAsc.body.data[0].payload).toBeUndefined();
    expect(msgPageAsc.body.data[0].externalMessageId).toBeUndefined();

    const msgPageDesc = await request(app.getHttpServer())
      .get(`/api/v1/admin/whatsapp/conversations/${convA.id}/messages`)
      .query({ page: 1, limit: 2, sortOrder: 'desc' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(msgPageDesc.status).toBe(200);
    expect(msgPageDesc.body.data.map((m: any) => m.textBody)).toEqual(['Third question', 'Second question']);

    // 7. Mark conversation as read updates DB only (no Meta Graph API calls) and unreadOnly excludes it
    const readRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/whatsapp/conversations/${convA.id}/read`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.data).toEqual({ conversationId: convA.id, markedRead: 3 });
    expect(fetchCalls).toHaveLength(0);

    const unreadOnlyRes = await request(app.getHttpServer())
      .get('/api/v1/admin/whatsapp/conversations')
      .query({ unreadOnly: 'true' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unreadOnlyRes.status).toBe(200);
    expect(unreadOnlyRes.body.data.map((d: any) => d.id)).toEqual([convB.id]);
    expect(fetchCalls).toHaveLength(0);
  });

  it('generates read-only AI drafts in Arabic and English with history context, tool safety, and zero outbound/DB mutations', async () => {
    const adminToken = await jwt.signAsync({ sub: IDS.admin, typ: 'admin', email: 'admin@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });
    const noWaToken = await jwt.signAsync({ sub: IDS.noPermAdmin, typ: 'admin', email: 'noperm@tawreedpluse.ye' }, { audience: JWT_AUDIENCE.admin });

    const custAr = {
      id: randomUUID(),
      fullName: 'متجر عدن للورق',
      phone: '+967771220001',
      email: null,
      avatar: null,
      city: 'عدن',
      passwordHash: 'hash',
      status: CustomerStatus.ACTIVE,
      qualificationStatus: WholesaleQualificationStatus.ELIGIBLE,
      isWholesaleBuyer: true,
      businessName: 'متجر عدن',
      businessAddress: 'عدن - كريتر',
      orderCount: 0,
      totalSpend: D('0.00'),
      lastOrderAt: null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const custEn = {
      ...custAr,
      id: randomUUID(),
      fullName: 'Red Sea Trading',
      phone: '+967771220002',
      businessName: 'Red Sea Trading',
    };
    mock.state.customers.push(custAr, custEn);

    const wcAr = {
      id: randomUUID(),
      waId: '967771220001',
      phone: '+967771220001',
      profileName: 'عدن',
      locale: 'ar',
      customerId: custAr.id,
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const wcEn = {
      id: randomUUID(),
      waId: '967771220002',
      phone: '+967771220002',
      profileName: 'Red Sea',
      locale: 'en',
      customerId: custEn.id,
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mock.state.waCustomers.push(wcAr, wcEn);

    const convAr = {
      id: randomUUID(),
      waCustomerId: wcAr.id,
      status: 'ACTIVE',
      stage: 'BROWSING',
      draftCheckout: {},
      lastOrderId: null,
      lastMessageAt: new Date('2026-12-29T10:05:00.000Z'),
      createdAt: new Date('2026-12-29T10:00:00.000Z'),
      updatedAt: new Date('2026-12-29T10:05:00.000Z'),
    };
    const convEn = {
      id: randomUUID(),
      waCustomerId: wcEn.id,
      status: 'ACTIVE',
      stage: 'BROWSING',
      draftCheckout: {},
      lastOrderId: null,
      lastMessageAt: new Date('2026-12-29T10:06:00.000Z'),
      createdAt: new Date('2026-12-29T10:00:00.000Z'),
      updatedAt: new Date('2026-12-29T10:06:00.000Z'),
    };
    mock.state.conversations.push(convAr as any, convEn as any);

    mock.state.messages.push(
      {
        id: randomUUID(),
        conversationId: convAr.id,
        direction: 'INBOUND',
        type: 'TEXT',
        status: 'RECEIVED',
        textBody: 'السلام عليكم كم سعر كرتون ورق A4؟',
        mediaUrl: null,
        mediaId: null,
        errorCode: null,
        errorMessage: null,
        sentAt: null,
        deliveredAt: null,
        readAt: null,
        createdAt: new Date('2026-12-29T10:01:00.000Z'),
      } as any,
      {
        id: randomUUID(),
        conversationId: convEn.id,
        direction: 'INBOUND',
        type: 'TEXT',
        status: 'RECEIVED',
        textBody: 'Hello, do you have A4 paper boxes in stock?',
        mediaUrl: null,
        mediaId: null,
        errorCode: null,
        errorMessage: null,
        sentAt: null,
        deliveredAt: null,
        readAt: null,
        createdAt: new Date('2026-12-29T10:02:00.000Z'),
      } as any,
      {
        id: randomUUID(),
        conversationId: convEn.id,
        direction: 'INBOUND',
        type: 'TEXT',
        status: 'RECEIVED',
        textBody: '10',
        mediaUrl: null,
        mediaId: null,
        errorCode: null,
        errorMessage: null,
        sentAt: null,
        deliveredAt: null,
        readAt: null,
        createdAt: new Date('2026-12-29T10:03:00.000Z'),
      } as any,
    );

    const msgCountBefore = mock.state.messages.length;
    const orderCountBefore = mock.state.orders.length;
    const cartCountBefore = mock.state.cartItems.length;

    // 1. Unauthorized & forbidden checks
    const unauthRes = await request(app.getHttpServer()).post(`/api/v1/admin/whatsapp/conversations/${convAr.id}/ai-draft`).send({});
    expect(unauthRes.status).toBe(401);

    const forbiddenRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/conversations/${convAr.id}/ai-draft`)
      .set('Authorization', `Bearer ${noWaToken}`)
      .send({});
    expect(forbiddenRes.status).toBe(403);

    // 2. Unknown conversation returns 404
    const missingRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/conversations/${randomUUID()}/ai-draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(missingRes.status).toBe(404);

    // 3. Arabic draft generation with read-only tool inspection & Adeni persona prompt
    process.env.GEMINI_AI_ENABLED = 'true';
    process.env.GEMINI_API_KEY = 'test-gemini-key-for-draft-spec';
    const geminiBodies: any[] = [];
    global.fetch = jest.fn(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes('generativelanguage.googleapis.com')) {
        const parsed = JSON.parse(init?.body ?? '{}');
        geminiBodies.push(parsed);
        const lastContents = parsed.contents ?? [];
        const lastUserText = JSON.stringify(lastContents);
        const isEnglish = lastUserText.includes('A4 paper boxes');
        const replyText = isEnglish
          ? 'Yes, we have A4 paper boxes available in stock. Let me know how many boxes you need.'
          : 'حياك الله يا غالي! متوفر عندنا ورق A4 بسعر الجملة، كم كرتون تحتاج؟';
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify({ replyText, productIdsToShow: [], quickAction: 'NONE' }) }] }, finishReason: 'STOP' }],
            }),
        } as any;
      }
      fetchCalls.push({ url: urlStr, body: init?.body ? JSON.parse(String(init.body)) : null });
      return { ok: true, status: 200, text: async () => '{}' } as any;
    }) as any;

    const arRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/conversations/${convAr.id}/ai-draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(arRes.status).toBe(201);
    expect(arRes.body.data).toMatchObject({
      conversationId: convAr.id,
      language: 'ar',
      usedFallback: false,
      requiresHumanReview: true,
    });
    expect(arRes.body.data.draftText).toContain('حياك الله');
    const declaredTools = geminiBodies[0].tools?.[0]?.functionDeclarations?.map((d: any) => d.name) ?? [];
    expect(declaredTools).toEqual(['search_products', 'get_product_details', 'check_inventory']);
    expect(declaredTools).not.toContain('confirm_order');
    expect(declaredTools).not.toContain('add_to_cart');
    expect(declaredTools).not.toContain('calculate_cart');
    expect(geminiBodies[0].systemInstruction?.parts?.[0]?.text).toContain('Aden, Yemen');

    // 4. English draft generation + short numeric message ("10") inherits last known English language & includes history
    const enRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/conversations/${convEn.id}/ai-draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(enRes.status).toBe(201);
    expect(enRes.body.data).toMatchObject({
      conversationId: convEn.id,
      language: 'en',
      usedFallback: false,
      requiresHumanReview: true,
    });
    expect(enRes.body.data.draftText).toContain('A4 paper boxes');
    expect(JSON.stringify(geminiBodies[1].contents)).toContain('Hello, do you have A4 paper boxes in stock?');

    // 5. Read-only tool execution guard blocks mutating tools directly
    const toolsSvc = app.get(WhatsAppCommerceToolsService);
    const blockedConfirm = await toolsSvc.executeTool(
      'confirm_order',
      { confirmed: true },
      {
        conversationId: convAr.id,
        customerId: custAr.id,
        lang: 'ar',
        model: 'gemini-flash-lite-latest',
        allowOrderConfirmation: false,
        readOnlyDraft: true,
        discoveredProducts: new Map(),
        draftCheckout: {},
      },
    );
    expect(blockedConfirm).toMatchObject({ ok: false, errorCode: 'TOOL_DISABLED_IN_DRAFT_MODE' });

    // 6. Gemini timeout falls back cleanly without failing
    global.fetch = jest.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes('generativelanguage.googleapis.com')) {
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      fetchCalls.push({ url: urlStr, body: null });
      return { ok: true, status: 200, text: async () => '{}' } as any;
    }) as any;

    const fallbackRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/whatsapp/conversations/${convAr.id}/ai-draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(fallbackRes.status).toBe(201);
    expect(fallbackRes.body.data).toMatchObject({
      conversationId: convAr.id,
      language: 'ar',
      usedFallback: true,
      requiresHumanReview: true,
    });
    expect(fallbackRes.body.data.draftText.length).toBeGreaterThan(10);

    // 7. Zero outbound WhatsApp calls, zero persisted messages, zero order/cart mutations
    expect(fetchCalls).toHaveLength(0);
    expect(mock.state.messages).toHaveLength(msgCountBefore);
    expect(mock.state.orders).toHaveLength(orderCountBefore);
    expect(mock.state.cartItems).toHaveLength(cartCountBefore);

    delete process.env.GEMINI_AI_ENABLED;
    delete process.env.GEMINI_API_KEY;
  });
});
