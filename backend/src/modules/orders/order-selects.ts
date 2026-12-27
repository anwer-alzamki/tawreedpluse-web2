import { OrderStatus, Prisma } from '@prisma/client';

export const PICKUP_POINT_ORDER_SELECT = {
  id: true,
  nameEn: true,
  nameAr: true,
  city: true,
  area: true,
  fullAddress: true,
  latitude: true,
  longitude: true,
  contactPhone: true,
} satisfies Prisma.PickupPointSelect;

export const PAYMENT_METHOD_ORDER_SELECT = {
  id: true,
  code: true,
  type: true,
  nameEn: true,
  nameAr: true,
  logoUrl: true,
  isActive: true,
  deletedAt: true,
} satisfies Prisma.PaymentMethodConfigSelect;

/** Row shape for admin order tables (customer summary + item count). */
export const ORDER_LIST_INCLUDE = {
  customer: { select: { id: true, fullName: true, phone: true, email: true } },
  pickupPoint: { select: { id: true, nameEn: true, nameAr: true, city: true, area: true } },
  paymentMethodConfig: { select: PAYMENT_METHOD_ORDER_SELECT },
  _count: { select: { items: true } },
} satisfies Prisma.OrderInclude;

export const ORDER_DETAIL_INCLUDE = {
  customer: { select: { id: true, fullName: true, phone: true, email: true, city: true } },
  pickupPoint: { select: PICKUP_POINT_ORDER_SELECT },
  paymentMethodConfig: { select: PAYMENT_METHOD_ORDER_SELECT },
  items: { orderBy: { productNameEn: 'asc' } },
  payments: { orderBy: { processedAt: 'asc' }, include: { recordedBy: { select: { id: true, fullName: true } } } },
  statusHistory: { orderBy: { createdAt: 'asc' }, include: { changedBy: { select: { id: true, fullName: true } } } },
  couponUsage: { select: { discountAmount: true, coupon: { select: { id: true, code: true } } } },
} satisfies Prisma.OrderInclude;

export type OrderListRow = Prisma.OrderGetPayload<{ include: typeof ORDER_LIST_INCLUDE }>;
export type OrderDetailRow = Prisma.OrderGetPayload<{ include: typeof ORDER_DETAIL_INCLUDE }>;

/** Allowed lifecycle transitions (see docs/ARCHITECTURE.md §4). */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED', 'RETURNED'],
  DELIVERED: ['RETURNED'],
  CANCELLED: [],
  RETURNED: [],
};

export function shapeOrderRow(o: OrderListRow) {
  const { _count, ...rest } = o;
  return { ...rest, deliveryDetails: o.shippingAddress, itemCount: _count.items };
}
