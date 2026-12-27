import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AdminApi, ApiLang, AuditEntity, CustomerApi, Public, ReqLang, RequirePermissions, type Lang } from '../../common/decorators';
import { ReorderDto } from '../../common/dto/pagination.dto';
import { CategoriesService } from './categories.service';
import { CategoryQueryDto, CreateCategoryDto, UpdateCategoryDto } from './dto/category.dto';

@AdminApi('Categories')
@AuditEntity('Category')
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(private readonly service: CategoriesService) {}

  @RequirePermissions('categories:view')
  @Get()
  list(@Query() q: CategoryQueryDto) {
    return this.service.list(q);
  }

  @RequirePermissions('categories:update')
  @Put('reorder')
  reorder(@Body() dto: ReorderDto) {
    return this.service.reorder(dto.ids);
  }

  @RequirePermissions('categories:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @RequirePermissions('categories:create')
  @Post()
  create(@Body() dto: CreateCategoryDto) {
    return this.service.create(dto);
  }

  @RequirePermissions('categories:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) {
    return this.service.update(id, dto);
  }

  @RequirePermissions('categories:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

@CustomerApi('Categories')
@ApiLang()
@Controller('categories')
export class CategoriesController {
  constructor(private readonly service: CategoriesService) {}

  @Public()
  @Get()
  list(@ReqLang() lang: Lang) {
    return this.service.publicTree(lang);
  }

  @Public()
  @Get(':id')
  get(@Param('id') id: string, @ReqLang() lang: Lang) {
    return this.service.publicGet(id, lang);
  }
}
