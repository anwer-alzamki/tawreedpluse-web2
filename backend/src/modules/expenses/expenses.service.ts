import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { D, money } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated, ApiResult } from '../../common/utils/pagination';
import { buildExport, type ExportFormat } from '../../common/utils/tabular';
import { PrismaService } from '../../database/prisma.service';
import type {
  CreateExpenseCategoryDto,
  CreateExpenseDto,
  ExpenseCategoryQueryDto,
  ExpenseQueryDto,
  UpdateExpenseCategoryDto,
  UpdateExpenseDto,
} from './dto/expense.dto';

const EXPENSE_INCLUDE = {
  category: { select: { id: true, code: true, nameEn: true, nameAr: true, excludeFromPnl: true } },
  recordedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.ExpenseInclude;


export function dateFilter(from?: string, to?: string): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;
  const f: Prisma.DateTimeFilter = {};
  if (from) {
    const d = new Date(from);
    if (Number.isNaN(d.getTime())) throw new BadRequestException('Invalid "from" date');
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) d.setUTCHours(0, 0, 0, 0);
    f.gte = d;
  }
  if (to) {
    const d = new Date(to);
    if (Number.isNaN(d.getTime())) throw new BadRequestException('Invalid "to" date');
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) d.setUTCHours(23, 59, 59, 999);
    f.lte = d;
  }
  return f;
}

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  private where(q: ExpenseQueryDto): Prisma.ExpenseWhereInput {
    const expenseDate = dateFilter(q.from, q.to);
    return {
      deletedAt: null,
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.paymentMethod ? { paymentMethod: q.paymentMethod } : {}),
      ...(expenseDate ? { expenseDate } : {}),
      ...(q.search
        ? {
            OR: [
              { title: { contains: q.search, mode: 'insensitive' } },
              { vendor: { contains: q.search, mode: 'insensitive' } },
              { reference: { contains: q.search, mode: 'insensitive' } },
              { description: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  async list(q: ExpenseQueryDto) {
    const where = this.where(q);
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.expense.findMany({
        where,
        include: EXPENSE_INCLUDE,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['expenseDate', 'amount', 'createdAt', 'title'], { expenseDate: 'desc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({ where, _sum: { amount: true } }),
    ]);
    const page = paginated(rows, total, q.page, q.limit);
    return new ApiResult(page.data, { ...page.meta, totalAmount: money(sum._sum.amount) });
  }

  async get(id: string) {
    const e = await this.prisma.expense.findFirst({ where: { id, deletedAt: null }, include: EXPENSE_INCLUDE });
    if (!e) throw new NotFoundException('Expense not found');
    return e;
  }

  async create(dto: CreateExpenseDto, userId: string) {
    await this.assertCategory(dto.categoryId);
    if (D(dto.amount).lessThanOrEqualTo(0)) throw new BadRequestException('amount must be greater than 0');
    return this.prisma.expense.create({
      data: { ...dto, expenseDate: new Date(dto.expenseDate), recordedById: userId },
      include: EXPENSE_INCLUDE,
    });
  }

  async update(id: string, dto: UpdateExpenseDto) {
    await this.get(id);
    if (dto.categoryId) await this.assertCategory(dto.categoryId);
    if (dto.amount !== undefined && D(dto.amount).lessThanOrEqualTo(0)) throw new BadRequestException('amount must be greater than 0');
    return this.prisma.expense.update({
      where: { id },
      data: { ...dto, expenseDate: dto.expenseDate ? new Date(dto.expenseDate) : undefined },
      include: EXPENSE_INCLUDE,
    });
  }

  async remove(id: string) {
    await this.get(id);
    await this.prisma.expense.update({ where: { id }, data: { deletedAt: new Date() } });
    return { id, deleted: true };
  }

  async export(q: ExpenseQueryDto, format: ExportFormat) {
    const rows = await this.prisma.expense.findMany({ where: this.where(q), include: EXPENSE_INCLUDE, orderBy: { expenseDate: 'desc' }, take: 50_000 });
    return buildExport(
      rows,
      [
        { header: 'Date', value: (e) => e.expenseDate.toISOString().slice(0, 10) },
        { header: 'Title', value: (e) => e.title, width: 30 },
        { header: 'Category', value: (e) => e.category.nameEn, width: 20 },
        { header: 'Excluded from P&L', value: (e) => e.category.excludeFromPnl },
        { header: 'Amount', value: (e) => money(e.amount) },
        { header: 'Payment method', value: (e) => e.paymentMethod },
        { header: 'Vendor', value: (e) => e.vendor, width: 20 },
        { header: 'Reference', value: (e) => e.reference },
        { header: 'Description', value: (e) => e.description, width: 40 },
        { header: 'Receipt', value: (e) => e.receiptUrl, width: 40 },
        { header: 'Recorded by', value: (e) => e.recordedBy?.fullName },
      ],
      format,
      'expenses',
    );
  }

  private async assertCategory(id: string) {
    const c = await this.prisma.expenseCategory.findUnique({ where: { id } });
    if (!c) throw new BadRequestException('Expense category not found');
    if (!c.isActive) throw new BadRequestException('Expense category is inactive');
  }

  // ---------------------------------------------------------------- categories
  categories(q: ExpenseCategoryQueryDto) {
    return this.prisma.expenseCategory.findMany({
      where: q.isActive !== undefined ? { isActive: q.isActive } : {},
      orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
      include: { _count: { select: { expenses: { where: { deletedAt: null } } } } },
    });
  }

  async createCategory(dto: CreateExpenseCategoryDto) {
    if (await this.prisma.expenseCategory.findUnique({ where: { code: dto.code } })) throw new ConflictException('Category code already exists');
    return this.prisma.expenseCategory.create({ data: dto });
  }

  async updateCategory(id: string, dto: UpdateExpenseCategoryDto) {
    const c = await this.prisma.expenseCategory.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Expense category not found');
    if (dto.code && dto.code !== c.code && (await this.prisma.expenseCategory.findUnique({ where: { code: dto.code } }))) {
      throw new ConflictException('Category code already exists');
    }
    return this.prisma.expenseCategory.update({ where: { id }, data: dto });
  }

  async removeCategory(id: string) {
    const c = await this.prisma.expenseCategory.findUnique({ where: { id }, include: { _count: { select: { expenses: true } } } });
    if (!c) throw new NotFoundException('Expense category not found');
    if (c._count.expenses > 0) {
      throw new BadRequestException('This category has expenses. Deactivate it instead of deleting it.');
    }
    await this.prisma.expenseCategory.delete({ where: { id } });
    return { id, deleted: true };
  }
}
