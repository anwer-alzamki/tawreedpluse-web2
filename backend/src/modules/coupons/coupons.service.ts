import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Coupon, Prisma } from '@prisma/client';
import { pick, type Lang } from '../../common/decorators';
import { D, money } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import type { Tx } from '../inventory/inventory.service';
import { couponDiscount } from '../orders/order-pricing';
import type { CouponQueryDto, CreateCouponDto, UpdateCouponDto } from './dto/coupon.dto';
import { BASE_CURRENCY } from '../currency/currency';

export class CouponError extends BadRequestException {
  constructor(
    public readonly reason: 'NOT_FOUND' | 'INACTIVE' | 'NOT_STARTED' | 'EXPIRED' | 'MIN_ORDER' | 'USAGE_LIMIT' | 'CUSTOMER_LIMIT',
    message: string,
  ) {
    super({ message, errors: [{ field: 'couponCode', reason }] });
  }
}

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- admin
  async list(q: CouponQueryDto) {
    const now = new Date();
    const where: Prisma.CouponWhereInput = {
      deletedAt: null,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.state === 'active' ? { isActive: true, startDate: { lte: now }, endDate: { gte: now } } : {}),
      ...(q.state === 'scheduled' ? { startDate: { gt: now } } : {}),
      ...(q.state === 'expired' ? { endDate: { lt: now } } : {}),
      ...(q.search ? { code: { contains: q.search.toUpperCase() } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.coupon.findMany({
        where,
        include: { _count: { select: { usages: true } } },
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['createdAt', 'code', 'endDate', 'usedCount'], { createdAt: 'desc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.coupon.count({ where }),
    ]);
    return paginated(items.map((c) => ({ ...c, state: this.state(c) })), total, q.page, q.limit);
  }

  async get(id: string) {
    const c = await this.prisma.coupon.findFirst({ where: { id, deletedAt: null } });
    if (!c) throw new NotFoundException('Coupon not found');
    const agg = await this.prisma.couponUsage.aggregate({ where: { couponId: id }, _sum: { discountAmount: true }, _count: true });
    return { ...c, state: this.state(c), totalDiscountGiven: money(agg._sum.discountAmount), redemptions: agg._count };
  }

  async create(dto: CreateCouponDto) {
    this.assertRules(dto);
    if (await this.prisma.coupon.findUnique({ where: { code: dto.code } })) throw new ConflictException('Coupon code already exists');
    return this.prisma.coupon.create({ data: { ...dto, startDate: new Date(dto.startDate), endDate: new Date(dto.endDate) } });
  }

  async update(id: string, dto: UpdateCouponDto) {
    const current = await this.get(id);
    this.assertRules({
      discountType: dto.discountType ?? current.discountType,
      discountValue: dto.discountValue ?? current.discountValue.toString(),
      startDate: dto.startDate ?? current.startDate.toISOString(),
      endDate: dto.endDate ?? current.endDate.toISOString(),
    });
    if (dto.code && dto.code !== current.code) {
      if (current.usedCount > 0) throw new BadRequestException('The code of a coupon that has been used cannot be changed');
      if (await this.prisma.coupon.findUnique({ where: { code: dto.code } })) throw new ConflictException('Coupon code already exists');
    }
    return this.prisma.coupon.update({
      where: { id },
      data: { ...dto, startDate: dto.startDate ? new Date(dto.startDate) : undefined, endDate: dto.endDate ? new Date(dto.endDate) : undefined },
    });
  }

  async remove(id: string) {
    const c = await this.get(id);
    if (c.usedCount > 0) {
      await this.prisma.coupon.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, code: `${c.code}-DEL-${Date.now()}` } });
    } else {
      await this.prisma.coupon.delete({ where: { id } });
    }
    return { id, deleted: true };
  }

  async usages(id: string, page = 1, limit = 20) {
    await this.get(id);
    const where = { couponId: id };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.couponUsage.findMany({
        where,
        orderBy: { usedAt: 'desc' },
        include: {
          customer: { select: { id: true, fullName: true, email: true } },
          order: { select: { id: true, orderNumber: true, totalAmount: true, status: true } },
        },
        ...pageArgs(page, limit),
      }),
      this.prisma.couponUsage.count({ where }),
    ]);
    return paginated(items, total, page, limit);
  }

  // ---------------------------------------------------------------- checkout
  /**
   * Validates a coupon for a customer and subtotal. Pass `tx` during checkout so
   * the coupon row is locked (FOR UPDATE) and limits cannot be exceeded concurrently.
   */
  async evaluate(code: string, customerId: string, subtotal: Prisma.Decimal, tx?: Tx) {
    const db = tx ?? this.prisma;
    const normalized = code.trim().toUpperCase();
    if (tx) await tx.$queryRaw`SELECT id FROM coupons WHERE code = ${normalized} FOR UPDATE`;
    const coupon = await db.coupon.findFirst({ where: { code: normalized, deletedAt: null } });
    if (!coupon) throw new CouponError('NOT_FOUND', 'Coupon code is not valid');
    if (!coupon.isActive) throw new CouponError('INACTIVE', 'This coupon is no longer active');
    const now = new Date();
    if (coupon.startDate > now) throw new CouponError('NOT_STARTED', 'This coupon is not active yet');
    if (coupon.endDate < now) throw new CouponError('EXPIRED', 'This coupon has expired');
    if (D(subtotal).lessThan(coupon.minOrderAmount)) {
      throw new CouponError('MIN_ORDER', `Minimum order amount for this coupon is ${money(coupon.minOrderAmount)} ${BASE_CURRENCY}`);
    }
    if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) throw new CouponError('USAGE_LIMIT', 'This coupon has reached its usage limit');
    if (coupon.perCustomerLimit !== null) {
      const used = await db.couponUsage.count({ where: { couponId: coupon.id, customerId } });
      if (used >= coupon.perCustomerLimit) throw new CouponError('CUSTOMER_LIMIT', 'You have already used this coupon');
    }
    return { coupon, discount: couponDiscount(D(subtotal), coupon) };
  }

  async validateForCustomer(code: string, customerId: string, subtotal: Prisma.Decimal, lang: Lang) {
    const { coupon, discount } = await this.evaluate(code, customerId, subtotal);
    return {
      valid: true,
      code: coupon.code,
      discountType: coupon.discountType,
      discountValue: money(coupon.discountValue),
      maxDiscount: coupon.maxDiscount ? money(coupon.maxDiscount) : null,
      minOrderAmount: money(coupon.minOrderAmount),
      subtotal: money(subtotal),
      discountAmount: money(discount),
      description: pick(lang, coupon.descriptionEn, coupon.descriptionAr),
      endDate: coupon.endDate,
    };
  }

  /** Admin preview: validates a code against a subtotal (per-customer limits are not checked). */
  async preview(code: string, subtotal: string) {
    const base = { code: code.trim().toUpperCase(), subtotal: money(subtotal) };
    try {
      const { coupon, discount } = await this.evaluate(code, '00000000-0000-0000-0000-000000000000', D(subtotal));
      return {
        ...base,
        valid: true,
        couponId: coupon.id,
        discountType: coupon.discountType,
        discountValue: money(coupon.discountValue),
        discountAmount: money(discount),
        totalAfterDiscount: money(D(subtotal).minus(discount)),
      };
    } catch (e) {
      if (e instanceof CouponError) {
        return { ...base, valid: false, reason: e.reason, message: e.message, discountAmount: '0.00', totalAfterDiscount: money(subtotal) };
      }
      throw e;
    }
  }

  async redeem(tx: Tx, couponId: string, customerId: string, orderId: string, discountAmount: Prisma.Decimal) {
    await tx.coupon.update({ where: { id: couponId }, data: { usedCount: { increment: 1 } } });
    await tx.couponUsage.create({ data: { couponId, customerId, orderId, discountAmount } });
  }

  /** Reverts a redemption (order cancelled before fulfilment). */
  async revert(tx: Tx, orderId: string) {
    const usage = await tx.couponUsage.findUnique({ where: { orderId } });
    if (!usage) return;
    await tx.couponUsage.delete({ where: { id: usage.id } });
    await tx.$executeRaw`UPDATE coupons SET "usedCount" = GREATEST(0, "usedCount" - 1) WHERE id = ${usage.couponId}`;
  }

  private state(c: Coupon): 'active' | 'scheduled' | 'expired' | 'inactive' | 'exhausted' {
    const now = new Date();
    if (!c.isActive) return 'inactive';
    if (c.endDate < now) return 'expired';
    if (c.startDate > now) return 'scheduled';
    if (c.usageLimit !== null && c.usedCount >= c.usageLimit) return 'exhausted';
    return 'active';
  }

  private assertRules(d: { discountType: string; discountValue: string; startDate: string; endDate: string }) {
    if (D(d.discountValue).lessThanOrEqualTo(0)) throw new BadRequestException('discountValue must be greater than 0');
    if (d.discountType === 'PERCENTAGE' && D(d.discountValue).greaterThan(100)) throw new BadRequestException('Percentage discount cannot exceed 100');
    if (new Date(d.endDate) <= new Date(d.startDate)) throw new BadRequestException('endDate must be after startDate');
  }
}
