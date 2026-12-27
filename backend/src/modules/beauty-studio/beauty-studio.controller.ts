import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AdminApi, ApiLang, AuditEntity, CustomerApi, Public, ReqLang, RequirePermissions, type Lang } from '../../common/decorators';
import { ReorderDto } from '../../common/dto/pagination.dto';
import { AdminFaceModelQueryDto, CreateFaceModelDto, FaceModelStatusDto, PublicFaceModelQueryDto, UpdateFaceModelDto } from './dto/face-model.dto';
import { FaceModelsService } from './face-models.service';

/**
 * Face models are catalogue data used by product try-on, so they are guarded by the
 * existing `products:*` permissions (PRODUCT_MANAGER / ADMIN already hold them).
 */
@AdminApi('Beauty Studio · Face models')
@AuditEntity('FaceModel')
@Controller('admin/beauty-studio/models')
export class AdminFaceModelsController {
  constructor(private readonly service: FaceModelsService) {}

  @RequirePermissions('products:view')
  @Get()
  list(@Query() q: AdminFaceModelQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('products:create')
  @Post()
  @ApiOperation({ summary: 'Create a face model. Upload images first with POST /admin/uploads?folder=beauty-studio.' })
  create(@Body() dto: CreateFaceModelDto) {
    return this.service.create(dto);
  }

  @RequirePermissions('products:update')
  @Put('reorder')
  reorder(@Body() dto: ReorderDto) {
    return this.service.reorder(dto.ids);
  }

  @RequirePermissions('products:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('products:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFaceModelDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('products:update')
  @Patch(':id/status')
  @ApiOperation({ summary: 'Activate or deactivate a face model' })
  status(@Param('id', ParseUUIDPipe) id: string, @Body() dto: FaceModelStatusDto) {
    return this.service.setActive(id, dto.isActive);
  }

  @RequirePermissions('products:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

@CustomerApi('Beauty Studio')
@ApiLang()
@Controller('beauty-studio')
export class BeautyStudioController {
  constructor(private readonly service: FaceModelsService) {}

  @Public()
  @Get('models')
  @ApiOperation({ summary: 'Active face models (base image and masks) for powder / foundation try-on' })
  models(@Query() q: PublicFaceModelQueryDto, @ReqLang() lang: Lang) {
    return this.service.listPublic(lang, q.skinTone);
  }
}
