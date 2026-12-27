import { ProductFinish, ProductType } from '@prisma/client';

export type AiLang = 'ar' | 'en';

/** Tunables that are not worth an environment variable. */
export const AI_LIMITS = {
  /** Max characters of one customer chat message. */
  messageMaxChars: 1000,
  /** Max characters of a recommendations `goal`. */
  goalMaxChars: 300,
  /** Messages (user + assistant) kept per conversation and sent back to the model. */
  historyMaxMessages: 8,
  /** Idle time after which a conversation is forgotten. */
  historyTtlSeconds: 2 * 60 * 60,
  /** Products sent to the model per request (token budget). */
  candidateLimit: 10,
  /** Rows read from the database before ranking. */
  candidateScan: 60,
  /** Shades / sizes per product sent to the model. */
  variantsPerProduct: 8,
  /** Recommendations returned to the customer for search/recommendations. */
  maxRecommendations: 5,
  /** Complementary items suggested during cart analysis (1–2). */
  crossSellRecommendations: 2,
  /** Cart items included in the model prompt context. */
  cartMaxItems: 10,
  answerMaxChars: 2000,
  reasonMaxChars: 300,
  followUpMaxChars: 300,
  /** Product text (how-to-use, ingredients) is cut to this length before it reaches the model. */
  productTextMaxChars: 220,
} as const;

/** Product groups accepted by the recommendations endpoint in addition to the ProductType values. */
export const MAKEUP_TYPES: ProductType[] = [
  ProductType.FOUNDATION,
  ProductType.FACE_POWDER,
  ProductType.BLUSH,
  ProductType.HIGHLIGHTER,
  ProductType.BRONZER,
  ProductType.LIPSTICK,
];
export const SKINCARE_TYPES: ProductType[] = [
  ProductType.SKINCARE_CREAM,
  ProductType.SKINCARE_SERUM,
  ProductType.SKINCARE_GEL,
  ProductType.SKINCARE_FOAM,
  ProductType.SKINCARE_CLAY,
  ProductType.SKINCARE_TONER,
];
export const PRODUCT_GROUPS = ['MAKEUP', 'SKINCARE', 'ACCESSORIES'] as const;
export type ProductGroup = (typeof PRODUCT_GROUPS)[number];
export const AI_PRODUCT_TYPE_FILTERS = [...Object.values(ProductType), ...PRODUCT_GROUPS] as const;
export type AiProductTypeFilter = ProductType | ProductGroup;

/** Complementary product types suggested when cross-selling against items already in the cart. */
export const COMPLEMENTARY_TYPES: Record<ProductType, ProductType[]> = {
  [ProductType.LIPSTICK]: [ProductType.BLUSH, ProductType.FACE_POWDER, ProductType.FOUNDATION, ProductType.HIGHLIGHTER, ProductType.SKINCARE_CREAM],
  [ProductType.BLUSH]: [ProductType.HIGHLIGHTER, ProductType.BRONZER, ProductType.LIPSTICK, ProductType.FACE_POWDER, ProductType.FOUNDATION],
  [ProductType.FOUNDATION]: [ProductType.FACE_POWDER, ProductType.BLUSH, ProductType.BRONZER, ProductType.HIGHLIGHTER, ProductType.SKINCARE_CREAM, ProductType.SKINCARE_SERUM],
  [ProductType.FACE_POWDER]: [ProductType.FOUNDATION, ProductType.BLUSH, ProductType.BRONZER, ProductType.HIGHLIGHTER, ProductType.LIPSTICK],
  [ProductType.HIGHLIGHTER]: [ProductType.BLUSH, ProductType.BRONZER, ProductType.FACE_POWDER, ProductType.LIPSTICK],
  [ProductType.BRONZER]: [ProductType.BLUSH, ProductType.HIGHLIGHTER, ProductType.FACE_POWDER, ProductType.FOUNDATION],
  [ProductType.NAIL_POLISH]: [ProductType.SKINCARE_CREAM, ProductType.LIPSTICK, ProductType.BLUSH],
  [ProductType.SKINCARE_CREAM]: [ProductType.SKINCARE_SERUM, ProductType.SKINCARE_FOAM, ProductType.SKINCARE_TONER, ProductType.SKINCARE_CLAY],
  [ProductType.SKINCARE_SERUM]: [ProductType.SKINCARE_CREAM, ProductType.SKINCARE_TONER, ProductType.SKINCARE_FOAM, ProductType.SKINCARE_GEL],
  [ProductType.SKINCARE_GEL]: [ProductType.SKINCARE_FOAM, ProductType.SKINCARE_TONER, ProductType.SKINCARE_SERUM, ProductType.SKINCARE_CREAM],
  [ProductType.SKINCARE_FOAM]: [ProductType.SKINCARE_TONER, ProductType.SKINCARE_SERUM, ProductType.SKINCARE_CREAM, ProductType.SKINCARE_CLAY],
  [ProductType.SKINCARE_CLAY]: [ProductType.SKINCARE_FOAM, ProductType.SKINCARE_TONER, ProductType.SKINCARE_CREAM, ProductType.SKINCARE_GEL],
  [ProductType.SKINCARE_TONER]: [ProductType.SKINCARE_SERUM, ProductType.SKINCARE_CREAM, ProductType.SKINCARE_FOAM, ProductType.SKINCARE_GEL],
  [ProductType.OTHER]: [ProductType.FOUNDATION, ProductType.BLUSH, ProductType.LIPSTICK, ProductType.FACE_POWDER, ProductType.SKINCARE_CREAM],
};

/** What the backend searches the catalogue for before the model is called. */
export interface CandidateCriteria {
  productTypes: ProductType[];
  /** Beauty accessories (brushes, sponges, …): productType OTHER or an accessories category. */
  accessories: boolean;
  /** Preferred finishes: boost ranking, never filter. */
  finishes: ProductFinish[];
  /** Free-text words matched against product, brand and category names. */
  keywords: string[];
  /** Out-of-stock products are only included when the customer explicitly asks about them. */
  includeUnavailable: boolean;
  /** Optional customer budget ceiling extracted from the query (used to prioritize & label candidates). */
  maxPrice?: number;
  /** Product ids already in the customer's cart; excluded from candidate discovery when cross-selling. */
  excludeProductIds?: string[];
  /** Also OR keyword matches alongside product types (useful for multi-product comparisons). */
  widenWithKeywords?: boolean;
}

export interface PromptCartItem {
  name: string;
  brand?: string;
  category: string;
  type?: string;
  finish?: string;
  texture?: string;
  variant?: string;
  quantity: number;
  price: string;
  lineTotal: string;
  inStock: boolean;
}

export interface PromptCartContext {
  itemCount: number;
  subtotal: string;
  shippingFee?: string;
  taxAmount?: string;
  total?: string;
  freeShippingThreshold?: string | null;
  hasIssues?: boolean;
  currency: string;
  items: PromptCartItem[];
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** Cached conversation (no database table; see the module README). */
export interface ConversationState {
  turns: ConversationTurn[];
  /** Product types of the last turn that had any, so follow-ups ("and in matte?") keep their context. */
  productTypes: ProductType[];
  accessories: boolean;
  keywords?: string[];
}

/** One recommendation exactly as the model returned it (references, not database ids). */
export interface ModelRecommendation {
  ref: string;
  variantRef: string | null;
  reason: string;
}

export interface ModelReply {
  answer: string;
  recommendations: ModelRecommendation[];
  followUpQuestion: string | null;
}

export type AiErrorCode =
  | 'AI_DISABLED'
  | 'AI_QUOTA_EXHAUSTED'
  | 'AI_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'AI_INVALID_RESPONSE'
  | 'AI_RATE_LIMITED';
