export interface StorefrontProductVariant {
  id: string;
  sku: string;
  title: string;
  type: string;
  value: string;
  finalPrice: string | null;
  availableQuantity: number;
  inStock: boolean;
}

export interface StorefrontProductCard {
  productId: string;
  sku: string;
  slug: string;
  name: string;
  shortDescription: string;
  price: string | null;
  discountPrice: string | null;
  finalPrice: string | null;
  priceHidden?: boolean;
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

export interface StorefrontChoice {
  label: string;
  value: string;
}

export interface StorefrontAction {
  id: string;
  label: string;
  value: string;
  url?: string;
  waUrl?: string;
  link?: string;
}

export interface StorefrontTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  language: "ar" | "en";
  choices?: StorefrontChoice[];
  actions?: StorefrontAction[];
  orderState?: string;
  productCards?: StorefrontProductCard[];
  orderSummary?: StorefrontOrderSummary | null;
  createdOrder?: StorefrontCreatedOrder | null;
  authRequired?: boolean;
  phoneRequired?: boolean;
  addressFormRequired?: boolean;
  transferRefRequired?: boolean;
  verificationUrl?: string;
  waUrl?: string;
  verificationPhoneDisplay?: string;
  createdAt: string;
}

export type StorefrontOnboardingStage =
  | "awaiting_customer_name"
  | "awaiting_customer_phone"
  | "awaiting_customer_type"
  | "awaiting_business_name"
  | "awaiting_business_location"
  | "awaiting_business_activity"
  | "awaiting_purchasing_type"
  | "awaiting_offers_permission"
  | "awaiting_returning_name"
  | "awaiting_returning_phone"
  | "awaiting_returning_otp"
  | "awaiting_returning_retry"
  | "onboarding_completed";

export interface StorefrontOnboardingState {
  stage: StorefrontOnboardingStage;
  customerName?: string;
  businessName?: string;
  businessLocation?: string;
  businessActivity?: string;
  purchasingType?: "wholesale" | "retail" | "personal";
  customerType?: "business" | "individual";
  businessQualified?: boolean;
  offersPermission?: boolean | null;
  offersDeclined?: boolean;
}

export interface StorefrontChatResponse {
  conversationId: string;
  guestSessionId?: string;
  language: "ar" | "en";
  usedFallback: boolean;
  pricesUnlocked?: boolean;
  onboarding?: StorefrontOnboardingState;
  turn: StorefrontTurn;
  recentProducts: StorefrontProductCard[];
  orderSummary: StorefrontOrderSummary | null;
  createdOrder: StorefrontCreatedOrder | null;
}

export interface StorefrontConversationState {
  id: string;
  language: "ar" | "en";
  pricesUnlocked?: boolean;
  onboarding?: StorefrontOnboardingState;
  recentProducts: StorefrontProductCard[];
  turns: StorefrontTurn[];
  orderSummary: StorefrontOrderSummary | null;
}

export interface StorefrontCustomer {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  city?: string | null;
}
