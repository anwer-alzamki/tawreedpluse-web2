import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeliveryMethod, PaymentMethod, Prisma, WhatsAppConversationStatus } from '@prisma/client';
import { createHash } from 'crypto';
import type { Lang } from '../../common/decorators';
import { D, money, round2 } from '../../common/utils/money';
import { normalizeMediaUrl } from '../../common/utils/media-url';
import { redact } from '../../common/utils/sanitize';
import { PrismaService } from '../../database/prisma.service';
import type { AiToolDefinition } from '../ai-assistant/gemini-ai.client';
import { SettingsService } from '../app-content/settings.service';
import { CartService } from '../cart/cart.service';
import { CouponsService } from '../coupons/coupons.service';
import { BASE_CURRENCY } from '../currency/currency';
import { DeliveryService } from '../delivery/delivery.service';
import { OrdersService } from '../orders/orders.service';
import { computeTotals } from '../orders/order-pricing';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { PRICED, unitPrice } from '../products/pricing';
import { extractSearchIntents, normalizeSearchText } from '../products/product-search';
import { ProductsPublicService, VISIBLE } from '../products/products-public.service';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import { WholesaleQualificationService } from './wholesale-qualification.service';
import type { WhatsAppDraftCheckout, WhatsAppProductCard } from './whatsapp.types';

export interface ToolExecutionContext {
  conversationId: string;
  customerId: string;
  lang: Lang;
  model: string;
  allowOrderConfirmation: boolean;
  readOnlyDraft?: boolean;
  discoveredProducts: Map<string, WhatsAppProductCard>;
  draftCheckout: WhatsAppDraftCheckout;
  createdOrderId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const READ_ONLY_DRAFT_TOOL_NAMES = new Set<string>([
  'search_products',
  'get_product_details',
  'check_inventory',
]);

export const WHATSAPP_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    name: 'search_products',
    description:
      'Search published, priced, in-stock-eligible products in the store catalog by keyword, category, brand, or max budget in YER. Always call this before recommending products.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Arabic or English product keyword (e.g. "ورق A4", "شامبو", "lipstick").' },
        category: { type: 'STRING', description: 'Optional category name or slug.' },
        maxPrice: { type: 'NUMBER', description: 'Optional maximum price in YER.' },
        inStockOnly: { type: 'BOOLEAN', description: 'If true, only return products currently in stock (default true).' },
        limit: { type: 'INTEGER', description: 'Max products to return (1-6, default 4).' },
      },
    },
  },
  {
    name: 'get_product_details',
    description: 'Fetch full authoritative details, current YER price, active variants, and image URLs for one product by productId or slug.',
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
    description: 'Verify current available-to-sell stock for a product or specific variant before adding to cart or confirming.',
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
    description: 'Add a published product (by productId UUID or sku, and variantId when required) to the customer cart. Enforces stock and quantity limits.',
    parameters: {
      type: 'OBJECT',
      properties: {
        productId: { type: 'STRING', description: 'Product UUID (or SKU).' },
        sku: { type: 'STRING', description: 'Product SKU when productId UUID is not provided.' },
        variantId: { type: 'STRING', description: 'Variant UUID when product has variants.' },
        quantity: { type: 'INTEGER', description: 'Positive quantity to add (default 1).' },
      },
    },
  },
  {
    name: 'update_cart',
    description: 'Update the quantity of an existing item in the customer cart.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemId: { type: 'STRING', description: 'Cart item UUID.' },
        quantity: { type: 'INTEGER', description: 'New positive quantity.' },
      },
      required: ['itemId', 'quantity'],
    },
  },
  {
    name: 'remove_from_cart',
    description: 'Remove one item from the cart by itemId, or clear the entire cart when clearAll is true.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemId: { type: 'STRING', description: 'Cart item UUID to remove.' },
        clearAll: { type: 'BOOLEAN', description: 'Set true to empty the entire cart.' },
      },
    },
  },
  {
    name: 'calculate_cart',
    description:
      'Calculate authoritative cart totals, delivery fee, coupon discount, VAT, and payment fee in YER. Also lists active delivery methods, pickup points, and payment methods, and prepares the checkout quote.',
    parameters: {
      type: 'OBJECT',
      properties: {
        deliveryMethod: { type: 'STRING', description: 'Delivery method.', enum: ['HOME_DELIVERY', 'PICKUP_POINT', 'CUSTOM_LOCATION'] },
        pickupPointId: { type: 'STRING', description: 'Pickup point UUID when deliveryMethod is PICKUP_POINT.' },
        addressId: { type: 'STRING', description: 'Saved address UUID when deliveryMethod is HOME_DELIVERY.' },
        city: { type: 'STRING', description: 'Delivery city (e.g. عدن / Aden).' },
        area: { type: 'STRING', description: 'District or area (e.g. خور مكسر).' },
        street: { type: 'STRING', description: 'Street name (for HOME_DELIVERY).' },
        buildingDetails: { type: 'STRING', description: 'Building/apartment/landmark (for HOME_DELIVERY).' },
        locationName: { type: 'STRING', description: 'Location label (for CUSTOM_LOCATION).' },
        addressDescription: { type: 'STRING', description: 'Address description (for CUSTOM_LOCATION).' },
        contactPhone: { type: 'STRING', description: 'Recipient phone number (8-15 digits, optional leading +).' },
        instructions: { type: 'STRING', description: 'Delivery instructions or landmark (required for HOME_DELIVERY).' },
        paymentMethodId: { type: 'STRING', description: 'Active dynamic payment method UUID.' },
        legacyPaymentMethod: {
          type: 'STRING',
          description: 'Fallback payment enum (e.g. CASH_ON_DELIVERY) if paymentMethodId is not specified.',
          enum: ['CASH_ON_DELIVERY', 'BANK_TRANSFER', 'CREDIT_CARD', 'APPLE_PAY', 'TABBY', 'TAMARA'],
        },
        couponCode: { type: 'STRING', description: 'Optional promo/coupon code.' },
        notes: { type: 'STRING', description: 'Optional customer order notes.' },
      },
    },
  },
  {
    name: 'confirm_order',
    description:
      'Create the order transactionally in PostgreSQL after the final summary has been presented and the customer explicitly confirmed.',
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
    description: 'Check the status and summary of the customer own order by orderNumber, or list recent orders.',
    parameters: {
      type: 'OBJECT',
      properties: {
        orderNumber: { type: 'STRING', description: 'Optional order number such as TWD-261227-12345.' },
      },
    },
  },
  {
    name: 'update_cart_qty',
    description: 'Update the quantity of a cart item by itemId, productId, or sku.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemId: { type: 'STRING', description: 'Cart item UUID.' },
        productId: { type: 'STRING', description: 'Product UUID.' },
        sku: { type: 'STRING', description: 'Product SKU.' },
        quantity: { type: 'INTEGER', description: 'New positive quantity.' },
      },
      required: ['quantity'],
    },
  },
  {
    name: 'get_cart_summary',
    description: 'Get a summary of active cart items, unit prices, total in YER, and current order state.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'set_delivery_address',
    description: 'Save delivery address text and optional location coordinates, then advance state to AWAITING_PAYMENT_METHOD.',
    parameters: {
      type: 'OBJECT',
      properties: {
        addressText: { type: 'STRING', description: 'Customer delivery address text.' },
        latitude: { type: 'NUMBER', description: 'Optional latitude coordinate.' },
        longitude: { type: 'NUMBER', description: 'Optional longitude coordinate.' },
        name: { type: 'STRING', description: 'Optional location name.' },
      },
      required: ['addressText'],
    },
  },
  {
    name: 'set_payment_method',
    description: 'Set payment method (COD, KURAIMI, or BANK_TRANSFER) and advance state to AWAITING_CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        paymentMethod: {
          type: 'STRING',
          description: 'Payment method code.',
          enum: ['COD', 'KURAIMI', 'BANK_TRANSFER'],
        },
        paymentMethodId: { type: 'STRING', description: 'Optional specific paymentMethodId UUID.' },
      },
    },
  },
  {
    name: 'submit_order_for_approval',
    description: 'Submit the confirmed order for admin approval (status PENDING_APPROVAL) after explicit customer confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        confirmed: { type: 'BOOLEAN', description: 'Must be true after explicit customer confirmation.' },
        notes: { type: 'STRING', description: 'Optional order note.' },
      },
      required: ['confirmed'],
    },
  },
];

export const WHATSAPP_READ_ONLY_DRAFT_TOOL_DEFINITIONS: AiToolDefinition[] = WHATSAPP_TOOL_DEFINITIONS.filter((tool) =>
  READ_ONLY_DRAFT_TOOL_NAMES.has(tool.name),
);

@Injectable()
export class WhatsAppCommerceToolsService {
  private readonly logger = new Logger(WhatsAppCommerceToolsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly productsPublic: ProductsPublicService,
    private readonly cart: CartService,
    private readonly delivery: DeliveryService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly coupons: CouponsService,
    private readonly settings: SettingsService,
    private readonly orders: OrdersService,
    private readonly waCustomers: WhatsAppCustomerService,
    private readonly qualification: WholesaleQualificationService,
  ) {}

  async executeTool(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const started = Date.now();
    let success = true;
    let errorMessage: string | undefined;
    let result: Record<string, unknown>;

    try {
      result = await this.dispatchTool(name, args, ctx);
      if (result.ok === false) {
        success = false;
        errorMessage = typeof result.message === 'string' ? result.message : String(result.errorCode ?? 'Tool returned error');
      }
    } catch (err) {
      success = false;
      const msg = err instanceof HttpException ? extractHttpMessage(err) : (err as Error).message || 'Operation failed';
      errorMessage = msg;
      result = {
        ok: false,
        errorCode: err instanceof HttpException ? `HTTP_${err.getStatus()}` : 'INTERNAL_ERROR',
        message: msg,
      };
    }

    if (!ctx.readOnlyDraft) {
      await this.prisma.aiToolLog
        .create({
          data: {
            conversationId: ctx.conversationId,
            customerId: ctx.customerId,
            provider: 'gemini',
            model: ctx.model,
            toolName: name,
            args: redact(args) as Prisma.InputJsonValue,
            resultSummary: summarizeToolResult(result) as Prisma.InputJsonValue,
            success,
            errorMessage: errorMessage?.slice(0, 500),
            durationMs: Date.now() - started,
          },
        })
        .catch(() => undefined);
    }

    return result;
  }

  private async dispatchTool(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<Record<string, unknown>> {
    if (ctx.readOnlyDraft && !READ_ONLY_DRAFT_TOOL_NAMES.has(name)) {
      return {
        ok: false,
        errorCode: 'TOOL_DISABLED_IN_DRAFT_MODE',
        message: `Tool ${name} is disabled in read-only AI draft mode`,
      };
    }

    // Defense-in-depth: never allow wholesale prices, catalog searches, cart actions, or order creation before ELIGIBLE status.
    await this.qualification.assertEligible(ctx.customerId);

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
      case 'update_cart_qty':
        return this.updateCartQty(args, ctx);
      case 'remove_from_cart':
        return this.removeFromCart(args, ctx);
      case 'get_cart_summary':
        return this.getCartSummary(ctx);
      case 'set_delivery_address':
        return this.setDeliveryAddress(args, ctx);
      case 'set_payment_method':
        return this.setPaymentMethod(args, ctx);
      case 'calculate_cart':
        return this.calculateCart(args, ctx);
      case 'confirm_order':
        return this.confirmOrder(args, ctx);
      case 'submit_order_for_approval':
        return this.submitOrderForApproval(args, ctx);
      case 'get_order_status':
        return this.getOrderStatus(args, ctx);
      default:
        return { ok: false, errorCode: 'UNKNOWN_TOOL', message: `Unsupported tool: ${name}` };
    }
  }

  private normalizeImageUrl(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const publicUrl = this.config.get<string>('publicUrl');
    const driver = this.config.get<string>('storage.driver');
    const mediaBaseUrl = driver === 's3' ? this.config.get<string>('storage.s3.publicUrl') : undefined;
    return normalizeMediaUrl(raw, { publicUrl, mediaBaseUrl }) ?? null;
  }

  private async toProductCard(rawProduct: Record<string, unknown>): Promise<WhatsAppProductCard> {
    const card = rawProduct as {
      id: string;
      slug: string;
      nameEn?: string;
      nameAr?: string;
      name?: string;
      shortDescEn?: string | null;
      shortDescAr?: string | null;
      shortDescription?: string | null;
      price: string;
      originalPrice: string;
      discountPercent: number;
      inStock: boolean;
      availableQuantity: number;
      image: string | null;
      variants?: Array<{
        id: string;
        title?: string;
        titleEn?: string;
        titleAr?: string;
        type: string;
        value: string;
        price?: string;
        inStock?: boolean;
        availableQuantity?: number;
      }>;
    };
    const dbProduct = await this.prisma.product.findUnique({
      where: { id: card.id },
      select: { nameEn: true, nameAr: true, shortDescEn: true, shortDescAr: true },
    });
    const variants = (card.variants ?? []).map((v) => ({
      variantId: v.id,
      titleEn: v.titleEn ?? v.title ?? '',
      titleAr: v.titleAr ?? v.title ?? '',
      type: v.type,
      value: v.value,
      priceYER: v.price ?? card.price,
      inStock: v.inStock ?? card.inStock,
      availableQuantity: v.availableQuantity ?? 0,
    }));

    return {
      productId: card.id,
      slug: card.slug,
      nameEn: dbProduct?.nameEn ?? card.nameEn ?? card.name ?? '',
      nameAr: dbProduct?.nameAr ?? card.nameAr ?? card.name ?? '',
      shortDescEn: dbProduct?.shortDescEn ?? card.shortDescEn ?? card.shortDescription ?? null,
      shortDescAr: dbProduct?.shortDescAr ?? card.shortDescAr ?? card.shortDescription ?? null,
      priceYER: card.price,
      originalPriceYER: card.originalPrice,
      discountPercent: card.discountPercent ?? 0,
      currency: 'YER',
      inStock: card.inStock,
      availableQuantity: card.availableQuantity ?? 0,
      imageUrl: this.normalizeImageUrl(card.image),
      variants,
    };
  }

  private async searchProducts(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 100) : undefined;
    const categoryArg = typeof args.category === 'string' ? args.category.trim().slice(0, 80) : undefined;
    const maxPrice = typeof args.maxPrice === 'number' && Number.isFinite(args.maxPrice) && args.maxPrice > 0 ? args.maxPrice : undefined;
    const inStockOnly = args.inStockOnly === undefined ? true : Boolean(args.inStockOnly);
    const limit = Math.min(6, Math.max(1, typeof args.limit === 'number' ? Math.trunc(args.limit) : 4));

    const normalizedQuery = query ? normalizeSearchText(query) : '';
    const intentTerms = query ? extractSearchIntents(query) : [];

    let categoryId: string | undefined;
    if (categoryArg) {
      const cat = await this.prisma.category.findFirst({
        where: {
          deletedAt: null,
          isActive: true,
          OR: [
            ...(UUID_RE.test(categoryArg) ? [{ id: categoryArg }] : []),
            { slug: { equals: categoryArg, mode: 'insensitive' } },
            { nameEn: { contains: categoryArg, mode: 'insensitive' } },
            { nameAr: { contains: categoryArg, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      });
      categoryId = cat?.id;
    }

    try {
      const res = await this.productsPublic.list(
        {
          page: 1,
          limit,
          q: query,
          categoryId,
          maxPrice,
          inStock: inStockOnly ? true : undefined,
          sort: 'best_selling',
        } as never,
        ctx.lang,
      );

      const cards = await Promise.all(res.data.map((item) => this.toProductCard(item as unknown as Record<string, unknown>)));
      for (const c of cards) ctx.discoveredProducts.set(c.productId, c);

      let availabilityStatus: 'AVAILABLE' | 'OUT_OF_STOCK' | 'NOT_FOUND' = cards.length > 0 ? 'AVAILABLE' : 'NOT_FOUND';
      if (cards.length === 0 && inStockOnly && query) {
        const anyStockRes = await this.productsPublic
          .list(
            {
              page: 1,
              limit: 2,
              q: query,
              categoryId,
              maxPrice,
              inStock: undefined,
              sort: 'best_selling',
            } as never,
            ctx.lang,
          )
          .catch(() => null);
        if (anyStockRes && anyStockRes.data.length > 0) {
          availabilityStatus = 'OUT_OF_STOCK';
        }
      }

      this.logger.log(
        JSON.stringify({
          event: 'whatsapp.product_search',
          rawQuery: query ?? null,
          normalizedQuery,
          intentTerms,
          filters: { categoryId: categoryId ?? null, maxPrice: maxPrice ?? null, inStockOnly, limit },
          returnedCount: cards.length,
          availabilityStatus,
          topMatches: cards.slice(0, 4).map((c) => ({ productId: c.productId, slug: c.slug, name: c.nameAr || c.nameEn })),
        }),
      );

      return {
        ok: true,
        currency: BASE_CURRENCY,
        availabilityStatus,
        totalMatches: (res.meta as { total?: number } | undefined)?.total ?? cards.length,
        products: cards,
      };
    } catch (err) {
      this.logger.error(
        JSON.stringify({
          event: 'whatsapp.product_search.error',
          rawQuery: query ?? null,
          normalizedQuery,
          intentTerms,
          message: (err as Error).message,
        }),
      );
      return {
        ok: false,
        errorCode: 'SEARCH_ERROR',
        availabilityStatus: 'SEARCH_ERROR',
        message: 'Catalog search failed temporarily; do not claim products are out of stock.',
        products: [],
      };
    }
  }

  private async getProductDetails(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const idOrSlug = typeof args.productIdOrSlug === 'string' ? args.productIdOrSlug.trim() : '';
    if (!idOrSlug) return { ok: false, errorCode: 'INVALID_INPUT', message: 'productIdOrSlug is required' };
    const detail = await this.productsPublic.get(idOrSlug, ctx.lang);
    const card = await this.toProductCard(detail as unknown as Record<string, unknown>);
    ctx.discoveredProducts.set(card.productId, card);
    const gallery = (detail.gallery ?? [])
      .map((g: { url?: string }) => this.normalizeImageUrl(g.url))
      .filter((u): u is string => Boolean(u));
    return {
      ok: true,
      product: {
        ...card,
        description: detail.description,
        brand: detail.brand?.name ?? null,
        category: detail.category?.name ?? null,
        gallery,
      },
    };
  }

  private async checkInventory(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const productId = typeof args.productId === 'string' ? args.productId.trim() : '';
    const variantId = typeof args.variantId === 'string' && args.variantId.trim() ? args.variantId.trim() : undefined;
    if (!UUID_RE.test(productId)) return { ok: false, errorCode: 'INVALID_PRODUCT_ID', message: 'Invalid productId' };
    if (variantId && !UUID_RE.test(variantId)) return { ok: false, errorCode: 'INVALID_VARIANT_ID', message: 'Invalid variantId' };

    const [store, product] = await Promise.all([
      this.settings.getStore(),
      this.prisma.product.findFirst({
        where: { id: productId, ...VISIBLE },
        include: { variants: { where: { isActive: true } } },
      }),
    ]);
    if (!product) return { ok: false, errorCode: 'PRODUCT_UNAVAILABLE', message: 'Product is not available for sale' };
    if (product.variants.length > 0 && !variantId) {
      return {
        ok: true,
        productId,
        requiresVariant: true,
        inStock: product.variants.some((v) => v.stockQuantity - v.reservedQuantity > 0),
        variants: product.variants.map((v) => ({
          variantId: v.id,
          titleEn: v.titleEn,
          titleAr: v.titleAr,
          availableQuantity: Math.max(0, v.stockQuantity - v.reservedQuantity),
          priceYER: money(unitPrice(product, v)),
        })),
      };
    }

    if (variantId) {
      const v = product.variants.find((item) => item.id === variantId);
      if (!v) return { ok: false, errorCode: 'VARIANT_UNAVAILABLE', message: 'Variant is not available' };
      const available = Math.max(0, v.stockQuantity - v.reservedQuantity);
      return {
        ok: true,
        productId,
        variantId,
        requiresVariant: false,
        inStock: available > 0,
        availableQuantity: available,
        maxQuantityPerItem: Math.min(available, store.maxQuantityPerItem),
        priceYER: money(unitPrice(product, v)),
      };
    }

    const available = Math.max(0, product.stockQuantity - product.reservedQuantity);
    return {
      ok: true,
      productId,
      variantId: null,
      requiresVariant: false,
      inStock: available > 0,
      availableQuantity: available,
      maxQuantityPerItem: Math.min(available, store.maxQuantityPerItem),
      priceYER: money(unitPrice(product, null)),
    };
  }

  private async syncCartState(ctx: ToolExecutionContext, items: unknown[]) {
    const cartSnapshot = (Array.isArray(items) ? items : []).map((raw) => {
      const it = (raw ?? {}) as Record<string, unknown>;
      const prod = (it.product ?? {}) as Record<string, unknown>;
      return {
        productId: String(it.productId ?? prod.id ?? ''),
        sku: String(it.sku ?? prod.sku ?? ''),
        quantity: Number(it.quantity ?? 1),
        unitPrice: String(it.unitPrice ?? it.price ?? prod.price ?? '0'),
      };
    });
    const orderState = cartSnapshot.length > 0 ? ('CART_BUILDING' as const) : ('IDLE' as const);
    ctx.draftCheckout = {
      ...ctx.draftCheckout,
      orderState,
      cartSnapshot,
      confirmationHash: undefined,
      confirmationIdempotencyKey: undefined,
      quotedTotalYER: undefined,
    };
    await this.waCustomers.updateConversationDraft(ctx.conversationId, ctx.draftCheckout, {
      status: WhatsAppConversationStatus.ACTIVE,
      stage: orderState,
    });
  }

  private async addToCart(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const rawProductId = typeof args.productId === 'string' ? args.productId.trim() : '';
    const rawSku = typeof args.sku === 'string' ? args.sku.trim() : '';
    const variantId = typeof args.variantId === 'string' && args.variantId.trim() ? args.variantId.trim() : undefined;
    const quantity = typeof args.quantity === 'number' && Number.isInteger(args.quantity) && args.quantity > 0 ? args.quantity : 1;

    let productId = rawProductId;
    if (!UUID_RE.test(productId)) {
      const skuLookup = rawSku || rawProductId;
      if (!skuLookup) return { ok: false, errorCode: 'INVALID_PRODUCT_ID', message: 'Invalid productId' };
      const bySku = await this.prisma.product.findFirst({
        where: { sku: { equals: skuLookup, mode: 'insensitive' }, ...VISIBLE },
        select: { id: true },
      });
      if (!bySku) return { ok: false, errorCode: 'INVALID_PRODUCT_ID', message: 'Invalid productId' };
      productId = bySku.id;
    }
    if (variantId && !UUID_RE.test(variantId)) return { ok: false, errorCode: 'INVALID_VARIANT_ID', message: 'Invalid variantId' };

    const cart = await this.cart.add(ctx.customerId, productId, variantId, quantity, ctx.lang);
    await this.syncCartState(ctx, cart.items as unknown[]);
    return { ok: true, cart: compactCart(cart) };
  }

  private async updateCart(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const itemId = typeof args.itemId === 'string' ? args.itemId.trim() : '';
    const quantity = typeof args.quantity === 'number' ? Math.trunc(args.quantity) : 0;
    if (!UUID_RE.test(itemId)) return { ok: false, errorCode: 'INVALID_ITEM_ID', message: 'Invalid cart itemId' };
    if (quantity <= 0) return { ok: false, errorCode: 'INVALID_QUANTITY', message: 'Quantity must be at least 1' };

    const cart = await this.cart.update(ctx.customerId, itemId, quantity, ctx.lang);
    await this.syncCartState(ctx, cart.items as unknown[]);
    return { ok: true, cart: compactCart(cart) };
  }

  private async updateCartQty(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const rawItemId = typeof args.itemId === 'string' ? args.itemId.trim() : '';
    if (UUID_RE.test(rawItemId)) {
      return this.updateCart(args, ctx);
    }
    const quantity = typeof args.quantity === 'number' ? Math.trunc(args.quantity) : 0;
    if (quantity <= 0) return { ok: false, errorCode: 'INVALID_QUANTITY', message: 'Quantity must be at least 1' };

    const rawProductId = typeof args.productId === 'string' ? args.productId.trim() : '';
    const rawSku = typeof args.sku === 'string' ? args.sku.trim() : '';
    const cart = await this.cart.get(ctx.customerId, ctx.lang);
    const items = (cart.items ?? []) as Array<Record<string, unknown>>;
    let match = items.find(
      (it) =>
        (rawProductId && String(it.productId ?? '') === rawProductId) ||
        (rawSku && String((it.sku ?? (it.product as Record<string, unknown> | undefined)?.sku ?? '')).toLowerCase() === rawSku.toLowerCase()),
    );
    if (!match && rawSku) {
      const prod = await this.prisma.product.findFirst({
        where: { sku: { equals: rawSku, mode: 'insensitive' }, ...VISIBLE },
        select: { id: true },
      });
      if (prod) {
        match = items.find((it) => String(it.productId ?? '') === prod.id);
      }
    }
    const resolvedItemId = typeof match?.id === 'string' ? match.id : '';
    if (!UUID_RE.test(resolvedItemId)) {
      return { ok: false, errorCode: 'CART_ITEM_NOT_FOUND', message: 'Cart item not found' };
    }
    return this.updateCart({ itemId: resolvedItemId, quantity }, ctx);
  }

  private async removeFromCart(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    if (args.clearAll === true) {
      await this.cart.clear(ctx.customerId);
      await this.syncCartState(ctx, []);
      return { ok: true, cleared: true, cart: { items: [], summary: { itemCount: 0, total: '0.00', currency: BASE_CURRENCY } } };
    }
    const itemId = typeof args.itemId === 'string' ? args.itemId.trim() : '';
    if (!UUID_RE.test(itemId)) return { ok: false, errorCode: 'INVALID_ITEM_ID', message: 'Invalid cart itemId' };
    const cart = await this.cart.remove(ctx.customerId, itemId, ctx.lang);
    await this.syncCartState(ctx, cart.items as unknown[]);
    return { ok: true, cart: compactCart(cart) };
  }

  private mergeDraftFromArgs(args: Record<string, unknown>, existing: WhatsAppDraftCheckout): WhatsAppDraftCheckout {
    const next: WhatsAppDraftCheckout = { ...existing };
    if (typeof args.deliveryMethod === 'string' && args.deliveryMethod in DeliveryMethod) {
      const dm = args.deliveryMethod as DeliveryMethod;
      if (dm !== next.deliveryMethod) {
        next.deliveryMethod = dm;
        // Clear method-specific targets when switching delivery method.
        if (dm !== DeliveryMethod.PICKUP_POINT) next.pickupPointId = undefined;
        if (dm !== DeliveryMethod.HOME_DELIVERY) next.addressId = undefined;
      }
    }
    if (typeof args.pickupPointId === 'string' && UUID_RE.test(args.pickupPointId.trim())) {
      next.pickupPointId = args.pickupPointId.trim();
      next.deliveryMethod = DeliveryMethod.PICKUP_POINT;
    }
    if (typeof args.addressId === 'string' && UUID_RE.test(args.addressId.trim())) {
      next.addressId = args.addressId.trim();
      next.deliveryMethod = DeliveryMethod.HOME_DELIVERY;
    }

    const detailFields = ['city', 'area', 'street', 'buildingDetails', 'locationName', 'addressDescription', 'contactPhone', 'instructions'] as const;
    const detailPatch: Record<string, unknown> = { ...(next.deliveryDetails ?? {}) };
    let touchedDetails = false;
    for (const f of detailFields) {
      if (typeof args[f] === 'string' && args[f].trim()) {
        detailPatch[f] = args[f].trim();
        touchedDetails = true;
      }
    }
    if (touchedDetails) next.deliveryDetails = detailPatch;

    if (typeof args.paymentMethodId === 'string' && UUID_RE.test(args.paymentMethodId.trim())) {
      next.paymentMethodId = args.paymentMethodId.trim();
      next.legacyPaymentMethod = undefined;
    } else if (typeof args.legacyPaymentMethod === 'string' && args.legacyPaymentMethod in PaymentMethod) {
      next.legacyPaymentMethod = args.legacyPaymentMethod as PaymentMethod;
    }

    if (typeof args.couponCode === 'string') {
      const code = args.couponCode.trim().toUpperCase();
      next.couponCode = code || undefined;
    }
    if (typeof args.notes === 'string') {
      next.notes = args.notes.trim() || undefined;
    }
    return next;
  }

  private async calculateCart(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const merged = this.mergeDraftFromArgs(args, ctx.draftCheckout);
    const [cart, store, deliveryMethods, pickupPointsRes, paymentOptions] = await Promise.all([
      this.cart.get(ctx.customerId, ctx.lang),
      this.settings.getStore(),
      this.delivery.listEnabledMethods(ctx.lang),
      this.delivery.listPublicPickupPoints({ page: 1, limit: 20 }, ctx.lang),
      this.paymentMethods.listCustomerMethods({}, ctx.lang),
    ]);
    const pickupPoints = pickupPointsRes.data;

    if (!cart.items.length) {
      ctx.draftCheckout = merged;
      await this.waCustomers.updateConversationDraft(ctx.conversationId, merged, {
        status: WhatsAppConversationStatus.ACTIVE,
        stage: 'BROWSING',
      });
      return {
        ok: true,
        cart: compactCart(cart),
        readyToConfirm: false,
        missingFields: ['cart_items'],
        deliveryMethods,
        pickupPoints,
        paymentMethods: paymentOptions,
      };
    }

    if (cart.summary.hasIssues) {
      ctx.draftCheckout = { ...merged, confirmationHash: undefined, confirmationIdempotencyKey: undefined };
      await this.waCustomers.updateConversationDraft(ctx.conversationId, ctx.draftCheckout, {
        status: WhatsAppConversationStatus.ACTIVE,
        stage: 'CART',
      });
      return {
        ok: false,
        errorCode: 'CART_HAS_ISSUES',
        message: 'Some cart items are unavailable or exceed available stock. Adjust or remove them first.',
        cart: compactCart(cart),
      };
    }

    const cartRows = await this.prisma.cartItem.findMany({
      where: { customerId: ctx.customerId, product: PRICED },
      include: { product: true, variant: true },
      orderBy: { createdAt: 'asc' },
    });
    const lines = cartRows.map((row) => ({
      productId: row.productId,
      variantId: row.variantId,
      quantity: row.quantity,
      unitPrice: unitPrice(row.product, row.variant),
    }));
    const subtotal = round2(lines.reduce((s, l) => s.plus(l.unitPrice.times(l.quantity)), D(0)));

    let couponEval: Awaited<ReturnType<CouponsService['evaluate']>> | null = null;
    let couponError: string | undefined;
    if (merged.couponCode) {
      try {
        couponEval = await this.coupons.evaluate(merged.couponCode, ctx.customerId, subtotal);
      } catch (e) {
        couponError = e instanceof HttpException ? extractHttpMessage(e) : (e as Error).message;
      }
    }

    const missingFields: string[] = [];
    let resolvedDelivery: Awaited<ReturnType<DeliveryService['resolveDeliverySelection']>> | null = null;
    let deliveryError: string | undefined;

    if (!merged.deliveryMethod) {
      missingFields.push('deliveryMethod');
    } else {
      try {
        resolvedDelivery = await this.delivery.resolveDeliverySelection(
          ctx.customerId,
          {
            deliveryMethod: merged.deliveryMethod,
            addressId: merged.addressId,
            pickupPointId: merged.pickupPointId,
            deliveryDetails: merged.deliveryDetails as never,
          },
          this.prisma,
          ctx.lang,
        );
      } catch (e) {
        deliveryError = e instanceof HttpException ? extractHttpMessage(e) : (e as Error).message;
        missingFields.push('deliveryDetails');
      }
    }

    let resolvedPayment: Awaited<ReturnType<PaymentMethodsService['resolveForCheckout']>> | null = null;
    let paymentError: string | undefined;
    const baseAfterDiscount = round2(subtotal.minus(couponEval?.discount ?? D(0)));
    const deliveryCity =
      resolvedDelivery && typeof resolvedDelivery.deliveryDetails.city === 'string' ? resolvedDelivery.deliveryDetails.city : null;

    if (!merged.paymentMethodId && !merged.legacyPaymentMethod) {
      missingFields.push('paymentMethod');
    } else {
      try {
        resolvedPayment = await this.paymentMethods.resolveForCheckout(
          {
            paymentMethodId: merged.paymentMethodId,
            legacyPaymentMethod: merged.legacyPaymentMethod,
            city: deliveryCity,
            deliveryMethod: resolvedDelivery?.deliveryMethod ?? merged.deliveryMethod,
            orderAmount: baseAfterDiscount,
          },
          this.prisma,
        );
      } catch (e) {
        paymentError = e instanceof HttpException ? extractHttpMessage(e) : (e as Error).message;
        missingFields.push('paymentMethod');
      }
    }

    const totals = resolvedDelivery
      ? resolvedDelivery.legacyAddressMode
        ? computeTotals(
            lines,
            { ...store, defaultShippingFee: money(resolvedDelivery.deliveryFee) },
            couponEval?.coupon ?? null,
            undefined,
            resolvedPayment?.paymentFee ?? null,
          )
        : computeTotals(lines, store, couponEval?.coupon ?? null, resolvedDelivery.deliveryFee, resolvedPayment?.paymentFee ?? null)
      : computeTotals(lines, store, couponEval?.coupon ?? null, D(0), resolvedPayment?.paymentFee ?? null);

    const readyToConfirm = missingFields.length === 0 && !couponError && Boolean(resolvedDelivery) && Boolean(resolvedPayment);
    const quoteHash = readyToConfirm
      ? computeCheckoutHash({
          lines: lines.map((l) => ({
            productId: l.productId,
            variantId: l.variantId,
            quantity: l.quantity,
            unitPrice: money(l.unitPrice),
          })),
          deliveryMethod: resolvedDelivery!.deliveryMethod,
          pickupPointId: resolvedDelivery!.pickupPointId,
          deliveryDetails: resolvedDelivery!.deliveryDetails,
          paymentMethodId: resolvedPayment!.paymentMethodId,
          legacyPaymentMethod: resolvedPayment!.legacyMethod,
          couponCode: couponEval?.coupon.code ?? null,
          totalAmount: money(totals.totalAmount),
        })
      : undefined;

    const idempotencyKey =
      quoteHash && ctx.draftCheckout.confirmationHash === quoteHash && ctx.draftCheckout.confirmationIdempotencyKey
        ? ctx.draftCheckout.confirmationIdempotencyKey
        : quoteHash
          ? `wa:${ctx.conversationId}:${quoteHash.slice(0, 16)}`
          : undefined;

    const cartSnapshot = cartRows.map((row) => ({
      productId: row.productId,
      sku: row.product.sku,
      quantity: row.quantity,
      unitPrice: money(unitPrice(row.product, row.variant)),
    }));
    const nextOrderState = readyToConfirm
      ? ('AWAITING_CONFIRMATION' as const)
      : merged.orderState === 'AWAITING_PAYMENT_METHOD' || (Boolean(resolvedDelivery) && missingFields.includes('paymentMethod'))
        ? ('AWAITING_PAYMENT_METHOD' as const)
        : merged.orderState === 'AWAITING_ADDRESS'
          ? ('AWAITING_ADDRESS' as const)
          : ('CART_BUILDING' as const);

    ctx.draftCheckout = {
      ...merged,
      orderState: nextOrderState,
      cartSnapshot,
      confirmationHash: quoteHash,
      confirmationIdempotencyKey: idempotencyKey,
      quotedTotalYER: money(totals.totalAmount),
      quotedCurrency: BASE_CURRENCY,
    };

    await this.waCustomers.updateConversationDraft(ctx.conversationId, ctx.draftCheckout, {
      status: readyToConfirm ? WhatsAppConversationStatus.AWAITING_CONFIRMATION : WhatsAppConversationStatus.ACTIVE,
      stage: nextOrderState,
    });

    return {
      ok: true,
      readyToConfirm,
      missingFields,
      deliveryError,
      paymentError,
      couponError,
      cart: compactCart(cart),
      quote: {
        currency: BASE_CURRENCY,
        subtotal: money(totals.subtotal),
        discountAmount: money(totals.discountAmount),
        shippingFee: money(totals.shippingFee),
        taxAmount: money(totals.taxAmount),
        taxRatePercent: store.taxRatePercent,
        paymentFee: money(resolvedPayment?.paymentFee ?? D(0)),
        totalAmount: money(totals.totalAmount),
        deliveryMethod: resolvedDelivery?.deliveryMethod ?? merged.deliveryMethod ?? null,
        deliveryDetails: resolvedDelivery?.deliveryDetails ?? merged.deliveryDetails ?? null,
        pickupPoint: resolvedDelivery?.pickupPoint ?? null,
        paymentMethod: resolvedPayment
          ? {
              id: resolvedPayment.paymentMethodId,
              code: resolvedPayment.snapshot.code,
              nameEn: resolvedPayment.snapshot.nameEn,
              nameAr: resolvedPayment.snapshot.nameAr,
              instructionsEn: resolvedPayment.snapshot.instructionsEn,
              instructionsAr: resolvedPayment.snapshot.instructionsAr,
            }
          : null,
        couponCode: couponEval?.coupon.code ?? null,
      },
      deliveryMethods: missingFields.includes('deliveryMethod') || deliveryError ? deliveryMethods : undefined,
      pickupPoints: merged.deliveryMethod === DeliveryMethod.PICKUP_POINT && missingFields.includes('deliveryDetails') ? pickupPoints : undefined,
      paymentMethods: missingFields.includes('paymentMethod') || paymentError ? paymentOptions : undefined,
    };
  }

  private async confirmOrder(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    await this.qualification.assertEligible(ctx.customerId);
    if (args.confirmed !== true) {
      return { ok: false, errorCode: 'CONFIRMATION_REQUIRED', message: 'confirmed must be true after customer confirmation.' };
    }
    if (!ctx.allowOrderConfirmation) {
      return {
        ok: false,
        errorCode: 'EXPLICIT_CONFIRMATION_REQUIRED',
        message: 'Customer has not explicitly confirmed in this turn. Present the final summary and ask for confirmation.',
      };
    }
    const previousHash = ctx.draftCheckout.confirmationHash;
    const previousIdempotencyKey = ctx.draftCheckout.confirmationIdempotencyKey;
    if (!previousHash || !previousIdempotencyKey) {
      return {
        ok: false,
        errorCode: 'NO_ACTIVE_QUOTE',
        message: 'No complete checkout quote exists yet. Call calculate_cart first and collect missing delivery/payment fields.',
      };
    }

    // Re-validate live prices, stock, coupon, delivery, and payment right before order placement.
    const check = await this.calculateCart(
      { notes: typeof args.notes === 'string' ? args.notes : ctx.draftCheckout.notes },
      ctx,
    );
    if (check.ok === false || check.readyToConfirm !== true) {
      return {
        ok: false,
        errorCode: 'CHECKOUT_INVALID',
        message: 'Cart or checkout details are no longer valid. Review the updated details with the customer.',
        details: check,
      };
    }
    if (ctx.draftCheckout.confirmationHash !== previousHash) {
      return {
        ok: false,
        errorCode: 'QUOTE_CHANGED',
        message: 'Prices, stock, or checkout totals changed since the last summary. Present the updated total and ask the customer to confirm again.',
        quote: check.quote,
      };
    }

    const created = await this.orders.create(
      ctx.customerId,
      {
        deliveryMethod: ctx.draftCheckout.deliveryMethod,
        addressId: ctx.draftCheckout.addressId,
        pickupPointId: ctx.draftCheckout.pickupPointId,
        deliveryDetails: ctx.draftCheckout.deliveryDetails as never,
        paymentMethodId: ctx.draftCheckout.paymentMethodId,
        paymentMethod: ctx.draftCheckout.legacyPaymentMethod,
        couponCode: ctx.draftCheckout.couponCode,
        notes: typeof args.notes === 'string' && args.notes.trim() ? args.notes.trim() : ctx.draftCheckout.notes,
      },
      ctx.lang,
      { idempotencyKey: previousIdempotencyKey },
    );

    const approvalSubmission = args.approvalSubmission === true;
    const nextStage = approvalSubmission ? 'SUBMITTED_FOR_APPROVAL' : 'IDLE';
    ctx.createdOrderId = created.id;
    ctx.draftCheckout = {
      orderState: approvalSubmission ? 'SUBMITTED_FOR_APPROVAL' : 'CONFIRMED',
      draftOrderId: created.id,
    };
    await this.waCustomers.updateConversationDraft(ctx.conversationId, null, {
      status: WhatsAppConversationStatus.COMPLETED,
      stage: nextStage,
      lastOrderId: created.id,
    });

    await this.prisma.auditLog
      .create({
        data: {
          action: 'CREATE',
          entityType: 'WhatsAppOrder',
          entityId: created.id,
          newValues: {
            orderNumber: created.orderNumber,
            customerId: ctx.customerId,
            conversationId: ctx.conversationId,
            approvalStatus: approvalSubmission ? 'PENDING_APPROVAL' : created.status,
            totalAmount: String(created.totalAmount),
            currency: created.currency,
          } as Prisma.InputJsonValue,
        },
      })
      .catch(() => undefined);

    return {
      ok: true,
      orderId: created.id,
      orderNumber: created.orderNumber,
      status: created.status,
      approvalStatus: approvalSubmission ? 'PENDING_APPROVAL' : created.status,
      paymentStatus: created.paymentStatus,
      totalAmount: String(created.totalAmount),
      currency: created.currency,
    };
  }

  private async getCartSummary(ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const cart = await this.cart.get(ctx.customerId, ctx.lang);
    return {
      ok: true,
      orderState: ctx.draftCheckout.orderState ?? 'IDLE',
      cart: compactCart(cart),
    };
  }

  private async setDeliveryAddress(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const addressText = typeof args.addressText === 'string' ? args.addressText.trim() : '';
    if (!addressText) {
      return { ok: false, errorCode: 'INVALID_ADDRESS', message: 'Delivery address text is required.' };
    }
    const lat = typeof args.latitude === 'number' && Number.isFinite(args.latitude) ? args.latitude : undefined;
    const lng = typeof args.longitude === 'number' && Number.isFinite(args.longitude) ? args.longitude : undefined;
    const locName = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined;

    const deliveryDetails: Record<string, unknown> = {
      fullAddressText: addressText,
      areaOrDistrict: locName || addressText.slice(0, 80),
      ...(lat !== undefined && lng !== undefined ? { latitude: lat, longitude: lng } : {}),
    };

    ctx.draftCheckout = {
      ...ctx.draftCheckout,
      orderState: 'AWAITING_PAYMENT_METHOD',
      deliveryMethod: DeliveryMethod.CUSTOM_LOCATION,
      deliveryAddressText: addressText,
      ...(lat !== undefined && lng !== undefined
        ? { deliveryLocation: { latitude: lat, longitude: lng, ...(locName ? { name: locName } : {}), address: addressText } }
        : {}),
      deliveryDetails,
      confirmationHash: undefined,
      confirmationIdempotencyKey: undefined,
      quotedTotalYER: undefined,
    };

    await this.waCustomers.updateConversationDraft(ctx.conversationId, ctx.draftCheckout, {
      status: WhatsAppConversationStatus.ACTIVE,
      stage: 'AWAITING_PAYMENT_METHOD',
    });

    return {
      ok: true,
      orderState: 'AWAITING_PAYMENT_METHOD',
      hasAddress: true,
    };
  }

  private async setPaymentMethod(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const rawCode = typeof args.paymentMethod === 'string' ? args.paymentMethod.trim().toUpperCase() : '';
    const explicitId = typeof args.paymentMethodId === 'string' && UUID_RE.test(args.paymentMethodId.trim())
      ? args.paymentMethodId.trim()
      : undefined;

    let normalizedCode: 'COD' | 'KURAIMI' | 'BANK_TRANSFER' = 'COD';
    let legacyPaymentMethod: PaymentMethod = PaymentMethod.CASH_ON_DELIVERY;
    if (rawCode === 'KURAIMI') {
      normalizedCode = 'KURAIMI';
      legacyPaymentMethod = PaymentMethod.BANK_TRANSFER;
    } else if (rawCode === 'BANK_TRANSFER') {
      normalizedCode = 'BANK_TRANSFER';
      legacyPaymentMethod = PaymentMethod.BANK_TRANSFER;
    }

    let resolvedPaymentMethodId = explicitId;
    if (!resolvedPaymentMethodId) {
      const options = await this.paymentMethods.listCustomerMethods({}, ctx.lang).catch(() => []);
      const match = options.find((opt) => {
        const code = String((opt as Record<string, unknown>).code ?? '').toUpperCase();
        const nameEn = String((opt as Record<string, unknown>).nameEn ?? '').toUpperCase();
        if (normalizedCode === 'COD') return code.includes('COD') || code.includes('CASH') || nameEn.includes('CASH');
        if (normalizedCode === 'KURAIMI') return code.includes('KURAIMI') || nameEn.includes('KURAIMI');
        return code.includes('BANK') || nameEn.includes('BANK');
      });
      if (match && typeof (match as Record<string, unknown>).id === 'string') {
        resolvedPaymentMethodId = (match as Record<string, unknown>).id as string;
      }
    }

    ctx.draftCheckout = {
      ...ctx.draftCheckout,
      paymentMethodCode: normalizedCode,
      paymentMethodId: resolvedPaymentMethodId,
      legacyPaymentMethod: resolvedPaymentMethodId ? undefined : legacyPaymentMethod,
      notes:
        normalizedCode === 'KURAIMI' && !resolvedPaymentMethodId
          ? [ctx.draftCheckout.notes, 'Payment: Kuraimi (كريمي)'].filter(Boolean).join(' | ')
          : ctx.draftCheckout.notes,
    };

    const quoteRes = await this.calculateCart(
      {
        paymentMethodId: resolvedPaymentMethodId,
        legacyPaymentMethod: resolvedPaymentMethodId ? undefined : legacyPaymentMethod,
      },
      ctx,
    );

    return {
      ...quoteRes,
      paymentMethodCode: normalizedCode,
      orderState: ctx.draftCheckout.orderState,
    };
  }

  private async submitOrderForApproval(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    return this.confirmOrder({ ...args, approvalSubmission: true }, ctx);
  }

  private async getOrderStatus(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<Record<string, unknown>> {
    const orderNumber = typeof args.orderNumber === 'string' ? args.orderNumber.trim().toUpperCase() : undefined;
    if (orderNumber) {
      const order = await this.prisma.order.findFirst({
        where: { orderNumber, customerId: ctx.customerId },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          paymentStatus: true,
          deliveryMethod: true,
          totalAmount: true,
          currency: true,
          trackingNumber: true,
          placedAt: true,
          confirmedAt: true,
          shippedAt: true,
          deliveredAt: true,
          cancelledAt: true,
          items: { select: { productNameEn: true, productNameAr: true, variantTitle: true, quantity: true, unitPrice: true, totalPrice: true } },
        },
      });
      if (!order) {
        return { ok: false, errorCode: 'ORDER_NOT_FOUND', message: `No order found with number ${orderNumber} for this customer.` };
      }
      return {
        ok: true,
        order: {
          ...order,
          totalAmount: money(order.totalAmount),
          items: order.items.map((i) => ({
            ...i,
            unitPrice: money(i.unitPrice),
            totalPrice: money(i.totalPrice),
          })),
        },
      };
    }

    const recent = await this.prisma.order.findMany({
      where: { customerId: ctx.customerId },
      orderBy: { placedAt: 'desc' },
      take: 5,
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentStatus: true,
        totalAmount: true,
        currency: true,
        placedAt: true,
      },
    });
    return {
      ok: true,
      orders: recent.map((o) => ({ ...o, totalAmount: money(o.totalAmount) })),
    };
  }
}

function compactCart(cart: Awaited<ReturnType<CartService['get']>>) {
  return {
    items: cart.items.map((item) => ({
      itemId: item.id,
      productId: item.product.id,
      name: item.product.name,
      variantId: item.variant?.id ?? null,
      variantTitle: item.variant?.title ?? null,
      quantity: item.quantity,
      unitPriceYER: item.unitPrice,
      lineTotalYER: item.lineTotal,
      available: item.available,
      issue: item.issue,
    })),
    summary: cart.summary,
  };
}

function computeCheckoutHash(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function extractHttpMessage(err: HttpException): string {
  const res = err.getResponse();
  if (typeof res === 'string') return res;
  if (res && typeof res === 'object' && 'message' in res) {
    const m = (res as { message?: unknown }).message;
    if (Array.isArray(m)) return m.join('; ');
    if (typeof m === 'string') return m;
  }
  return err.message;
}

function summarizeToolResult(result: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ok: result.ok !== false };
  if (typeof result.errorCode === 'string') out.errorCode = result.errorCode;
  if (typeof result.readyToConfirm === 'boolean') out.readyToConfirm = result.readyToConfirm;
  if (typeof result.orderNumber === 'string') out.orderNumber = result.orderNumber;
  if (Array.isArray(result.products)) out.productCount = result.products.length;
  return out;
}
