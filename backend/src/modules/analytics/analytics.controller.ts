import { Controller, Get, Param, ParseEnumPipe, Query } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AdminApi, AuditAction, AuditEntity, RequirePermissions } from '../../common/decorators';
import { EXPORT_FORMATS } from '../../common/dto/export.dto';
import { money } from '../../common/utils/money';
import { buildExport } from '../../common/utils/tabular';
import { AnalyticsService, type Granularity } from './analytics.service';
import { BASE_CURRENCY } from '../currency/currency';

class RangeQueryDto {
  @ApiPropertyOptional({ example: '2026-01-01' }) @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional({ example: '2026-01-31' }) @IsOptional() @IsString() to?: string;
}

class RevenueQueryDto extends RangeQueryDto {
  @ApiPropertyOptional({ enum: ['day', 'week', 'month', 'year'], default: 'day' })
  @IsOptional()
  @IsIn(['day', 'week', 'month', 'year'])
  granularity?: Granularity;
}

class TopQueryDto extends RangeQueryDto {
  @ApiPropertyOptional({ default: 5 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

class ReportExportQueryDto extends RangeQueryDto {
  @ApiPropertyOptional({ enum: EXPORT_FORMATS, default: 'xlsx' }) @IsOptional() @IsIn(EXPORT_FORMATS) format?: 'csv' | 'xlsx';
}

enum ReportKind {
  PROFIT_LOSS = 'profit-loss',
  EXPENSES = 'expenses',
  SALES = 'sales',
}

@AdminApi('Analytics')
@Controller('admin/analytics')
export class AnalyticsController {
  constructor(private readonly service: AnalyticsService) {}

  @RequirePermissions('dashboard:view')
  @Get('overview')
  overview(@Query() q: RangeQueryDto) {
    return this.service.overview(this.service.range(q.from, q.to));
  }

  @RequirePermissions('dashboard:view')
  @Get('revenue')
  revenue(@Query() q: RevenueQueryDto) {
    return this.service.revenue(q.granularity ?? 'day', q.from, q.to);
  }

  @RequirePermissions('dashboard:view')
  @Get('top-products')
  topProducts(@Query() q: TopQueryDto) {
    return this.service.topProducts(this.service.range(q.from, q.to), q.limit ?? 5);
  }

  @RequirePermissions('dashboard:view')
  @Get('top-categories')
  topCategories(@Query() q: TopQueryDto) {
    return this.service.topCategories(this.service.range(q.from, q.to), q.limit ?? 6);
  }

  @RequirePermissions('dashboard:view')
  @Get('orders')
  orders(@Query() q: RangeQueryDto) {
    return this.service.orders(this.service.range(q.from, q.to));
  }

  @RequirePermissions('dashboard:view')
  @Get('customers')
  customers(@Query() q: RangeQueryDto) {
    return this.service.customers(this.service.range(q.from, q.to));
  }

  @RequirePermissions('dashboard:view', 'inventory:view')
  @Get('inventory')
  inventory() {
    return this.service.inventorySnapshot();
  }

  @RequirePermissions('dashboard:view')
  @Get('recent')
  recent() {
    return this.service.recent();
  }
}

@AdminApi('Reports')
@AuditEntity('Report')
@Controller('admin/reports')
export class ReportsController {
  constructor(private readonly service: AnalyticsService) {}

  @RequirePermissions('reports:view')
  @Get('profit-loss')
  profitLoss(@Query() q: RangeQueryDto) {
    return this.service.profitLoss(this.service.range(q.from, q.to));
  }

  @RequirePermissions('reports:view')
  @Get('expenses')
  expenses(@Query() q: RangeQueryDto) {
    return this.service.expensesReport(this.service.range(q.from, q.to));
  }

  @RequirePermissions('reports:view')
  @Get('sales')
  sales(@Query() q: RangeQueryDto) {
    return this.service.salesReport(this.service.range(q.from, q.to));
  }

  @RequirePermissions('reports:export')
  @AuditAction('EXPORT')
  @Get(':report/export')
  async export(@Param('report', new ParseEnumPipe(ReportKind)) report: ReportKind, @Query() q: ReportExportQueryDto) {
    const r = this.service.range(q.from, q.to);
    const format = q.format ?? 'xlsx';
    const period = `${r.from.toISOString().slice(0, 10)}_${r.to.toISOString().slice(0, 10)}`;
    if (report === ReportKind.PROFIT_LOSS) {
      const p = await this.service.profitLoss(r);
      const lines: { line: string; amount: string }[] = [
        { line: 'Gross sales', amount: p.grossSales },
        { line: 'Discounts', amount: `-${p.discounts}` },
        { line: 'Net sales', amount: p.netSales },
        { line: 'Shipping income', amount: p.shippingIncome },
        { line: 'Revenue', amount: p.revenue },
        { line: 'Cost of goods sold', amount: `-${p.cogs}` },
        { line: 'Gross profit', amount: p.grossProfit },
        { line: 'Gross margin %', amount: p.grossMargin },
        ...p.expensesByCategory.map((c) => ({ line: `Expense: ${c.nameEn}${c.excludeFromPnl ? ' (excluded)' : ''}`, amount: c.amount })),
        { line: 'Operating expenses', amount: `-${p.operatingExpenses}` },
        { line: 'Net profit', amount: p.netProfit },
        { line: 'Net margin %', amount: p.netMargin },
        { line: 'VAT collected (liability)', amount: p.vatCollected },
        { line: 'Refunds issued', amount: p.refunds },
        { line: 'Recognised orders', amount: String(p.orderCount) },
      ];
      return buildExport(lines, [{ header: 'Line', value: (l) => l.line, width: 40 }, { header: `Amount (${BASE_CURRENCY})`, value: (l) => l.amount, width: 18 }], format, `profit-loss_${period}`);
    }
    if (report === ReportKind.EXPENSES) {
      const e = await this.service.expensesReport(r);
      return buildExport(
        e.byCategory,
        [
          { header: 'Code', value: (c) => c.code },
          { header: 'Category (EN)', value: (c) => c.nameEn, width: 24 },
          { header: 'Category (AR)', value: (c) => c.nameAr, width: 24 },
          { header: 'Excluded from P&L', value: (c) => c.excludeFromPnl },
          { header: 'Entries', value: (c) => c.count },
          { header: `Amount (${BASE_CURRENCY})`, value: (c) => c.amount },
        ],
        format,
        `expenses-report_${period}`,
      );
    }
    const s = await this.service.salesReport(r);
    return buildExport(
      s.byMonth,
      [
        { header: 'Month', value: (m) => m.period },
        { header: 'Orders', value: (m) => m.orders },
        { header: `Revenue (${BASE_CURRENCY})`, value: (m) => money(m.revenue) },
      ],
      format,
      `sales-report_${period}`,
    );
  }
}
