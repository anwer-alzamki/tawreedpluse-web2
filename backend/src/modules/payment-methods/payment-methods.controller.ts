import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import {
  AdminApi,
  ApiLang,
  AuditAction,
  AuditEntity,
  CustomerApi,
  Public,
  ReqLang,
  RequirePermissions,
  type Lang,
} from '../../common/decorators';
import {
  AdminPaymentMethodQueryDto,
  CreatePaymentMethodDto,
  PaymentMethodStatusDto,
  PublicPaymentMethodQueryDto,
  ReorderPaymentMethodsDto,
  RestorePaymentMethodDto,
  UpdatePaymentMethodDto,
  ValidatePaymentMethodDto,
} from './dto/payment-method.dto';
import { PaymentMethodsService } from './payment-methods.service';

@AdminApi('Payment Methods')
@AuditEntity('PaymentMethod')
@Controller('admin/payment-methods')
export class AdminPaymentMethodsController {
  constructor(private readonly service: PaymentMethodsService) {}

  @RequirePermissions('payment_methods:view')
  @Get()
  @ApiOperation({ summary: 'List dynamic payment methods (supports search, type, status, archived, city filters)' })
  list(@Query() q: AdminPaymentMethodQueryDto) {
    return this.service.adminList(q);
  }

  @RequirePermissions('payment_methods:update')
  @AuditAction('REORDER')
  @Patch('reorder')
  @ApiOperation({ summary: 'Reorder payment methods by ID list or explicit sortOrder pairs' })
  reorder(@Body() dto: ReorderPaymentMethodsDto) {
    return this.service.adminReorder(dto);
  }

  @RequirePermissions('payment_methods:view')
  @Get(':id')
  @ApiOperation({ summary: 'Get payment method details (including archived methods)' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.adminGet(id);
  }

  @RequirePermissions('payment_methods:create')
  @Post()
  @ApiOperation({ summary: 'Create a dynamic payment method' })
  create(@Body() dto: CreatePaymentMethodDto) {
    return this.service.adminCreate(dto);
  }

  @RequirePermissions('payment_methods:update')
  @Put(':id')
  @ApiOperation({ summary: 'Update a dynamic payment method (does not alter historical order/payment snapshots)' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePaymentMethodDto) {
    return this.service.adminUpdate(id, dto);
  }

  @RequirePermissions('payment_methods:update')
  @AuditAction('STATUS_CHANGE')
  @Patch(':id/status')
  @ApiOperation({ summary: 'Enable or disable a payment method for customer checkout' })
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PaymentMethodStatusDto) {
    return this.service.adminSetStatus(id, dto.isActive);
  }

  @RequirePermissions('payment_methods:update')
  @AuditAction('RESTORE')
  @Patch(':id/restore')
  @ApiOperation({ summary: 'Restore an archived or disabled payment method without modifying historical records' })
  restore(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RestorePaymentMethodDto) {
    return this.service.adminRestore(id, dto?.activate ?? true);
  }

  @RequirePermissions('payment_methods:delete')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete an unreferenced payment method, or archive & disable if referenced by historical orders/payments' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.adminDelete(id);
  }
}

@CustomerApi('Payment Methods')
@ApiLang()
@Controller('payment-methods')
export class CustomerPaymentMethodsController {
  constructor(private readonly service: PaymentMethodsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List active, customer-available payment methods (optionally filtered by city, deliveryMethod, orderAmount)' })
  list(@Query() q: PublicPaymentMethodQueryDto, @ReqLang() lang: Lang) {
    return this.service.listCustomerMethods(q, lang);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Retrieve one active, customer-available payment method' })
  get(@Param('id', ParseUUIDPipe) id: string, @ReqLang() lang: Lang) {
    return this.service.getCustomerMethod(id, lang);
  }

  @Post('validate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Validate selected payment method eligibility and compute authoritative YER payment fee' })
  validate(@Body() dto: ValidatePaymentMethodDto, @ReqLang() lang: Lang) {
    return this.service.validateForCustomer(dto, lang);
  }
}
