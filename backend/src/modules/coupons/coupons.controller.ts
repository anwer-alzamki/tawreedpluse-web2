import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AdminApi, ApiLang, AuditEntity, CurrentUser, CustomerApi, ReqLang, RequirePermissions, SkipAudit, type Lang } from '../../common/decorators';
import { PaginationDto } from '../../common/dto/pagination.dto';
import type { CustomerPrincipal } from '../../common/types/principal';
import { D } from '../../common/utils/money';
import { CartService } from '../cart/cart.service';
import { CouponsService } from './coupons.service';
import { CouponQueryDto, CreateCouponDto, PreviewCouponDto, UpdateCouponDto, ValidateCouponDto } from './dto/coupon.dto';

@AdminApi('Coupons')
@AuditEntity('Coupon')
@Controller('admin/coupons')
export class AdminCouponsController {
  constructor(private readonly service: CouponsService) {}

  @RequirePermissions('coupons:view')
  @Get()
  list(@Query() q: CouponQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('coupons:view')
  @SkipAudit()
  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: PreviewCouponDto) {
    return this.service.preview(dto.code, dto.subtotal);
  }

  @RequirePermissions('coupons:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('coupons:view')
  @Get(':id/usages')
  usages(@Param('id', ParseUUIDPipe) id: string, @Query() q: PaginationDto) {
    return this.service.usages(id, q.page, q.limit);
  }

  @RequirePermissions('coupons:create')
  @Post()
  create(@Body() dto: CreateCouponDto) {
    return this.service.create(dto);
  }

  @RequirePermissions('coupons:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCouponDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('coupons:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

@CustomerApi('Coupons')
@ApiLang()
@Controller('coupons')
export class CouponsController {
  constructor(
    private readonly service: CouponsService,
    private readonly cart: CartService,
  ) {}

  @Post('validate')
  @HttpCode(200)
  async validate(@Body() dto: ValidateCouponDto, @CurrentUser() user: CustomerPrincipal, @ReqLang() lang: Lang) {
    const subtotal = dto.subtotal ? D(dto.subtotal) : D((await this.cart.get(user.id, lang)).summary.subtotal);
    return this.service.validateForCustomer(dto.code, user.id, subtotal, lang);
  }
}
