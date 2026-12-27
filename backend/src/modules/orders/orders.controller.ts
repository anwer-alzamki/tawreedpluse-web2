import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';
import { AdminApi, ApiLang, AuditAction, AuditEntity, CurrentUser, CustomerApi, ReqLang, RequirePermissions, type Lang } from '../../common/decorators';
import { PaginationDto } from '../../common/dto/pagination.dto';
import type { AdminPrincipal, CustomerPrincipal } from '../../common/types/principal';
import { ValidateDeliveryDto } from '../delivery/dto/delivery.dto';
import {
  CancelOrderDto,
  ChangeOrderPickupPointDto,
  CreateOrderDto,
  CustomerCancelOrderDto,
  OrderExportQueryDto,
  OrderNotesDto,
  OrderQueryDto,
  RecordPaymentDto,
  RefundOrderDto,
  UpdateOrderStatusDto,
} from './dto/order.dto';
import { OrdersService } from './orders.service';

class CustomerOrderQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: OrderStatus }) @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
}

@AdminApi('Orders')
@AuditEntity('Order')
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly service: OrdersService) {}

  @RequirePermissions('orders:view')
  @Get()
  list(@Query() q: OrderQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('orders:export')
  @AuditAction('EXPORT')
  @Get('export')
  export(@Query() q: OrderExportQueryDto) {
    return this.service.export(q, q.format ?? 'xlsx');
  }

  @RequirePermissions('orders:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('orders:view')
  @Get(':id/invoice')
  invoice(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.invoice(id);
  }

  @RequirePermissions('orders:update')
  @AuditAction('STATUS_CHANGE')
  @Patch(':id/status')
  status(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOrderStatusDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.changeStatus(id, dto.status, { type: 'ADMIN', userId: user.id }, { note: dto.note, trackingNumber: dto.trackingNumber, restock: dto.restock });
  }

  @RequirePermissions('orders:update')
  @AuditAction('CANCEL')
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelOrderDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.cancel(id, dto.reason, { type: 'ADMIN', userId: user.id });
  }

  @RequirePermissions('payments:create')
  @AuditAction('PAYMENT')
  @Post(':id/payments')
  payment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RecordPaymentDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.recordPayment(id, dto, user.id);
  }

  @RequirePermissions('orders:approve')
  @AuditAction('REFUND')
  @Post(':id/refunds')
  @HttpCode(200)
  refund(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RefundOrderDto, @CurrentUser() user: AdminPrincipal) {
    return this.service.refund(id, dto, user.id);
  }

  @RequirePermissions('orders:update')
  @Put(':id/notes')
  notes(@Param('id', ParseUUIDPipe) id: string, @Body() dto: OrderNotesDto) {
    return this.service.updateNotes(id, dto);
  }
}

@CustomerApi('Orders')
@ApiLang()
@Controller('orders')
export class CustomerOrdersController {
  constructor(private readonly service: OrdersService) {}

  @Post()
  create(@CurrentUser() user: CustomerPrincipal, @Body() dto: CreateOrderDto, @ReqLang() lang: Lang) {
    return this.service.create(user.id, dto, lang);
  }

  @Get()
  list(@CurrentUser() user: CustomerPrincipal, @Query() q: CustomerOrderQueryDto) {
    return this.service.customerOrders(user.id, q.page, q.limit, q.status);
  }

  @Get(':id')
  get(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.customerOrder(user.id, id);
  }

  @Patch(':id/pickup-point')
  @ApiOperation({ summary: 'Change the selected pickup point on a PENDING PICKUP_POINT order before confirmation' })
  changePickupPoint(
    @CurrentUser() user: CustomerPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeOrderPickupPointDto,
    @ReqLang() lang: Lang,
  ) {
    return this.service.changePickupPoint(user.id, id, dto, lang);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomerCancelOrderDto) {
    return this.service.customerCancel(user.id, id, dto.reason);
  }
}

@CustomerApi('Delivery')
@ApiLang()
@Controller('delivery')
export class DeliveryCheckoutController {
  constructor(private readonly service: OrdersService) {}

  @Post('validate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Validate delivery method & details and calculate authoritative YER delivery fee and totals' })
  validate(@CurrentUser() user: CustomerPrincipal, @Body() dto: ValidateDeliveryDto, @ReqLang() lang: Lang) {
    return this.service.validateDelivery(user.id, dto, lang);
  }
}
