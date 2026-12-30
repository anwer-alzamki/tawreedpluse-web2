import type { Money } from "./api";
import type { ProductCurrency } from "@/lib/currency";

// ---------- Enums ----------
export type ProductStatus = "ACTIVE" | "DRAFT" | "ARCHIVED";
export type VariantType = "SIZE" | "COLOR" | "VOLUME";
export type PriceField = "PURCHASE_PRICE" | "SELLING_PRICE" | "DISCOUNT_PRICE";
export type StockOperationType =
  | "INITIAL_STOCK"
  | "PURCHASE_RECEIPT"
  | "SALE_DEDUCTION"
  | "CANCELLATION_RESTOCK"
  | "RETURN_RESTOCK"
  | "ADDITION"
  | "DEDUCTION"
  | "ADJUSTMENT"
  | "DAMAGED"
  | "EXPIRED";
export type ManualStockOperation = "ADDITION" | "DEDUCTION" | "ADJUSTMENT" | "DAMAGED" | "EXPIRED";
export type CustomerStatus = "ACTIVE" | "SUSPENDED";
export type OrderStatus = "PENDING" | "CONFIRMED" | "PROCESSING" | "SHIPPED" | "DELIVERED" | "CANCELLED" | "RETURNED";
export type PaymentMethod = "CASH_ON_DELIVERY" | "CREDIT_CARD" | "APPLE_PAY" | "BANK_TRANSFER" | "TABBY" | "TAMARA";
export type PaymentMethodType = "BANK_TRANSFER" | "ELECTRONIC_WALLET" | "MONEY_TRANSFER" | "CASH" | "CARD" | "CUSTOM";
export type PaymentFeeType = "NONE" | "FIXED" | "PERCENTAGE";
export type PaymentMethodLifecycleStatus = "ACTIVE" | "DISABLED" | "ARCHIVED";
export type PaymentStatus = "UNPAID" | "PENDING" | "PAID" | "PARTIALLY_REFUNDED" | "REFUNDED" | "FAILED";
export type StockState = "RESERVED" | "DEDUCTED" | "RELEASED";
export type ActorType = "ADMIN" | "CUSTOMER" | "SYSTEM";
export type PaymentTransactionType = "CHARGE" | "REFUND";
export type PaymentTransactionStatus = "PENDING" | "SUCCEEDED" | "FAILED";
export type DiscountType = "PERCENTAGE" | "FIXED";
export type PurchaseOrderStatus = "DRAFT" | "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";
export type SettlementMethod = "CASH" | "BANK_TRANSFER" | "CARD" | "CHEQUE" | "OTHER";
export type BannerActionType = "NONE" | "CATEGORY" | "PRODUCT" | "BRAND" | "URL";
export type BannerPlacement = "HOME_HERO" | "HOME_SECONDARY" | "CATEGORY_TOP";
export type HomeSectionType =
  | "BANNER_CAROUSEL"
  | "CATEGORIES"
  | "FEATURED_PRODUCTS"
  | "BEST_SELLERS"
  | "NEW_ARRIVALS"
  | "PRODUCT_COLLECTION"
  | "PROMO_BANNER"
  | "BRANDS";
export type NotificationAudience = "ADMIN" | "CUSTOMER";
export type NotificationType =
  | "NEW_ORDER"
  | "ORDER_STATUS"
  | "LOW_STOCK"
  | "OUT_OF_STOCK"
  | "NEW_CUSTOMER"
  | "PROMOTION"
  | "SYSTEM";

// ---------- Staff ----------
export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  avatar?: string | null;
  isActive: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  roles: string[];
  permissions: string[];
  isSuperAdmin?: boolean;
}

export interface Role {
  id: string;
  name: string;
  description?: string | null;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
  permissions?: string[];
  userCount?: number;
  _count?: { userRoles?: number; rolePermissions?: number };
}

export interface Permission {
  id: string;
  slug: string;
  module: string;
  action: string;
  description?: string | null;
}

export interface StaffUser {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  avatar?: string | null;
  isActive: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  roles?: Array<{ id: string; name: string } | string>;
}

export interface AuditLog {
  id: string;
  userId?: string | null;
  userEmail?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  method?: string | null;
  path?: string | null;
  oldValues?: unknown;
  newValues?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
  user?: { id: string; fullName: string; email: string } | null;
}

// ---------- Catalog ----------
export interface Category {
  id: string;
  nameEn: string;
  nameAr: string;
  slug: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  image?: string | null;
  icon?: string | null;
  parentId?: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  parent?: Pick<Category, "id" | "nameEn" | "nameAr"> | null;
  children?: Category[];
  _count?: { products?: number; children?: number };
  productCount?: number;
}

export interface Brand {
  id: string;
  name: string;
  slug: string;
  logo?: string | null;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  countryOfOrigin?: string | null;
  website?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: { products?: number };
  productCount?: number;
}

export interface ProductImage {
  id: string;
  productId: string;
  url: string;
  storageKey?: string | null;
  altText?: string | null;
  sortOrder: number;
  isPrimary: boolean;
  createdAt: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string;
  barcode?: string | null;
  titleEn: string;
  titleAr: string;
  type: VariantType;
  value: string;
  /** Surcharge in the product's currency, as entered. */
  additionalPrice: Money;
  /** Surcharge in YER (null while a SAR product has no exchange rate). */
  additionalPriceYER?: Money | null;
  stockQuantity: number;
  reservedQuantity: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Customer unit price of this variant in YER (null while unpriced). */
  price?: Money | null;
  /** Unit price of this variant in the product's currency. */
  originalPrice?: Money;
  availableQuantity?: number;
}

export interface Product {
  id: string;
  sku: string;
  slug: string;
  barcode?: string | null;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  shortDescEn?: string | null;
  shortDescAr?: string | null;
  categoryId: string;
  subcategoryId?: string | null;
  brandId?: string | null;
  /** Currency the purchase/selling/discount prices (and variant surcharges) were entered in. */
  currency: ProductCurrency;
  purchasePrice: Money;
  sellingPrice: Money;
  discountPrice?: Money | null;
  /** YER values (= the entered prices for YER products; converted for SAR; null until a SAR rate exists). */
  purchasePriceYER?: Money | null;
  sellingPriceYER?: Money | null;
  discountPriceYER?: Money | null;
  /** false while a SAR product has no YER price (hidden from customers). */
  priced?: boolean;
  /** SAR→YER rate the YER prices were converted with (detail view, SAR products only). */
  exchangeRate?: string | null;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity?: number;
  minStockAlert: number;
  status: ProductStatus;
  isFeatured: boolean;
  isBestSeller: boolean;
  isNewArrival: boolean;
  soldCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  /** percent as decimal string, e.g. "65.10" */
  profitMargin?: Money | null;
  /** YER */
  profitAmount?: Money | null;
  /** Customer unit price in YER (null while unpriced). */
  effectivePrice?: Money | null;
  /** Customer unit price in the product's currency. */
  originalEffectivePrice?: Money;
  stockStatus?: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";
  /** list rows: primary image url */
  image?: string | null;
  variantCount?: number;
  category?: Pick<Category, "id" | "nameEn" | "nameAr"> | null;
  subcategory?: Pick<Category, "id" | "nameEn" | "nameAr"> | null;
  brand?: Pick<Brand, "id" | "name"> | null;
  images?: ProductImage[];
  variants?: ProductVariant[];
  primaryImage?: string | null;
}

export interface PriceHistory {
  id: string;
  productId: string;
  field: PriceField;
  oldValue?: Money | null;
  newValue?: Money | null;
  oldCurrency?: ProductCurrency | null;
  newCurrency?: ProductCurrency | null;
  reason?: string | null;
  createdAt: string;
  user?: { id: string; fullName: string } | null;
}

export interface StockMovement {
  id: string;
  productId: string;
  variantId?: string | null;
  quantity: number;
  previousStock: number;
  newStock: number;
  operationType: StockOperationType;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  createdAt: string;
  product?: Pick<Product, "id" | "sku" | "nameEn" | "nameAr"> | null;
  variant?: Pick<ProductVariant, "id" | "sku" | "titleEn" | "titleAr"> | null;
  user?: { id: string; fullName: string } | null;
}

// ---------- Customers ----------
export type CustomerSegment = "NEW" | "REGULAR" | "VIP" | "AT_RISK" | "INACTIVE";

export interface CustomerAddress {
  id: string;
  customerId: string;
  title: string;
  recipientName: string;
  phone: string;
  country: string;
  city: string;
  district?: string | null;
  street: string;
  buildingNo?: string | null;
  postalCode?: string | null;
  notes?: string | null;
  isDefault: boolean;
}

export interface Customer {
  id: string;
  fullName: string;
  phone: string;
  email: string;
  avatar?: string | null;
  city?: string | null;
  status: CustomerStatus;
  totalSpend: Money;
  orderCount: number;
  lastOrderAt?: string | null;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  segment?: CustomerSegment | string;
  addresses?: CustomerAddress[];
  stats?: {
    totalSpend?: Money;
    orderCount?: number;
    averageOrderValue?: Money;
    deliveredOrders?: number;
    cancelledOrders?: number;
    lastOrderAt?: string | null;
  };
}

export interface CustomerNote {
  id: string;
  customerId: string;
  body: string;
  createdAt: string;
  author?: { id: string; fullName: string } | null;
}

// ---------- Orders ----------
export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  variantId?: string | null;
  productNameEn: string;
  productNameAr: string;
  variantTitle?: string | null;
  sku: string;
  imageUrl?: string | null;
  unitPrice: Money;
  costPrice: Money;
  quantity: number;
  totalPrice: Money;
  /** Audit only: the product's unit price as entered (e.g. SAR) when the order was placed. */
  originalUnitPrice?: Money | null;
  originalCurrency?: ProductCurrency | null;
}

export interface OrderStatusHistory {
  id: string;
  orderId: string;
  fromStatus?: OrderStatus | null;
  toStatus: OrderStatus;
  note?: string | null;
  actorType: ActorType;
  createdAt: string;
  changedBy?: { id: string; fullName: string } | null;
}

export interface PaymentMethodSnapshot {
  paymentMethodId: string | null;
  code: string;
  type: PaymentMethodType;
  nameEn: string;
  nameAr: string;
  providerNameEn?: string | null;
  providerNameAr?: string | null;
  beneficiaryName?: string | null;
  accountIdentifier?: string | null;
  accountNumber?: string | null;
  iban?: string | null;
  walletNumber?: string | null;
  phoneNumber?: string | null;
  transferDetailsEn?: string | null;
  transferDetailsAr?: string | null;
  instructionsEn?: string | null;
  instructionsAr?: string | null;
  logoUrl?: string | null;
  feeType: PaymentFeeType;
  feeValue: Money;
  feeAmount: Money;
  currency: string;
  requiresTransferProof?: boolean;
  autoMarkPaidOnDelivery?: boolean;
  snapshotAt: string;
}

export interface DynamicPaymentMethod {
  id: string;
  code: string;
  type: PaymentMethodType;
  legacyMethod?: PaymentMethod | null;
  nameEn: string;
  nameAr: string;
  providerNameEn?: string | null;
  providerNameAr?: string | null;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  instructionsEn?: string | null;
  instructionsAr?: string | null;
  logoUrl?: string | null;
  beneficiaryName?: string | null;
  accountNumber?: string | null;
  iban?: string | null;
  walletNumber?: string | null;
  phoneNumber?: string | null;
  accountIdentifier?: string | null;
  transferDetailsEn?: string | null;
  transferDetailsAr?: string | null;
  feeType: PaymentFeeType;
  feeValue: Money;
  currency: string;
  availableCities: string[];
  allowedDeliveryMethods: Array<"HOME_DELIVERY" | "PICKUP_POINT" | "CUSTOM_LOCATION">;
  minOrderAmount?: Money | null;
  maxOrderAmount?: Money | null;
  requiresTransferProof: boolean;
  autoMarkPaidOnDelivery: boolean;
  isActive: boolean;
  sortOrder: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  status: PaymentMethodLifecycleStatus;
  isArchived: boolean;
  isCustomerAvailable: boolean;
  ordersCount: number;
  paymentsCount: number;
  totalReferences: number;
  canHardDelete: boolean;
}

export interface Payment {
  id: string;
  orderId: string;
  type: PaymentTransactionType;
  method: PaymentMethod;
  paymentMethodId?: string | null;
  paymentMethodSnapshot?: PaymentMethodSnapshot | null;
  status: PaymentTransactionStatus;
  amount: Money;
  currency: string;
  transactionRef?: string | null;
  gateway?: string | null;
  notes?: string | null;
  processedAt: string;
  recordedBy?: { id: string; fullName: string } | null;
}

export interface ShippingAddressSnapshot {
  recipientName?: string;
  recipient?: string;
  phone?: string;
  country?: string;
  city?: string;
  district?: string | null;
  street?: string;
  buildingNo?: string | null;
  postalCode?: string | null;
  notes?: string | null;
  [key: string]: unknown;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  status: OrderStatus;
  stockState: StockState;
  subtotal: Money;
  discountAmount: Money;
  shippingFee: Money;
  taxAmount: Money;
  totalAmount: Money;
  paidAmount: Money;
  refundedAmount: Money;
  currency: string;
  /** Audit only: SAR→YER rate in effect when the order was placed. */
  exchangeRate?: string | null;
  couponCode?: string | null;
  paymentMethod: PaymentMethod;
  paymentMethodId?: string | null;
  paymentFeeSnapshot?: Money;
  paymentMethodSnapshot?: PaymentMethodSnapshot | null;
  paymentMethodConfig?: Pick<DynamicPaymentMethod, "id" | "code" | "type" | "nameEn" | "nameAr" | "logoUrl" | "isActive" | "deletedAt"> | null;
  paymentStatus: PaymentStatus;
  shippingAddress: ShippingAddressSnapshot;
  customerNotes?: string | null;
  adminNotes?: string | null;
  trackingNumber?: string | null;
  cancellationReason?: string | null;
  placedAt: string;
  confirmedAt?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  returnedAt?: string | null;
  updatedAt: string;
  customer?: Pick<Customer, "id" | "fullName" | "phone" | "email"> | null;
  items?: OrderItem[];
  payments?: Payment[];
  statusHistory?: OrderStatusHistory[];
  allowedTransitions?: OrderStatus[];
  _count?: { items?: number };
  itemCount?: number;
}

// ---------- Coupons ----------
export interface Coupon {
  id: string;
  code: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  discountType: DiscountType;
  discountValue: Money;
  minOrderAmount: Money;
  maxDiscount?: Money | null;
  usageLimit?: number | null;
  usedCount: number;
  perCustomerLimit?: number | null;
  startDate: string;
  endDate: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CouponUsage {
  id: string;
  couponId: string;
  customerId: string;
  orderId: string;
  discountAmount: Money;
  usedAt: string;
  customer?: Pick<Customer, "id" | "fullName" | "email"> | null;
  order?: Pick<Order, "id" | "orderNumber" | "totalAmount" | "status"> | null;
}

// ---------- Suppliers & purchases ----------
export interface Supplier {
  id: string;
  name: string;
  companyName?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  taxNumber?: string | null;
  notes?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  balance?: {
    totalOrdered?: Money;
    totalReceived?: Money;
    totalPaid?: Money;
    outstanding?: Money;
  };
  outstandingBalance?: Money;
  totalReceived?: Money;
  totalPaid?: Money;
  productsSupplied?: Array<{ id: string; sku: string; nameEn: string; nameAr: string; quantity?: number }>;
  _count?: { purchaseOrders?: number };
}

export interface SupplierPayment {
  id: string;
  supplierId: string;
  purchaseOrderId?: string | null;
  amount: Money;
  method: SettlementMethod;
  reference?: string | null;
  notes?: string | null;
  paidAt: string;
  createdAt: string;
  purchaseOrder?: Pick<PurchaseOrder, "id" | "poNumber"> | null;
  recordedBy?: { id: string; fullName: string } | null;
  supplier?: Pick<Supplier, "id" | "name"> | null;
}

export interface PurchaseOrderItem {
  id: string;
  purchaseOrderId: string;
  productId: string;
  variantId?: string | null;
  quantityOrdered: number;
  quantityReceived: number;
  unitCost: Money;
  totalCost: Money;
  product?: Pick<Product, "id" | "sku" | "nameEn" | "nameAr"> | null;
  variant?: Pick<ProductVariant, "id" | "sku" | "titleEn" | "titleAr"> | null;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  status: PurchaseOrderStatus;
  subtotal: Money;
  shippingCost: Money;
  taxAmount: Money;
  totalAmount: Money;
  receivedAmount: Money;
  notes?: string | null;
  expectedDelivery?: string | null;
  orderedAt?: string | null;
  receivedAt?: string | null;
  cancelledAt?: string | null;
  createdAt: string;
  updatedAt: string;
  supplier?: Pick<Supplier, "id" | "name"> | null;
  items?: PurchaseOrderItem[];
  payments?: SupplierPayment[];
  createdBy?: { id: string; fullName: string } | null;
  paidAmount?: Money;
  _count?: { items?: number };
}

// ---------- Expenses ----------
export interface ExpenseCategory {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  excludeFromPnl: boolean;
  isActive: boolean;
  sortOrder: number;
  _count?: { expenses?: number };
}

export interface Expense {
  id: string;
  categoryId: string;
  title: string;
  description?: string | null;
  vendor?: string | null;
  reference?: string | null;
  amount: Money;
  receiptUrl?: string | null;
  paymentMethod: SettlementMethod;
  expenseDate: string;
  createdAt: string;
  updatedAt: string;
  category?: Pick<ExpenseCategory, "id" | "code" | "nameEn" | "nameAr" | "excludeFromPnl"> | null;
  recordedBy?: { id: string; fullName: string } | null;
}

// ---------- Content ----------
export interface Banner {
  id: string;
  titleEn: string;
  titleAr: string;
  subtitleEn?: string | null;
  subtitleAr?: string | null;
  imageUrl: string;
  imageUrlAr?: string | null;
  placement: BannerPlacement;
  actionType: BannerActionType;
  actionValue?: string | null;
  sortOrder: number;
  isActive: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HomeSection {
  id: string;
  type: HomeSectionType;
  titleEn?: string | null;
  titleAr?: string | null;
  config: Record<string, unknown>;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Faq {
  id: string;
  questionEn: string;
  questionAr: string;
  answerEn: string;
  answerAr: string;
  sortOrder: number;
  isActive: boolean;
}

export interface AppSetting {
  id: string;
  key: string;
  value: unknown;
  isPublic: boolean;
  description?: string | null;
  updatedAt: string;
}

export interface Campaign {
  id: string;
  nameEn: string;
  nameAr: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  imageUrl?: string | null;
  couponId?: string | null;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  pushTitleEn?: string | null;
  pushTitleAr?: string | null;
  pushBodyEn?: string | null;
  pushBodyAr?: string | null;
  pushSentAt?: string | null;
  createdAt: string;
  updatedAt: string;
  coupon?: Pick<Coupon, "id" | "code"> | null;
  status?: "DRAFT" | "SCHEDULED" | "ACTIVE" | "ENDED";
}

export interface AppNotification {
  id: string;
  audience: NotificationAudience;
  customerId?: string | null;
  type: NotificationType;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  data?: Record<string, unknown> | null;
  readAt?: string | null;
  pushedAt?: string | null;
  createdAt: string;
}

// ---------- Currency ----------
export interface ExchangeRateRow {
  id: string;
  currency: "SAR";
  baseCurrency: "YER";
  /** YER per 1 unit of `currency`, e.g. "140" or "140.25" */
  rate: string;
  previousRate: string | null;
  productsRecalculated: number;
  note: string | null;
  changedBy: { id: string; fullName: string; email: string } | null;
  createdAt: string;
}

export interface CurrencyOverview {
  baseCurrency: "YER";
  currencies: ProductCurrency[];
  rates: { currency: "SAR"; rate: string | null; updatedAt: string | null; updatedBy: { id: string; fullName: string; email: string } | null }[];
}


// ---------- Delivery Methods & Pickup Points ----------
export type DeliveryMethod = "HOME_DELIVERY" | "PICKUP_POINT" | "CUSTOM_LOCATION";

export interface DeliverySettings {
  id: string;
  method: DeliveryMethod;
  nameEn: string;
  nameAr: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  fee: Money;
  currency: "YER";
  isEnabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PickupPoint {
  id: string;
  nameEn: string;
  nameAr: string;
  name?: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  description?: string | null;
  city: string;
  area: string;
  fullAddress: string;
  latitude?: number | null;
  longitude?: number | null;
  contactPhone: string;
  /** Individual fee override in YER; null means use default PICKUP_POINT fee. */
  fee: Money | null;
  /** Effective backend-computed fee in YER (individual fee ?? default PICKUP_POINT fee). */
  effectiveFee: Money;
  currency: "YER";
  isActive: boolean;
  sortOrder: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PickupPointDeleteResult {
  id: string;
  deleted: boolean;
  permanent: boolean;
}

// ---------- WhatsApp Inbox ----------
export type WhatsAppConversationStatus = "ACTIVE" | "AWAITING_CONFIRMATION" | "COMPLETED" | "ESCALATED";
export type WhatsAppMessageDirection = "INBOUND" | "OUTBOUND";
export type WhatsAppMessageType = "TEXT" | "IMAGE" | "INTERACTIVE" | "SYSTEM";
export type WhatsAppMessageStatus = "RECEIVED" | "QUEUED" | "SENT" | "DELIVERED" | "READ" | "FAILED";
export type WholesaleQualificationStatus = "NEW" | "QUALIFICATION_PENDING" | "ELIGIBLE" | "NOT_ELIGIBLE" | "SUSPENDED";

export interface WhatsAppMessageItem {
  id: string;
  conversationId: string;
  direction: WhatsAppMessageDirection;
  type: WhatsAppMessageType;
  status: WhatsAppMessageStatus;
  textBody?: string | null;
  mediaUrl?: string | null;
  hasMedia?: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
  sentAt?: string | null;
  deliveredAt?: string | null;
  readAt?: string | null;
  createdAt: string;
}

export interface WhatsAppInboxCustomer {
  id: string;
  fullName: string;
  phone: string;
  email?: string | null;
  avatar?: string | null;
  city?: string | null;
  status: CustomerStatus;
  qualificationStatus: WholesaleQualificationStatus;
  isWholesaleBuyer?: boolean | null;
  businessName?: string | null;
  businessAddress?: string | null;
  orderCount: number;
  totalSpend: Money;
  lastOrderAt?: string | null;
  createdAt?: string;
}

export interface WhatsAppCustomerProfile {
  id: string;
  waId: string;
  phone: string;
  profileName?: string | null;
  locale: string;
  customerId: string;
  lastSeenAt: string;
  createdAt?: string;
  customer?: WhatsAppInboxCustomer | null;
}

export interface WhatsAppConversationSummary {
  id: string;
  waCustomerId: string;
  status: WhatsAppConversationStatus;
  stage: string;
  lastOrderId?: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  messageCount: number;
  lastMessage?: WhatsAppMessageItem | null;
  waCustomer?: WhatsAppCustomerProfile | null;
}

export interface WhatsAppConversationRecentOrder {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  totalAmount: Money;
  currency: string;
  placedAt: string;
}

export interface WhatsAppConversationDetail {
  id: string;
  waCustomerId: string;
  status: WhatsAppConversationStatus;
  stage: string;
  lastOrderId?: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  messageCount: number;
  waCustomer: WhatsAppCustomerProfile;
  recentOrders: WhatsAppConversationRecentOrder[];
}

export interface WhatsAppSandboxStatus {
  mode: "TEST_MODE" | "LIVE";
  enabled: boolean;
  autoReplyEnabled: boolean;
  sandboxMode: boolean;
  apiVersion: string;
  phoneNumberId?: string | null;
  verifiedTestRecipientCount: number;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasVerifyToken: boolean;
}

export interface WhatsAppAiDraftResponse {
  conversationId: string;
  draftText: string;
  language: "ar" | "en";
  productCards: Array<{
    productId: string;
    name: string;
    price: string;
    currency: string;
    imageUrl?: string | null;
  }>;
  usedFallback: boolean;
  requiresHumanReview: boolean;
}

export interface WhatsAppControlsState {
  manualSendEnabled: boolean;
  autoReplyEnabled: boolean;
  effectiveManualSendEnabled: boolean;
  effectiveAutoReplyEnabled: boolean;
  displayNameBlocked?: boolean;
  outboundConfigured: boolean;
  approvedTemplates: string[];
  envFlags: {
    whatsappEnabled: boolean;
    autoReplyEnabled: boolean;
    sandboxMode: boolean;
  };
  updatedByUserId?: string | null;
  updatedByName?: string | null;
  updatedAt?: string | null;
}

export interface WhatsAppManualSendResponse {
  messageId: string;
  externalMessageId: string | null;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  mode: "MANUAL";
}


