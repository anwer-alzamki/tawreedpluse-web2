import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WholesaleQualificationStatus } from '@prisma/client';
import { pick, type Lang } from '../../common/decorators';
import { money } from '../../common/utils/money';
import { PrismaService } from '../../database/prisma.service';
import { SettingsService } from '../app-content/settings.service';
import { computeTotals } from '../orders/order-pricing';
import { PUBLIC_CARD_SELECT, ProductsPublicService } from '../products/products-public.service';
import { BASE_CURRENCY } from '../currency/currency';
import { PRICED, unitPrice } from '../products/pricing';

const CART_INCLUDE = {
  product: { select: { ...PUBLIC_CARD_SELECT, deletedAt: true, status: true, category: { select: { id: true, nameEn: true, nameAr: true, slug: true, isActive: true } } } },
  variant: { select: { id: true, sku: true, titleEn: true, titleAr: true, type: true, value: true, additionalPriceYER: true, stockQuantity: true, reservedQuantity: true, isActive: true } },
} satisfies Prisma.CartItemInclude;

type CartRow = Prisma.CartItemGetPayload<{ include: typeof CART_INCLUDE }>;

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly products: ProductsPublicService,
  ) {}

  private evaluate(row: CartRow, maxPerItem: number) {
    const p = row.product;
    const visible = !p.deletedAt && p.status === 'ACTIVE' && p.category.isActive;
    const variantOk = row.variant ? row.variant.isActive : p.variants.length === 0;
    const holder = row.variant ?? p;
    const available = Math.max(0, holder.stockQuantity - holder.reservedQuantity);
    let issue: 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK' | null = null;
    if (!visible || !variantOk) issue = 'UNAVAILABLE';
    else if (available === 0) issue = 'OUT_OF_STOCK';
    else if (row.quantity > available) issue = 'INSUFFICIENT_STOCK';
    return { available, maxQuantity: Math.min(available, maxPerItem), issue, price: unitPrice(p, row.variant) };
  }

  private async assertWholesaleEligible(customerId: string) {
    const c = await this.prisma.customer?.findUnique?.({
      where: { id: customerId },
      select: { status: true, deletedAt: true, qualificationStatus: true },
    });
    if (!c) return;
    if (c.deletedAt || c.status !== 'ACTIVE') {
      throw new ForbiddenException('Customer account is suspended or inactive');
    }
    if (c.qualificationStatus && c.qualificationStatus !== WholesaleQualificationStatus.ELIGIBLE) {
      throw new ForbiddenException('Wholesale qualification is required before using the cart');
    }
  }

  async get(customerId: string, lang: Lang) {
    await this.assertWholesaleEligible(customerId);
    const store = await this.settings.getStore();
    // Items of products without a YER price (SAR product before any rate exists) are kept but not shown or sold.
    const rows = await this.prisma.cartItem.findMany({ where: { customerId, product: PRICED }, include: CART_INCLUDE, orderBy: { createdAt: 'asc' } });
    const items = rows.map((row) => {
      const e = this.evaluate(row, store.maxQuantityPerItem);
      return {
        id: row.id,
        quantity: row.quantity,
        unitPrice: money(e.price),
        lineTotal: money(e.price.times(row.quantity)),
        available: e.available,
        maxQuantity: e.maxQuantity,
        issue: e.issue,
        product: this.products.toCard(row.product, lang),
        variant: row.variant
          ? { id: row.variant.id, sku: row.variant.sku, title: pick(lang, row.variant.titleEn, row.variant.titleAr), type: row.variant.type, value: row.variant.value }
          : null,
      };
    });
    const purchasable = rows
      .map((row) => ({ row, e: this.evaluate(row, store.maxQuantityPerItem) }))
      .filter(({ e }) => e.issue === null)
      .map(({ row, e }) => ({ unitPrice: e.price, quantity: row.quantity }));
    const totals = computeTotals(purchasable, store);
    return {
      items,
      summary: {
        itemCount: items.reduce((n, i) => n + i.quantity, 0),
        subtotal: money(totals.subtotal),
        shippingFee: money(totals.shippingFee),
        taxAmount: money(totals.taxAmount),
        taxRatePercent: store.taxRatePercent,
        total: money(totals.totalAmount),
        currency: BASE_CURRENCY,
        freeShippingThreshold: store.freeShippingThreshold,
        hasIssues: items.some((i) => i.issue !== null),
      },
    };
  }

  async add(customerId: string, productId: string, variantId: string | undefined, quantity: number, lang: Lang) {
    await this.assertWholesaleEligible(customerId);
    const store = await this.settings.getStore();
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null, status: 'ACTIVE', category: { isActive: true }, ...PRICED },
      include: { variants: { where: { isActive: true }, select: { id: true } } },
    });
    if (!product) throw new NotFoundException('Product is not available');
    if (product.variants.length && !variantId) throw new BadRequestException('Please choose a variant');
    if (variantId && !product.variants.some((v) => v.id === variantId)) throw new BadRequestException('Variant is not available');
    if (!product.variants.length && variantId) throw new BadRequestException('This product has no variants');

    const existing = await this.prisma.cartItem.findFirst({ where: { customerId, productId, variantId: variantId ?? null } });
    const nextQty = (existing?.quantity ?? 0) + quantity;
    await this.assertQuantity(productId, variantId, nextQty, store.maxQuantityPerItem);
    if (existing) await this.prisma.cartItem.update({ where: { id: existing.id }, data: { quantity: nextQty } });
    else await this.prisma.cartItem.create({ data: { customerId, productId, variantId: variantId ?? null, quantity } });
    return this.get(customerId, lang);
  }

  async update(customerId: string, itemId: string, quantity: number, lang: Lang) {
    await this.assertWholesaleEligible(customerId);
    const item = await this.prisma.cartItem.findFirst({ where: { id: itemId, customerId } });
    if (!item) throw new NotFoundException('Cart item not found');
    const store = await this.settings.getStore();
    await this.assertQuantity(item.productId, item.variantId ?? undefined, quantity, store.maxQuantityPerItem);
    await this.prisma.cartItem.update({ where: { id: itemId }, data: { quantity } });
    return this.get(customerId, lang);
  }

  async remove(customerId: string, itemId: string, lang: Lang) {
    await this.assertWholesaleEligible(customerId);
    const res = await this.prisma.cartItem.deleteMany({ where: { id: itemId, customerId } });
    if (!res.count) throw new NotFoundException('Cart item not found');
    return this.get(customerId, lang);
  }

  async clear(customerId: string) {
    await this.prisma.cartItem.deleteMany({ where: { customerId } });
    return { cleared: true };
  }

  private async assertQuantity(productId: string, variantId: string | undefined, quantity: number, maxPerItem: number) {
    if (quantity > maxPerItem) throw new BadRequestException(`You can order at most ${maxPerItem} of this item`);
    const holder = variantId
      ? await this.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { stockQuantity: true, reservedQuantity: true } })
      : await this.prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true, reservedQuantity: true } });
    const available = holder.stockQuantity - holder.reservedQuantity;
    if (available <= 0) throw new BadRequestException('This item is out of stock');
    if (quantity > available) throw new BadRequestException(`Only ${available} item(s) available`);
  }
}
