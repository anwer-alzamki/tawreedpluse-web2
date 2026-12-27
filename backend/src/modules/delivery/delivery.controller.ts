import { Body, Controller, Delete, Get, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { DeliveryMethod } from '@prisma/client';
import { AdminApi, ApiLang, AuditAction, AuditEntity, CustomerApi, Public, ReqLang, RequirePermissions, type Lang } from '../../common/decorators';
import { DeliveryService } from './delivery.service';
import {
  AdminPickupPointQueryDto,
  CreatePickupPointDto,
  DeliveryMethodFeeDto,
  DeliveryMethodStatusDto,
  PickupPointFeeDto,
  PickupPointStatusDto,
  PublicPickupPointQueryDto,
  UpdateDeliverySettingsDto,
  UpdatePickupPointDto,
} from './dto/delivery.dto';

@AdminApi('Delivery · Settings')
@AuditEntity('DeliverySettings')
@Controller('admin/delivery/settings')
export class AdminDeliverySettingsController {
  constructor(private readonly service: DeliveryService) {}

  @RequirePermissions('delivery:view')
  @Get()
  @ApiOperation({ summary: 'List settings and YER fees for all delivery methods' })
  list() {
    return this.service.adminListSettings();
  }

  @RequirePermissions('delivery:view')
  @Get(':method')
  @ApiOperation({ summary: 'Get settings for one delivery method' })
  get(@Param('method', new ParseEnumPipe(DeliveryMethod)) method: DeliveryMethod) {
    return this.service.adminGetSetting(method);
  }

  @RequirePermissions('delivery:update')
  @Put(':method')
  @ApiOperation({ summary: 'Update delivery method settings (fee in YER, enabled status, localized copy)' })
  update(@Param('method', new ParseEnumPipe(DeliveryMethod)) method: DeliveryMethod, @Body() dto: UpdateDeliverySettingsDto) {
    return this.service.adminUpdateSetting(method, dto);
  }

  @RequirePermissions('delivery:update')
  @AuditAction('STATUS_CHANGE')
  @Patch(':method/status')
  @ApiOperation({ summary: 'Activate or deactivate a delivery method' })
  setStatus(@Param('method', new ParseEnumPipe(DeliveryMethod)) method: DeliveryMethod, @Body() dto: DeliveryMethodStatusDto) {
    return this.service.adminSetSettingStatus(method, dto.isEnabled);
  }

  @RequirePermissions('delivery:update')
  @Patch(':method/fee')
  @ApiOperation({ summary: 'Update the YER delivery fee for a delivery method' })
  setFee(@Param('method', new ParseEnumPipe(DeliveryMethod)) method: DeliveryMethod, @Body() dto: DeliveryMethodFeeDto) {
    return this.service.adminSetSettingFee(method, dto.fee);
  }
}

@AdminApi('Delivery · Pickup Points')
@AuditEntity('PickupPoint')
@Controller('admin/delivery/pickup-points')
export class AdminPickupPointsController {
  constructor(private readonly service: DeliveryService) {}

  @RequirePermissions('delivery:view')
  @Get()
  @ApiOperation({ summary: 'List registered pickup points (supports city, area, active status and search filters)' })
  list(@Query() q: AdminPickupPointQueryDto) {
    return this.service.adminListPickupPoints(q);
  }

  @RequirePermissions('delivery:view')
  @Get(':id')
  @ApiOperation({ summary: 'Get pickup point details' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.adminGetPickupPoint(id);
  }

  @RequirePermissions('delivery:create')
  @Post()
  @ApiOperation({ summary: 'Create a pickup point' })
  create(@Body() dto: CreatePickupPointDto) {
    return this.service.adminCreatePickupPoint(dto);
  }

  @RequirePermissions('delivery:update')
  @Put(':id')
  @ApiOperation({ summary: 'Update a pickup point' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePickupPointDto) {
    return this.service.adminUpdatePickupPoint(id, dto);
  }

  @RequirePermissions('delivery:update')
  @AuditAction('STATUS_CHANGE')
  @Patch(':id/status')
  @ApiOperation({ summary: 'Activate or deactivate a pickup point' })
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PickupPointStatusDto) {
    return this.service.adminSetPickupPointStatus(id, dto.isActive);
  }

  @RequirePermissions('delivery:update')
  @Patch(':id/fee')
  @ApiOperation({ summary: 'Set or clear (null) an individual YER fee for a pickup point' })
  setFee(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PickupPointFeeDto) {
    return this.service.adminSetPickupPointFee(id, dto.fee);
  }

  @RequirePermissions('delivery:delete')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a pickup point (soft-deleted when referenced by historical orders)' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.adminDeletePickupPoint(id);
  }
}

@CustomerApi('Delivery')
@ApiLang()
@Controller('delivery')
export class DeliveryController {
  constructor(private readonly service: DeliveryService) {}

  @Public()
  @Get('methods')
  @ApiOperation({ summary: 'Retrieve enabled delivery methods and their fees in YER' })
  methods(@ReqLang() lang: Lang) {
    return this.service.listEnabledMethods(lang);
  }

  @Public()
  @Get('pickup-points')
  @ApiOperation({ summary: 'List active pickup points, optionally filtered by city and area' })
  pickupPoints(@Query() q: PublicPickupPointQueryDto, @ReqLang() lang: Lang) {
    return this.service.listPublicPickupPoints(q, lang);
  }

  @Public()
  @Get('pickup-points/:id')
  @ApiOperation({ summary: 'Retrieve details for one active pickup point' })
  pickupPoint(@Param('id', ParseUUIDPipe) id: string, @ReqLang() lang: Lang) {
    return this.service.getPublicPickupPoint(id, lang);
  }
}

