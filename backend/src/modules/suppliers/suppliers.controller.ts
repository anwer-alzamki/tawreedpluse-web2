import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AdminApi, AuditAction, AuditEntity, CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import { CreateSupplierDto, SupplierExportQueryDto, SupplierPaymentDto, SupplierQueryDto, UpdateSupplierDto } from './dto/supplier.dto';
import { SuppliersService } from './suppliers.service';

@AdminApi('Suppliers')
@AuditEntity('Supplier')
@Controller('admin/suppliers')
export class SuppliersController {
  constructor(private readonly service: SuppliersService) {}

  @RequirePermissions('suppliers:view')
  @Get()
  list(@Query() q: SupplierQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('suppliers:view')
  @Get('report')
  report(@Query() q: SupplierQueryDto) {
    return this.service.report(q);
  }

  @RequirePermissions('suppliers:export')
  @Get('export')
  export(@Query() q: SupplierExportQueryDto) {
    return this.service.export(q, q.format ?? 'xlsx');
  }

  @RequirePermissions('suppliers:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('suppliers:create')
  @Post()
  create(@Body() dto: CreateSupplierDto) {
    return this.service.create(dto);
  }

  @RequirePermissions('suppliers:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSupplierDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('suppliers:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }

  @RequirePermissions('suppliers:view', 'payments:view')
  @Get(':id/payments')
  payments(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.payments(id);
  }

  @RequirePermissions('payments:create')
  @AuditAction('SUPPLIER_PAYMENT')
  @Post(':id/payments')
  addPayment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SupplierPaymentDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.addPayment(id, dto, user.id);
  }
}
