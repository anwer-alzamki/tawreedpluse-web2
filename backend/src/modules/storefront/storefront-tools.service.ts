import { HttpException, Injectable, Logger } from '@nestjs/common';
import { DeliveryMethod, PaymentMethod, Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import type { Lang } from '../../common/decorators';
import { D, money, round2 } from '../../common/utils/money';
import { PrismaService } from '../../database/prisma.service';
import type { AiToolDefinition } from '../ai-assistant/gemini-ai.client';
import { CartService } from '../cart/cart.service';
import { BASE_CURRENCY } from '../currency/currency';
import { DeliveryService } from '../delivery/delivery.service';
import { computeTotals } from '../orders/order-pricing';
import { OrdersService } from '../orders/orders.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { rankProductsForQuery, type SearchableProductInput } from '../products/product-search';
import { ProductsPublicService, VISIBLE } from '../products/products-public.service';

export interface StorefrontProductCard {
  productId: string;
  sku: string;
  slug: string;
  name: string;
  shortDescription: string;
  price: string | null;
  discountPrice: string | null;
  finalPrice: string | null;
  priceHidden: boolean;
  currency: string;
  inStock: boolean;
  availableQuantity: number;
  imageUrl: string | null;
  images: string[];
  unitLabel: string | null;
  variants: Array<{
    id: string;
    sku: string;
    title: string;
    type: string;
    value: string;
    finalPrice: string | null;
    availableQuantity: number;
    inStock: boolean;
  }>;
}

export interface StorefrontDraftCheckout {
  orderState?:
    | 'IDLE'
    | 'CART_BUILDING'
    | 'CART_CONFIRMATION'
    | 'AWAITING_ADDRESS'
    | 'AWAITING_PAYMENT_METHOD'
    | 'AWAITING_TRANSFER_REF'
    | 'AWAITING_CONFIRMATION'
    | 'SUBMITTED_FOR_APPROVAL';
  savedAddressId?: string;
  deliveryMethod?: DeliveryMethod;
  pickupPointId?: string;
  addressId?: string;
  city?: string;
  area?: string;
  street?: string;
  buildingDetails?: string;
  locationName?: string;
  addressDescription?: string;
  contactPhone?: string;
  instructions?: string;
  paymentMethodId?: string;
  paymentMethodCode?: 'COD' | 'KURAIMI' | 'BANK_TRANSFER';
  legacyPaymentMethod?: PaymentMethod;
  transferRef?: string;
  couponCode?: string;
  notes?: string;
  quoteHash?: string;
  confirmationHash?: string;
}

export interface StorefrontOrderSummaryView {
  items: Array<{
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
  }>;
  itemCount: number;
  subtotal: string;
  discountAmount: string;
  shippingFee: string | null;
  taxAmount: string;
  total: string;
  currency: string;
  deliveryMethod: DeliveryMethod | null;
  deliveryVerified: boolean;
  paymentMethodName: string | null;
  quoteHash: string | null;
  readyForConfirmation: boolean;
  missingFields: string[];
}

export interface WebsiteToolContext {
  conversationId: string;
  customerId: string | null;
  lang: Lang;
  pricesUnlocked: boolean;
  allowOrderConfirmation: boolean;
  discoveredProducts: Map<string, StorefrontProductCard>;
  draftCheckout: StorefrontDraftCheckout;
  latestOrderSummary?: StorefrontOrderSummaryView;
  createdOrder?: { id: string; orderNumber: string; status: string; totalAmount: string; currency: string };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STOREFRONT_READ_ONLY_TOOLS = new Set(['search_products', 'get_product_details', 'check_inventory']);
export const STOREFRONT_ORDER_TOOLS = new Set([
  'add_to_cart',
  'update_cart',
  'remove_from_cart',
  'calculate_cart',
  'confirm_order',
  'get_order_status',
]);

export const STOREFRONT_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    name: 'search_products',
    description:
      'Search published, priced, in-stock-eligible products in Tawreed Plus catalog by keyword, category, or max budget in YER.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Arabic or English product keyword.' },
        category: { type: 'STRING', description: 'Optional category name or slug.' },
        maxPrice: { type: 'NUMBER', description: 'Optional maximum price in YER.' },
        inStockOnly: { type: 'BOOLEAN', description: 'If true, only return products currently in stock (default true).' },
        limit: { type: 'INTEGER', description: 'Max products to return (1-6, default 4).' },
      },
    },
  },
  {
    name: 'get_product_details',
    description: 'Fetch full authoritative details, current YER price, active variants, stock, and image URLs for one product.',
    parameters: {
      type: 'OBJECT',
      properties: {
        productIdOrSlug: { type: 'STRING', description: 'Product UUID or slug returned by search_products.' },
      },
      required: ['productIdOrSlug'],
    },
  },
  {
    name: 'check_inventory',
    description: 'Verify current available-to-sell stock for a product or specific variant.',
    parameters: {
      type: 'OBJECT',
      properties: {
        productId: { type: 'STRING', description: 'Product UUID.' },
        variantId: { type: 'STRING', description: 'Variant UUID if the product has variants.' },
      },
      required: ['productId'],
    },
  },
  {
    name: 'add_to_cart',
    description: 'Add a published product (and variantId when required) to the authenticated customer order/cart.',
    parameters: {
      type: 'OBJECT',
      properties: {
        productId: { type: 'STRING', description: 'Product UUID.' },
        variantId: { type: 'STRING', description: 'Variant UUID when product has variants.' },
        quantity: { type: 'INTEGER', description: 'Positive integer quantity to add (default 1).' },
      },
      required: ['productId'],
    },
  },
  {
    name: 'update_cart',
    description: 'Update the quantity of an existing item in the authenticated customer order/cart.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemId: { type: 'STRING', description: 'Cart item UUID.' },
        quantity: { type: 'INTEGER', description: 'New positive integer quantity.' },
      },
      required: ['itemId', 'quantity'],
    },
  },
  {
    name: 'remove_from_cart',
    description: 'Remove one item from the order/cart by itemId, or clear all items when clearAll is true.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemId: { type: 'STRING', description: 'Cart item UUID to remove.' },
        clearAll: { type: 'BOOLEAN', description: 'Set true to clear the entire order.' },
      },
    },
  },
  {
    name: 'calculate_cart',
    description:
      'Calculate authoritative YER subtotal, delivery fee (when verified), discount, VAT, and total, and list active delivery and payment methods.',
    parameters: {
      type: 'OBJECT',
      properties: {
        deliveryMethod: { type: 'STRING', enum: ['HOME_DELIVERY', 'PICKUP_POINT', 'CUSTOM_LOCATION'], description: 'Delivery method.' },
        pickupPointId: { type: 'STRING', description: 'Pickup point UUID when deliveryMethod is PICKUP_POINT.' },
        addressId: { type: 'STRING', description: 'Saved address UUID when deliveryMethod is HOME_DELIVERY.' },
        city: { type: 'STRING', description: 'Delivery city (e.g. عدن / Aden).' },
        area: { type: 'STRING', description: 'District or area.' },
        street: { type: 'STRING', description: 'Street name (for HOME_DELIVERY).' },
        buildingDetails: { type: 'STRING', description: 'Building/landmark details.' },
        locationName: { type: 'STRING', description: 'Location label (for CUSTOM_LOCATION).' },
        addressDescription: { type: 'STRING', description: 'Address description (for CUSTOM_LOCATION).' },
        contactPhone: { type: 'STRING', description: 'Recipient phone number.' },
        instructions: { type: 'STRING', description: 'Delivery instructions or landmark.' },
        paymentMethodId: { type: 'STRING', description: 'Active dynamic payment method UUID.' },
        legacyPaymentMethod: {
          type: 'STRING',
          enum: ['CASH_ON_DELIVERY', 'BANK_TRANSFER', 'CREDIT_CARD', 'APPLE_PAY', 'TABBY', 'TAMARA'],
          description: 'Fallback payment method enum.',
        },
        couponCode: { type: 'STRING', description: 'Optional coupon code.' },
        notes: { type: 'STRING', description: 'Optional order notes.' },
      },
    },
  },
  {
    name: 'confirm_order',
    description: 'Create the order transactionally after presenting the complete summary and receiving explicit customer confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        confirmed: { type: 'BOOLEAN', description: 'Must be true only after explicit customer confirmation.' },
        notes: { type: 'STRING', description: 'Optional order note.' },
      },
      required: ['confirmed'],
    },
  },
  {
    name: 'get_order_status',
    description: 'Check the status and summary of the authenticated customer own order by orderNumber, or list recent orders.',
    parameters: {
      type: 'OBJECT',
      properties: {
        orderNumber: { type: 'STRING', description: 'Optional order number such as TWD-261229-12345.' },
      },
    },
  },
];

@Injectable()
export class StorefrontToolsService {
  private readonly logger = new Logger(StorefrontToolsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly productsPublic: ProductsPublicService,
    private readonly cart: CartService,
    private readonly delivery: DeliveryService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly orders: OrdersService,
  ) {}

  async executeTool(name: string, args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    try {
      return await this.dispatchTool(name, args, ctx);
    } catch (err) {
      const msg = err instanceof HttpException ? extractHttpMessage(err) : (err as Error).message || 'Operation failed';
      return {
        ok: false,
        errorCode: err instanceof HttpException ? `HTTP_${err.getStatus()}` : 'INTERNAL_ERROR',
        message: msg,
      };
    }
  }

  private async dispatchTool(
    name: string,
    args: Record<string, unknown>,
    ctx: WebsiteToolContext,
  ): Promise<Record<string, unknown>> {
    if (STOREFRONT_ORDER_TOOLS.has(name) && !ctx.customerId) {
      return {
        ok: false,
        errorCode: 'AUTH_REQUIRED',
        message:
          ctx.lang === 'ar'
            ? 'يرجى تزويدنا برقم هاتفك (مع رمز الدولة مثل +967) هنا في المحادثة لحفظ الطلب ومتابعته.'
            : 'Please share your mobile phone number (including country code such as +967) right here in this chat so we can save and track your order.',
      };
    }

    if (STOREFRONT_ORDER_TOOLS.has(name) && name !== 'get_order_status' && !ctx.pricesUnlocked) {
      return {
        ok: false,
        errorCode: 'BUSINESS_QUALIFICATION_REQUIRED',
        message:
          ctx.lang === 'ar'
            ? 'سجّل بيانات نشاطك التجاري أولاً لمعرفة الأسعار وإتمام الطلب.'
            : 'Complete your business information first to view prices and place an order.',
      };
    }

    switch (name) {
      case 'search_products':
        return this.searchProducts(args, ctx);
      case 'get_product_details':
        return this.getProductDetails(args, ctx);
      case 'check_inventory':
        return this.checkInventory(args);
      case 'add_to_cart':
        return this.addToCart(args, ctx);
      case 'update_cart':
        return this.updateCart(args, ctx);
      case 'remove_from_cart':
        return this.removeFromCart(args, ctx);
      case 'calculate_cart':
        return this.calculateCart(args, ctx);
      case 'confirm_order':
        return this.confirmOrder(args, ctx);
      case 'get_order_status':
        return this.getOrderStatus(args, ctx);
      default:
        return { ok: false, errorCode: 'UNKNOWN_TOOL', message: `Unsupported tool: ${name}` };
    }
  }

  private toCard(raw: ReturnType<ProductsPublicService['toCard']>, pricesUnlocked: boolean): StorefrontProductCard {
    const unitVariant = raw.variants.find((v) => v.value)?.value ?? null;
    const hide = !pricesUnlocked || Boolean(raw.priceHidden);
    return {
      productId: raw.id,
      sku: raw.sku,
      slug: raw.slug,
      name: raw.name ?? raw.sku,
      shortDescription: raw.shortDescription ?? '',
      price: hide ? null : raw.price ?? null,
      discountPrice: hide ? null : raw.discountPrice,
      finalPrice: hide ? null : raw.finalPrice ?? raw.price ?? null,
      priceHidden: hide,
      currency: BASE_CURRENCY,
      inStock: raw.inStock,
      availableQuantity: raw.availableQuantity,
      imageUrl: raw.image,
      images: raw.images,
      unitLabel: unitVariant,
      variants: raw.variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        title: v.title ?? v.value,
        type: v.type,
        value: v.value,
        finalPrice: hide ? null : v.finalPrice ?? raw.finalPrice ?? null,
        availableQuantity: v.availableQuantity,
        inStock: v.inStock,
      })),
    };
  }

  async searchProducts(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    const startedAt = Date.now();
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    const category = typeof args.category === 'string' ? args.category.trim() : undefined;
    const maxPrice =
      ctx.pricesUnlocked && typeof args.maxPrice === 'number' && Number.isFinite(args.maxPrice) ? args.maxPrice : undefined;
    const inStockOnly = typeof args.inStockOnly === 'boolean' ? args.inStockOnly : true;
    const limit = Math.min(6, Math.max(1, Math.trunc(typeof args.limit === 'number' ? args.limit : 4)));

    const where: Prisma.ProductWhereInput = {
      ...VISIBLE,
      ...(category
        ? {
            category: {
              isActive: true,
              deletedAt: null,
              OR: [
                { slug: { equals: category, mode: 'insensitive' } },
                { nameEn: { contains: category, mode: 'insensitive' } },
                { nameAr: { contains: category, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
      ...(maxPrice !== undefined && maxPrice > 0 ? { sellingPriceYER: { lte: D(maxPrice) } } : {}),
    };

    const rows = await this.prisma.product.findMany({
      where,
      take: query ? 200 : limit * 2,
      orderBy: [{ isFeatured: 'desc' }, { soldCount: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        sku: true,
        barcode: true,
        slug: true,
        nameEn: true,
        nameAr: true,
        shortDescEn: true,
        shortDescAr: true,
        descriptionEn: true,
        descriptionAr: true,
        sellingPriceYER: true,
        discountPriceYER: true,
        stockQuantity: true,
        reservedQuantity: true,
        soldCount: true,
        isFeatured: true,
        isNewArrival: true,
        brand: { select: { id: true, name: true, slug: true } },
        category: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
        subcategory: { select: { id: true, nameEn: true, nameAr: true, slug: true } },
        images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 3, select: { url: true } },
        variants: {
          where: { isActive: true },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            sku: true,
            titleEn: true,
            titleAr: true,
            type: true,
            value: true,
            additionalPriceYER: true,
            stockQuantity: true,
            reservedQuantity: true,
            shadeCode: true,
            finish: true,
            media: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
          },
        },
      },
    });

    type CandidateRow = (typeof rows)[number];
    const toSearchable = (r: CandidateRow): SearchableProductInput & { _row: CandidateRow; _card: StorefrontProductCard } => {
      const card = this.toCard(this.productsPublic.toCard(r as never, ctx.lang, ctx.pricesUnlocked), ctx.pricesUnlocked);
      return {
        id: r.id,
        sku: r.sku,
        barcode: r.barcode,
        slug: r.slug,
        nameEn: r.nameEn,
        nameAr: r.nameAr,
        shortDescEn: r.shortDescEn,
        shortDescAr: r.shortDescAr,
        descriptionEn: r.descriptionEn,
        descriptionAr: r.descriptionAr,
        brandName: r.brand?.name ?? null,
        categoryNameEn: r.category?.nameEn ?? null,
        categoryNameAr: r.category?.nameAr ?? null,
        categorySlug: r.category?.slug ?? null,
        subcategoryNameEn: r.subcategory?.nameEn ?? null,
        subcategoryNameAr: r.subcategory?.nameAr ?? null,
        soldCount: r.soldCount ?? 0,
        inStock: card.inStock,
        _row: r,
        _card: card,
      };
    };

    const searchable = rows.map(toSearchable);
    const ranked = query
      ? rankProductsForQuery(searchable, query, Math.max(limit * 3, 12))
      : {
          matches: searchable.map((item) => ({ item, score: 1, strategy: 'exact' as const, matchedGroups: 1 })),
          diagnostics: {
            normalizedQuery: '',
            intentTerms: [],
            strategyUsed: 'none' as const,
            matchesByStrategy: { exact: 0, normalized: 0, synonym: 0, category: 0, hybrid: 0 },
          },
        };

    const inStockCards: StorefrontProductCard[] = [];
    const outOfStockCards: StorefrontProductCard[] = [];
    for (const match of ranked.matches) {
      const card = match.item._card;
      if (card.inStock) {
        inStockCards.push(card);
      } else {
        outOfStockCards.push(card);
      }
    }

    const cards = (inStockOnly ? inStockCards : [...inStockCards, ...outOfStockCards]).slice(0, limit);
    for (const card of cards) {
      ctx.discoveredProducts.set(card.productId, card);
    }

    let availabilityStatus: 'AVAILABLE' | 'OUT_OF_STOCK' | 'UNPUBLISHED' | 'NOT_FOUND' = 'NOT_FOUND';
    let unpublishedMatchCount = 0;

    if (cards.length > 0) {
      availabilityStatus = 'AVAILABLE';
    } else if (outOfStockCards.length > 0) {
      availabilityStatus = 'OUT_OF_STOCK';
    } else if (query) {
      // Safe existence check for unpublished products without exposing unpublished rows/prices to customers.
      const draftRows = await this.prisma.product.findMany({
        where: { deletedAt: null, status: { not: 'ACTIVE' } },
        take: 100,
        select: {
          id: true,
          sku: true,
          barcode: true,
          slug: true,
          nameEn: true,
          nameAr: true,
          shortDescEn: true,
          shortDescAr: true,
          descriptionEn: true,
          descriptionAr: true,
          category: { select: { nameEn: true, nameAr: true, slug: true } },
        },
      });
      const draftRanked = rankProductsForQuery(
        draftRows.map((d) => ({
          id: d.id,
          sku: d.sku,
          barcode: d.barcode,
          slug: d.slug,
          nameEn: d.nameEn,
          nameAr: d.nameAr,
          shortDescEn: d.shortDescEn,
          shortDescAr: d.shortDescAr,
          descriptionEn: d.descriptionEn,
          descriptionAr: d.descriptionAr,
          categoryNameEn: d.category?.nameEn ?? null,
          categoryNameAr: d.category?.nameAr ?? null,
          categorySlug: d.category?.slug ?? null,
        })),
        query,
        10,
      );
      if (draftRanked.matches.length > 0) {
        availabilityStatus = 'UNPUBLISHED';
        unpublishedMatchCount = draftRanked.matches.length;
      }
    }

    const durationMs = Date.now() - startedAt;
    this.logger.log(
      JSON.stringify({
        event: 'storefront.product_search',
        normalizedQuery: ranked.diagnostics.normalizedQuery,
        intentTerms: ranked.diagnostics.intentTerms,
        strategyUsed: ranked.diagnostics.strategyUsed,
        matchesByStrategy: ranked.diagnostics.matchesByStrategy,
        returnedProductIds: cards.map((c) => c.productId),
        availabilityStatus,
        durationMs,
      }),
    );

    const intentResults =
      ranked.diagnostics.intentTerms.length > 1
        ? ranked.diagnostics.intentTerms.map((term) => {
            const sub = rankProductsForQuery(searchable, term, Math.max(limit, 4));
            const subInStock = sub.matches.filter((m) => m.item._card.inStock).map((m) => m.item._card);
            const subOut = sub.matches.filter((m) => !m.item._card.inStock).map((m) => m.item._card);
            const subCards = (inStockOnly ? subInStock : [...subInStock, ...subOut]).slice(0, limit);
            return {
              term,
              count: subCards.length,
              availabilityStatus:
                subCards.length > 0 ? 'AVAILABLE' : subOut.length > 0 ? 'OUT_OF_STOCK' : 'NOT_FOUND',
              productIds: subCards.map((c) => c.productId),
            };
          })
        : undefined;

    return {
      ok: true,
      currency: BASE_CURRENCY,
      pricesHidden: !ctx.pricesUnlocked,
      count: cards.length,
      availabilityStatus,
      ...(intentResults ? { intentResults } : {}),
      ...(unpublishedMatchCount > 0 ? { unpublishedMatchCount } : {}),
      ...(availabilityStatus === 'OUT_OF_STOCK' ? { outOfStockCount: outOfStockCards.length } : {}),
      products: cards,
    };
  }

  async getProductDetails(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    const idOrSlug = typeof args.productIdOrSlug === 'string' ? args.productIdOrSlug.trim() : '';
    if (!idOrSlug) return { ok: false, errorCode: 'INVALID_ARGS', message: 'productIdOrSlug is required' };
    const detail = await this.productsPublic.get(idOrSlug, ctx.lang, ctx.pricesUnlocked);
    const card = this.toCard(detail as never, ctx.pricesUnlocked);
    ctx.discoveredProducts.set(card.productId, card);
    return {
      ok: true,
      pricesHidden: !ctx.pricesUnlocked,
      product: {
        ...card,
        description: detail.description ?? '',
      },
    };
  }

  async checkInventory(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const productId = typeof args.productId === 'string' ? args.productId.trim() : '';
    const variantId = typeof args.variantId === 'string' ? args.variantId.trim() : undefined;
    if (!UUID_RE.test(productId)) return { ok: false, errorCode: 'INVALID_PRODUCT_ID', message: 'Invalid productId' };

    const product = await this.prisma.product.findFirst({
      where: { id: productId, ...VISIBLE },
      select: {
        id: true,
        stockQuantity: true,
        reservedQuantity: true,
        variants: {
          where: { isActive: true },
          select: { id: true, stockQuantity: true, reservedQuantity: true },
        },
      },
    });
    if (!product) return { ok: false, errorCode: 'PRODUCT_NOT_FOUND', message: 'Product not found' };

    if (variantId) {
      const variant = product.variants.find((v) => v.id === variantId);
      if (!variant) return { ok: false, errorCode: 'VARIANT_NOT_FOUND', message: 'Variant not found' };
      const available = Math.max(0, variant.stockQuantity - variant.reservedQuantity);
      return { ok: true, productId, variantId, availableQuantity: available, inStock: available > 0 };
    }

    const available = product.variants.length
      ? product.variants.reduce((sum, v) => sum + Math.max(0, v.stockQuantity - v.reservedQuantity), 0)
      : Math.max(0, product.stockQuantity - product.reservedQuantity);
    return { ok: true, productId, availableQuantity: available, inStock: available > 0 };
  }

  private async addToCart(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    const productId = typeof args.productId === 'string' ? args.productId.trim() : '';
    const variantId = typeof args.variantId === 'string' && UUID_RE.test(args.variantId.trim()) ? args.variantId.trim() : undefined;
    const rawQty = typeof args.quantity === 'number' ? args.quantity : 1;
    if (!UUID_RE.test(productId)) return { ok: false, errorCode: 'INVALID_PRODUCT_ID', message: 'Invalid productId' };
    if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 10000) {
      return { ok: false, errorCode: 'INVALID_QUANTITY', message: 'Quantity must be a positive whole number between 1 and 10000' };
    }

    await this.cart.add(ctx.customerId!, productId, variantId, rawQty, ctx.lang);
    ctx.draftCheckout.confirmationHash = undefined;
    ctx.draftCheckout.quoteHash = undefined;
    return this.buildAuthoritativeSummary(ctx);
  }

  private async updateCart(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    const itemId = typeof args.itemId === 'string' ? args.itemId.trim() : '';
    const rawQty = typeof args.quantity === 'number' ? args.quantity : 0;
    if (!UUID_RE.test(itemId)) return { ok: false, errorCode: 'INVALID_ITEM_ID', message: 'Invalid itemId' };
    if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 10000) {
      return { ok: false, errorCode: 'INVALID_QUANTITY', message: 'Quantity must be a positive whole number between 1 and 10000' };
    }

    await this.cart.update(ctx.customerId!, itemId, rawQty, ctx.lang);
    ctx.draftCheckout.confirmationHash = undefined;
    ctx.draftCheckout.quoteHash = undefined;
    return this.buildAuthoritativeSummary(ctx);
  }

  private async removeFromCart(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    const clearAll = args.clearAll === true;
    const itemId = typeof args.itemId === 'string' ? args.itemId.trim() : '';
    if (clearAll) {
      await this.cart.clear(ctx.customerId!);
    } else if (UUID_RE.test(itemId)) {
      await this.cart.remove(ctx.customerId!, itemId, ctx.lang);
    } else {
      return { ok: false, errorCode: 'INVALID_ARGS', message: 'Provide itemId or clearAll=true' };
    }
    ctx.draftCheckout.confirmationHash = undefined;
    ctx.draftCheckout.quoteHash = undefined;
    return this.buildAuthoritativeSummary(ctx);
  }

  private mergeDraftArgs(args: Record<string, unknown>, ctx: WebsiteToolContext): StorefrontDraftCheckout {
    const d: StorefrontDraftCheckout = { ...ctx.draftCheckout };
    const setStr = (k: keyof StorefrontDraftCheckout) => {
      const v = args[k as string];
      if (typeof v === 'string' && v.trim()) (d as Record<string, unknown>)[k] = v.trim();
    };
    if (typeof args.deliveryMethod === 'string' && args.deliveryMethod in DeliveryMethod) {
      d.deliveryMethod = args.deliveryMethod as DeliveryMethod;
    }
    if (typeof args.legacyPaymentMethod === 'string' && args.legacyPaymentMethod in PaymentMethod) {
      d.legacyPaymentMethod = args.legacyPaymentMethod as PaymentMethod;
    }
    setStr('pickupPointId');
    setStr('addressId');
    setStr('city');
    setStr('area');
    setStr('street');
    setStr('buildingDetails');
    setStr('locationName');
    setStr('addressDescription');
    setStr('contactPhone');
    setStr('instructions');
    setStr('paymentMethodId');
    setStr('couponCode');
    setStr('notes');
    return d;
  }

  async calculateCart(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    ctx.draftCheckout = this.mergeDraftArgs(args, ctx);
    return this.buildAuthoritativeSummary(ctx);
  }

  async buildAuthoritativeSummary(ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    if (!ctx.customerId) {
      return { ok: false, errorCode: 'AUTH_REQUIRED', message: 'Authentication required' };
    }
    if (!ctx.pricesUnlocked) {
      return {
        ok: false,
        errorCode: 'BUSINESS_QUALIFICATION_REQUIRED',
        priceHidden: true,
        message:
          ctx.lang === 'ar'
            ? 'سجّل بيانات نشاطك التجاري لمعرفة الأسعار وإتمام الطلب.'
            : 'Complete your business information to view prices and place an order.',
        summary: null,
      };
    }
    const cartView = await this.cart.get(ctx.customerId, ctx.lang);
    const [deliveryMethods, pickupPointsRes, paymentMethods] = await Promise.all([
      this.delivery.listEnabledMethods(ctx.lang),
      this.delivery.listPublicPickupPoints({ page: 1, limit: 20 }, ctx.lang),
      this.paymentMethods.listCustomerMethods({}, ctx.lang),
    ]);
    const pickupPoints = pickupPointsRes.data;

    const items = cartView.items.map((it) => ({
      itemId: it.id,
      productId: it.product.id,
      variantId: it.variant?.id ?? null,
      name: it.product.name ?? '',
      variantTitle: it.variant?.title ?? null,
      imageUrl: it.product.image,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      lineTotal: it.lineTotal,
      inStock: it.available >= it.quantity && !it.issue,
      availableQuantity: it.available,
    }));

    const d = ctx.draftCheckout;
    const subtotalD = D(cartView.summary.subtotal);
    const discountD = D(0);
    let shippingFee: string | null = null;
    let deliveryVerified = false;
    const taxD = D(0);
    let totalD = subtotalD;
    const missingFields: string[] = [];

    if (!items.length) {
      missingFields.push('items');
    }

    if (!d.deliveryMethod) {
      missingFields.push('deliveryMethod');
    } else if (d.deliveryMethod === DeliveryMethod.PICKUP_POINT && !d.pickupPointId) {
      missingFields.push('pickupPointId');
    } else if (d.deliveryMethod === DeliveryMethod.HOME_DELIVERY && !d.addressId && (!d.city || !d.area || !d.street || !d.instructions)) {
      missingFields.push('deliveryAddress');
    } else if (d.deliveryMethod === DeliveryMethod.CUSTOM_LOCATION && (!d.locationName || !d.addressDescription)) {
      missingFields.push('customLocation');
    }

    let selectedPayment = paymentMethods.find((pm) => pm.id === d.paymentMethodId);
    if (!selectedPayment && d.legacyPaymentMethod) {
      selectedPayment = paymentMethods.find((pm) => pm.code === d.legacyPaymentMethod);
    }
    if (!selectedPayment && paymentMethods.length === 1) {
      selectedPayment = paymentMethods[0];
      d.paymentMethodId = selectedPayment.id;
    }
    if (!selectedPayment && !d.legacyPaymentMethod) {
      missingFields.push('paymentMethod');
    }

    if (items.length && d.deliveryMethod && missingFields.length === 0) {
      try {
        const validated = await this.orders.validateDelivery(
          ctx.customerId,
          {
            deliveryMethod: d.deliveryMethod,
            pickupPointId: d.pickupPointId,
            addressId: d.addressId,
            deliveryDetails: {
              city: d.city,
              area: d.area,
              street: d.street,
              buildingDetails: d.buildingDetails,
              locationName: d.locationName,
              addressDescription: d.addressDescription,
              contactPhone: d.contactPhone,
              instructions: d.instructions,
            },
          },
          ctx.lang,
        );
        deliveryVerified = true;
        shippingFee = validated.deliveryFee;
        totalD = subtotalD.sub(discountD).add(D(validated.deliveryFee)).add(taxD);
      } catch {
        deliveryVerified = false;
      }
    }

    if (items.length && (d.deliveryMethod || d.orderState === 'AWAITING_CONFIRMATION') && shippingFee === null) {
      const dm = d.deliveryMethod ? deliveryMethods.find((m) => m.method === d.deliveryMethod) : undefined;
      const fallbackFee = dm?.fee != null ? String(dm.fee) : '0.00';
      shippingFee = fallbackFee;
      totalD = subtotalD.sub(discountD).add(D(fallbackFee)).add(taxD);
    }

    const outOfStock = items.some((i) => !i.inStock || i.quantity > i.availableQuantity);
    if (outOfStock) missingFields.push('stockValidation');

    const readyForConfirmation = items.length > 0 && missingFields.length === 0 && deliveryVerified && !outOfStock;
    const quotePayload = JSON.stringify({
      items: items.map((i) => [i.productId, i.variantId, i.quantity, i.unitPrice]),
      subtotal: money(subtotalD),
      shippingFee,
      discount: money(discountD),
      total: money(round2(totalD)),
      deliveryMethod: d.deliveryMethod ?? null,
      pickupPointId: d.pickupPointId ?? null,
      addressId: d.addressId ?? null,
      paymentMethodId: selectedPayment?.id ?? d.paymentMethodId ?? d.legacyPaymentMethod ?? null,
    });
    const quoteHash = items.length ? createHash('sha256').update(quotePayload).digest('hex').slice(0, 24) : null;
    if (!items.length) {
      d.quoteHash = undefined;
      d.confirmationHash = undefined;
      if (d.orderState === 'AWAITING_CONFIRMATION' || d.orderState === 'CART_CONFIRMATION') {
        d.orderState = 'IDLE';
      }
    } else if (readyForConfirmation && quoteHash) {
      d.quoteHash = quoteHash;
      d.confirmationHash = quoteHash;
    } else {
      d.quoteHash = quoteHash ?? undefined;
      d.confirmationHash = undefined;
    }

    const summary: StorefrontOrderSummaryView = {
      items,
      itemCount: cartView.summary.itemCount,
      subtotal: money(subtotalD),
      discountAmount: money(discountD),
      shippingFee,
      taxAmount: money(taxD),
      total: money(round2(totalD)),
      currency: BASE_CURRENCY,
      deliveryMethod: d.deliveryMethod ?? null,
      deliveryVerified,
      paymentMethodName: selectedPayment?.name ?? d.legacyPaymentMethod ?? null,
      quoteHash,
      readyForConfirmation,
      missingFields,
    };
    ctx.latestOrderSummary = summary;

    return {
      ok: true,
      summary,
      availableDeliveryMethods: deliveryMethods,
      availablePickupPoints: pickupPoints,
      availablePaymentMethods: paymentMethods,
    };
  }

  async confirmOrder(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    if (!ctx.customerId) return { ok: false, errorCode: 'AUTH_REQUIRED', message: 'Authentication required' };
    if (args.confirmed !== true || !ctx.allowOrderConfirmation) {
      return {
        ok: false,
        errorCode: 'CONFIRMATION_REQUIRED',
        message: 'Explicit customer confirmation of the latest order summary is required before creating the order.',
      };
    }

    const previousHash = ctx.draftCheckout.confirmationHash;
    if (!previousHash) {
      await this.buildAuthoritativeSummary(ctx);
      return {
        ok: false,
        errorCode: 'NO_ACTIVE_QUOTE',
        message: 'Please review the complete order summary with delivery and payment details before confirming.',
        summary: ctx.latestOrderSummary,
      };
    }

    // Re-verify latest prices, inventory, and delivery totals immediately before creating the order.
    await this.buildAuthoritativeSummary(ctx);
    const freshSummary = ctx.latestOrderSummary!;
    if (!freshSummary.readyForConfirmation || freshSummary.quoteHash !== previousHash) {
      return {
        ok: false,
        errorCode: 'QUOTE_STALE',
        message:
          ctx.lang === 'ar'
            ? 'تغيرت الأسعار أو الكميات المتوفرة أو تفاصيل التوصيل. يرجى مراجعة الملخص المحدّث وتأكيده مرة أخرى.'
            : 'Prices, inventory, or delivery details have changed. Please review and confirm the updated summary.',
        summary: freshSummary,
      };
    }

    const d = ctx.draftCheckout;
    const notes = typeof args.notes === 'string' && args.notes.trim() ? args.notes.trim() : d.notes;
    const addressKey = d.addressId ?? d.pickupPointId ?? d.city ?? d.area ?? d.addressDescription ?? 'none';
    const paymentKey = d.paymentMethodId ?? d.legacyPaymentMethod ?? 'none';
    const addrPayHash = createHash('sha256').update(`${addressKey}:${paymentKey}`).digest('hex').slice(0, 8);
    const created = await this.orders.create(
      ctx.customerId,
      {
        deliveryMethod: d.deliveryMethod!,
        pickupPointId: d.pickupPointId,
        addressId: d.addressId,
        deliveryDetails: {
          city: d.city,
          area: d.area,
          street: d.street,
          buildingDetails: d.buildingDetails,
          locationName: d.locationName,
          addressDescription: d.addressDescription,
          contactPhone: d.contactPhone,
          instructions: d.instructions,
        },
        paymentMethodId: d.paymentMethodId,
        paymentMethod: d.legacyPaymentMethod,
        couponCode: d.couponCode,
        notes,
      },
      ctx.lang,
      {
        idempotencyKey: `web:${ctx.conversationId}:${previousHash.slice(0, 16)}:${addrPayHash}`,
        auditEntityType: 'WhatsAppOrder',
        auditMetadata: {
          conversationId: ctx.conversationId,
          approvalStatus: 'PENDING_APPROVAL',
          source: 'storefront_chat',
        },
      },
    );

    ctx.draftCheckout = { orderState: 'IDLE' };
    ctx.latestOrderSummary = undefined;
    ctx.createdOrder = {
      id: created.id,
      orderNumber: created.orderNumber,
      status: created.status,
      totalAmount: String(created.totalAmount),
      currency: created.currency,
    };

    return {
      ok: true,
      orderId: created.id,
      order: ctx.createdOrder,
    };
  }

  private async getOrderStatus(args: Record<string, unknown>, ctx: WebsiteToolContext): Promise<Record<string, unknown>> {
    if (!ctx.customerId) return { ok: false, errorCode: 'AUTH_REQUIRED', message: 'Authentication required' };
    const orderNumber = typeof args.orderNumber === 'string' ? args.orderNumber.trim() : '';
    const list = await this.orders.customerOrders(ctx.customerId, 1, 5);
    if (orderNumber) {
      const found = list.data.find((o) => o.orderNumber.toLowerCase() === orderNumber.toLowerCase());
      if (!found) return { ok: false, errorCode: 'ORDER_NOT_FOUND', message: 'Order not found' };
      const detail = await this.orders.customerOrder(ctx.customerId, found.id);
      return { ok: true, order: detail };
    }
    return { ok: true, recentOrders: list.data };
  }
}

function extractHttpMessage(err: HttpException): string {
  const r = err.getResponse();
  if (typeof r === 'string') return r;
  if (typeof r === 'object' && r && 'message' in r) {
    const m = (r as { message: unknown }).message;
    return Array.isArray(m) ? m.join(', ') : String(m);
  }
  return err.message;
}
