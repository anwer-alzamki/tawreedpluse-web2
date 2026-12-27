import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AdminApi, ApiLang, AuditEntity, CustomerApi, Public, ReqLang, RequirePermissions, type Lang } from '../../common/decorators';
import { BrandsService } from './brands.service';
import { BrandQueryDto, CreateBrandDto, UpdateBrandDto } from './dto/brand.dto';

@AdminApi('Brands')
@AuditEntity('Brand')
@Controller('admin/brands')
export class AdminBrandsController {
  constructor(private readonly service: BrandsService) {}

  @RequirePermissions('brands:view')
  @Get()
  list(@Query() q: BrandQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('brands:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('brands:create')
  @Post()
  create(@Body() dto: CreateBrandDto) {
    return this.service.create(dto);
  }

  @RequirePermissions('brands:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBrandDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('brands:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

@CustomerApi('Brands')
@ApiLang()
@Controller('brands')
export class BrandsController {
  constructor(private readonly service: BrandsService) {}

  @Public()
  @Get()
  list(@ReqLang() lang: Lang) {
    return this.service.publicList(lang);
  }

  @Public()
  @Get(':id')
  get(@Param('id') id: string, @ReqLang() lang: Lang) {
    return this.service.publicGet(id, lang);
  }
}
