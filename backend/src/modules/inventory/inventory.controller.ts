import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AdminApi, AuditAction, AuditEntity, CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import { MovementQueryDto, StockAdjustmentDto, StockExportQueryDto, StockQueryDto } from './dto/inventory.dto';
import { InventoryAdminService } from './inventory-admin.service';

@AdminApi('Inventory')
@AuditEntity('Inventory')
@Controller('admin/inventory')
export class InventoryController {
  constructor(private readonly service: InventoryAdminService) {}

  @RequirePermissions('inventory:view')
  @Get('stock')
  stock(@Query() q: StockQueryDto) {
    return this.service.stock(q);
  }

  @RequirePermissions('inventory:view')
  @Get('movements')
  movements(@Query() q: MovementQueryDto) {
    return this.service.movements(q);
  }

  @RequirePermissions('inventory:update')
  @AuditAction('STOCK_ADJUSTMENT')
  @Post('adjustments')
  @ApiOperation({ summary: 'Manual stock operation (addition, deduction, count adjustment, damaged, expired)' })
  adjust(@Body() dto: StockAdjustmentDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.adjust(dto, user.id);
  }

  @RequirePermissions('inventory:view')
  @Get('alerts')
  alerts() {
    return this.service.alerts();
  }

  @RequirePermissions('inventory:view')
  @Get('summary')
  summary() {
    return this.service.summary();
  }

  @RequirePermissions('inventory:export')
  @Get('export')
  export(@Query() q: StockExportQueryDto) {
    return this.service.export(q, q.format ?? 'xlsx');
  }
}
