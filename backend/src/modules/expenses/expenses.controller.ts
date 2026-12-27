import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AdminApi, AuditAction, AuditEntity, CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import {
  CreateExpenseCategoryDto,
  CreateExpenseDto,
  ExpenseCategoryQueryDto,
  ExpenseExportQueryDto,
  ExpenseQueryDto,
  UpdateExpenseCategoryDto,
  UpdateExpenseDto,
} from './dto/expense.dto';
import { ExpensesService } from './expenses.service';

@AdminApi('Expenses')
@AuditEntity('Expense')
@Controller('admin/expenses')
export class ExpensesController {
  constructor(private readonly service: ExpensesService) {}

  @RequirePermissions('expenses:view')
  @Get()
  list(@Query() q: ExpenseQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('expenses:export')
  @AuditAction('EXPORT')
  @Get('export')
  export(@Query() q: ExpenseExportQueryDto) {
    return this.service.export(q, q.format ?? 'xlsx');
  }

  @RequirePermissions('expenses:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('expenses:create')
  @Post()
  create(@Body() dto: CreateExpenseDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.create(dto, user.id);
  }

  @RequirePermissions('expenses:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExpenseDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('expenses:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

@AdminApi('Expenses')
@AuditEntity('ExpenseCategory')
@Controller('admin/expense-categories')
export class ExpenseCategoriesController {
  constructor(private readonly service: ExpensesService) {}

  @RequirePermissions('expenses:view')
  @Get()
  list(@Query() q: ExpenseCategoryQueryDto) {
    return this.service.categories(q);
  }

  @RequirePermissions('expenses:create')
  @Post()
  create(@Body() dto: CreateExpenseCategoryDto) {
    return this.service.createCategory(dto);
  }

  @RequirePermissions('expenses:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExpenseCategoryDto) {
    return this.service.updateCategory(id, dto);
  }

  @RequirePermissions('expenses:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeCategory(id);
  }
}
