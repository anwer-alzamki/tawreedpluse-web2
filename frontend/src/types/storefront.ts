export interface StorefrontProductVariant {
  id: string;
  sku: string;
  title: string;
  type: string;
  value: string;
  finalPrice: string;
  availableQuantity: number;
  inStock: boolean;
}

export interface StorefrontProductCard {
  productId: string;
  sku: string;
  slug: string;
  name: string;
  shortDescription: string;
  price: string;
  discountPrice: string | null;
  finalPrice: string;
  currency: string;
  inStock: boolean;
  availableQuantity: number;
  imageUrl: string | null;
  images: string[];
  unitLabel: string | null;
  variants: StorefrontProductVariant[];
}

export interface StorefrontOrderItem {
  itemId: string;
  productId: string;
  variantId: string | null;
  name: string;
  variantTitle: string | null;
  imageUrl: string | null;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  inStock: boolean;
  availableQuantity: number;
}

export interface StorefrontOrderSummary {
  items: StorefrontOrderItem[];
  itemCount: number;
  subtotal: string;
  discountAmount: string;
  shippingFee: string | null;
  taxAmount: string;
  total: string;
  currency: string;
  deliveryMethod: "HOME_DELIVERY" | "PICKUP_POINT" | "CUSTOM_LOCATION" | null;
  deliveryVerified: boolean;
  paymentMethodName: string | null;
  quoteHash: string | null;
  readyForConfirmation: boolean;
  missingFields: string[];
}

export interface StorefrontCreatedOrder {
  id: string;
  orderNumber: string;
  status: string;
  totalAmount: string;
  currency: string;
}

export interface StorefrontTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  language: "ar" | "en";
  productCards?: StorefrontProductCard[];
  orderSummary?: StorefrontOrderSummary | null;
  createdOrder?: StorefrontCreatedOrder | null;
  authRequired?: boolean;
  createdAt: string;
}

export interface StorefrontChatResponse {
  conversationId: string;
  guestSessionId?: string;
  language: "ar" | "en";
  usedFallback: boolean;
  turn: StorefrontTurn;
  recentProducts: StorefrontProductCard[];
  orderSummary: StorefrontOrderSummary | null;
  createdOrder: StorefrontCreatedOrder | null;
}

export interface StorefrontCustomer {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  city?: string | null;
}
