import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AdminApi, AuditAction, AuditEntity, CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import { CancelPurchaseDto, CreatePurchaseOrderDto, PurchaseQueryDto, ReceivePurchaseOrderDto, UpdatePurchaseOrderDto } from './dto/purchase.dto';
import { PurchasesService } from './purchases.service';

@AdminApi('Purchase Orders')
@AuditEntity('PurchaseOrder')
@Controller('admin/purchase-orders')
export class PurchasesController {
  constructor(private readonly service: PurchasesService) {}

  @RequirePermissions('purchases:view')
  @Get()
  list(@Query() q: PurchaseQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('purchases:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('purchases:create')
  @Post()
  create(@Body() dto: CreatePurchaseOrderDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.create(dto, user.id);
  }

  @RequirePermissions('purchases:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePurchaseOrderDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('purchases:approve')
  @AuditAction('APPROVE')
  @Post(':id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.approve(id);
  }

  @RequirePermissions('purchases:update', 'inventory:update')
  @AuditAction('RECEIVE')
  @Post(':id/receive')
  @HttpCode(200)
  @ApiOperation({ summary: 'Receive (part of) the goods; adds stock and updates weighted-average cost' })
  receive(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReceivePurchaseOrderDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.receive(id, dto, user.id);
  }

  @RequirePermissions('purchases:update')
  @AuditAction('CANCEL')
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a draft/ordered PO, or close a partially received PO short' })
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelPurchaseDto) {
    return this.service.cancel(id, dto.reason);
  }
}
