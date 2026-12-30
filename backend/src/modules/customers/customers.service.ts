import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Customer, CustomerStatus, Prisma, WholesaleQualificationStatus } from '@prisma/client';
import { D, money } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { buildExport, type ExportFormat } from '../../common/utils/tabular';
import { PrismaService } from '../../database/prisma.service';
import { AccessControlService } from '../auth/access-control.service';
import { CUSTOMER_PUBLIC_SELECT } from '../auth/selects';
import { TokenService } from '../auth/token.service';
import { ORDER_LIST_INCLUDE, shapeOrderRow } from '../orders/order-selects';
import type {
  AddressDto,
  CustomerQueryDto,
  UpdateAddressDto,
  UpdateCustomerDto,
  UpdateCustomerQualificationDto,
  UpdateProfileDto,
} from './dto/customer.dto';

/** Everything staff may see about a customer. Never includes passwordHash. */
export const CUSTOMER_ADMIN_SELECT = {
  ...CUSTOMER_PUBLIC_SELECT,
  totalSpend: true,
  orderCount: true,
  lastOrderAt: true,
  lastLoginAt: true,
} satisfies Prisma.CustomerSelect;

type AdminCustomer = Prisma.CustomerGetPayload<{ select: typeof CUSTOMER_ADMIN_SELECT }>;
export type CustomerSegment = 'NEW' | 'REGULAR' | 'VIP' | 'AT_RISK' | 'INACTIVE';

const DAY = 86_400_000;

/** Simple RFM-style segment used for badges in the dashboard. */
export function segmentOf(c: Pick<Customer, 'createdAt' | 'totalSpend' | 'orderCount' | 'lastOrderAt'>, now = Date.now()): CustomerSegment {
  if (D(c.totalSpend).greaterThanOrEqualTo(2000) || c.orderCount >= 10) return 'VIP';
  const ageDays = (now - c.createdAt.getTime()) / DAY;
  if (c.orderCount === 0) return ageDays <= 30 ? 'NEW' : 'INACTIVE';
  if (ageDays <= 30) return 'NEW';
  if (c.lastOrderAt && (now - c.lastOrderAt.getTime()) / DAY > 90) return 'AT_RISK';
  return 'REGULAR';
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly access: AccessControlService,
  ) {}

  private shape(c: AdminCustomer) {
    return { ...c, totalSpend: money(c.totalSpend), segment: segmentOf(c) };
  }

  private where(q: CustomerQueryDto): Prisma.CustomerWhereInput {
    return {
      deletedAt: null,
      ...(q.status ? { status: q.status } : {}),
      ...(q.qualificationStatus ? { qualificationStatus: q.qualificationStatus } : {}),
      ...(q.city ? { city: { equals: q.city, mode: 'insensitive' } } : {}),
      ...(q.search
        ? {
            OR: [
              { fullName: { contains: q.search, mode: 'insensitive' } },
              { email: { contains: q.search, mode: 'insensitive' } },
              { phone: { contains: q.search } },
              { businessName: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  // ---------------------------------------------------------------- admin
  async list(q: CustomerQueryDto) {
    const where = this.where(q);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        select: CUSTOMER_ADMIN_SELECT,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['createdAt', 'fullName', 'totalSpend', 'orderCount', 'lastOrderAt'], { createdAt: 'desc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.customer.count({ where }),
    ]);
    return paginated(rows.map((c) => this.shape(c)), total, q.page, q.limit);
  }

  private async find(id: string) {
    const c = await this.prisma.customer.findFirst({ where: { id, deletedAt: null }, select: CUSTOMER_ADMIN_SELECT });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }

  async get(id: string) {
    const c = await this.find(id);
    const [addresses, byStatus, delivered] = await Promise.all([
      this.prisma.customerAddress.findMany({ where: { customerId: id, deletedAt: null }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] }),
      this.prisma.order.groupBy({ by: ['status'], where: { customerId: id }, _count: true }),
      this.prisma.order.aggregate({ where: { customerId: id, status: 'DELIVERED' }, _sum: { totalAmount: true }, _count: true }),
    ]);
    const count = (s: string) => byStatus.find((r) => r.status === s)?._count ?? 0;
    const deliveredCount = delivered._count;
    return {
      ...this.shape(c),
      addresses,
      stats: {
        totalSpend: money(c.totalSpend),
        orderCount: c.orderCount,
        averageOrderValue: money(deliveredCount ? D(delivered._sum.totalAmount).div(deliveredCount) : 0),
        deliveredOrders: deliveredCount,
        cancelledOrders: count('CANCELLED'),
        returnedOrders: count('RETURNED'),
        pendingOrders: count('PENDING'),
        lastOrderAt: c.lastOrderAt,
      },
    };
  }

  async update(id: string, dto: UpdateCustomerDto) {
    await this.find(id);
    await this.assertUnique(id, dto.email, dto.phone);
    await this.prisma.customer.update({ where: { id }, data: dto });
    return this.get(id);
  }

  async setStatus(id: string, status: CustomerStatus) {
    const current = await this.find(id);
    const nextQualification =
      status === CustomerStatus.SUSPENDED
        ? WholesaleQualificationStatus.SUSPENDED
        : current.qualificationStatus === WholesaleQualificationStatus.SUSPENDED
          ? current.qualifiedAt
            ? WholesaleQualificationStatus.ELIGIBLE
            : WholesaleQualificationStatus.NEW
          : current.qualificationStatus;

    await this.prisma.customer.update({
      where: { id },
      data: { status, qualificationStatus: nextQualification },
    });
    if (status === 'SUSPENDED') await this.tokens.revokeAllFor('customer', id);
    await this.access.invalidateCustomer(id);
    return this.get(id);
  }

  async setQualification(id: string, dto: UpdateCustomerQualificationDto, adminId: string) {
    await this.find(id);
    const nextStatus =
      dto.status === WholesaleQualificationStatus.SUSPENDED ? CustomerStatus.SUSPENDED : CustomerStatus.ACTIVE;

    await this.prisma.customer.update({
      where: { id },
      data: {
        qualificationStatus: dto.status,
        status: nextStatus,
        ...(dto.status === WholesaleQualificationStatus.ELIGIBLE
          ? { isWholesaleBuyer: true, qualifiedAt: new Date(), qualifiedById: adminId }
          : {}),
        ...(dto.status === WholesaleQualificationStatus.NOT_ELIGIBLE ? { isWholesaleBuyer: false, qualifiedAt: null } : {}),
        ...(dto.businessName !== undefined ? { businessName: dto.businessName } : {}),
        ...(dto.businessAddress !== undefined ? { businessAddress: dto.businessAddress } : {}),
        ...(dto.notes !== undefined ? { qualificationNotes: dto.notes } : {}),
      },
    });
    if (nextStatus === CustomerStatus.SUSPENDED) {
      await this.tokens.revokeAllFor('customer', id);
    }
    await this.access.invalidateCustomer(id);
    return this.get(id);
  }

  /**
   * Customers without orders are removed permanently. Customers with order history
   * are soft-deleted (and suspended) so financial records stay intact.
   */
  async remove(id: string) {
    await this.find(id);
    const orders = await this.prisma.order.count({ where: { customerId: id } });
    await this.tokens.revokeAllFor('customer', id);
    if (orders === 0) {
      await this.prisma.customer.delete({ where: { id } });
    } else {
      await this.prisma.customer.update({ where: { id }, data: { deletedAt: new Date(), status: 'SUSPENDED' } });
    }
    await this.access.invalidateCustomer(id);
    return { id, deleted: true, permanent: orders === 0 };
  }

  async orders(id: string, page = 1, limit = 20) {
    await this.find(id);
    const where = { customerId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({ where, include: ORDER_LIST_INCLUDE, orderBy: { placedAt: 'desc' }, ...pageArgs(page, limit) }),
      this.prisma.order.count({ where }),
    ]);
    return paginated(rows.map(shapeOrderRow), total, page, limit);
  }

  async notes(id: string) {
    await this.find(id);
    return this.prisma.customerNote.findMany({
      where: { customerId: id },
      orderBy: { createdAt: 'desc' },
      include: { author: { select: { id: true, fullName: true } } },
    });
  }

  async addNote(id: string, body: string, authorId: string) {
    await this.find(id);
    return this.prisma.customerNote.create({
      data: { customerId: id, body, authorId },
      include: { author: { select: { id: true, fullName: true } } },
    });
  }

  async export(q: CustomerQueryDto, format: ExportFormat) {
    const rows = await this.prisma.customer.findMany({ where: this.where(q), select: CUSTOMER_ADMIN_SELECT, orderBy: { createdAt: 'desc' }, take: 50_000 });
    return buildExport(
      rows,
      [
        { header: 'Full name', value: (c) => c.fullName, width: 24 },
        { header: 'Email', value: (c) => c.email ?? '', width: 28 },
        { header: 'Phone', value: (c) => c.phone ?? '', width: 16 },
        { header: 'City', value: (c) => c.city },
        { header: 'Status', value: (c) => c.status },
        { header: 'Segment', value: (c) => segmentOf(c) },
        { header: 'Orders', value: (c) => c.orderCount },
        { header: 'Total spend', value: (c) => money(c.totalSpend) },
        { header: 'Last order', value: (c) => c.lastOrderAt },
        { header: 'Registered', value: (c) => c.createdAt },
      ],
      format,
      'customers',
    );
  }

  private async assertUnique(id: string, email?: string, phone?: string) {
    if (!email && !phone) return;
    const clash = await this.prisma.customer.findFirst({
      where: { id: { not: id }, OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
      select: { email: true },
    });
    if (clash) throw new ConflictException(email && clash.email === email ? 'E-mail is already registered' : 'Phone number is already registered');
  }

  // ---------------------------------------------------------------- mobile app (own profile)
  profile(customerId: string) {
    return this.prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: CUSTOMER_PUBLIC_SELECT });
  }

  async updateProfile(customerId: string, dto: UpdateProfileDto) {
    await this.assertUnique(customerId, undefined, dto.phone);
    return this.prisma.customer.update({ where: { id: customerId }, data: dto, select: CUSTOMER_PUBLIC_SELECT });
  }

  addresses(customerId: string) {
    return this.prisma.customerAddress.findMany({
      where: { customerId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
  }

  async addAddress(customerId: string, dto: AddressDto) {
    const count = await this.prisma.customerAddress.count({ where: { customerId, deletedAt: null } });
    if (count >= 20) throw new BadRequestException('You can save up to 20 addresses');
    const isDefault = dto.isDefault ?? count === 0;
    return this.prisma.$transaction(async (tx) => {
      if (isDefault) await tx.customerAddress.updateMany({ where: { customerId }, data: { isDefault: false } });
      return tx.customerAddress.create({ data: { ...dto, customerId, isDefault } });
    });
  }

  async updateAddress(customerId: string, id: string, dto: UpdateAddressDto) {
    await this.ownAddress(customerId, id);
    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.customerAddress.updateMany({ where: { customerId, id: { not: id } }, data: { isDefault: false } });
      return tx.customerAddress.update({ where: { id }, data: dto });
    });
  }

  async removeAddress(customerId: string, id: string) {
    const a = await this.ownAddress(customerId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.customerAddress.update({ where: { id }, data: { deletedAt: new Date(), isDefault: false } });
      if (a.isDefault) {
        const next = await tx.customerAddress.findFirst({ where: { customerId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
        if (next) await tx.customerAddress.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    return { id, deleted: true };
  }

  async ownAddress(customerId: string, id: string) {
    const a = await this.prisma.customerAddress.findFirst({ where: { id, customerId, deletedAt: null } });
    if (!a) throw new NotFoundException('Address not found');
    return a;
  }
}
