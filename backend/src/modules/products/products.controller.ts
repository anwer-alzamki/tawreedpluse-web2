import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation } from '@nestjs/swagger';
import { MediaRole, WholesaleQualificationStatus } from '@prisma/client';
import { AdminApi, ApiLang, AuditAction, AuditEntity, CurrentUser, CustomerApi, Public, ReqLang, RequirePermissions, type Lang } from '../../common/decorators';
import { ExportFormatDto } from '../../common/dto/export.dto';
import { ReorderDto } from '../../common/dto/pagination.dto';
import type { AdminPrincipal, Principal } from '../../common/types/principal';
import { MovementQueryDto } from '../inventory/dto/inventory.dto';
import { InventoryAdminService } from '../inventory/inventory-admin.service';
import {
  AddImageUrlsDto,
  BulkProductDto,
  CollectionQueryDto,
  CreateProductDto,
  ProductExportQueryDto,
  ProductQueryDto,
  PublicProductQueryDto,
  SearchQueryDto,
  UpdateImageDto,
  UpdateProductDto,
  UpdateVariantDto,
  UploadMediaDto,
  VariantDto,
} from './dto/product.dto';
import { ProductImagesService } from './product-images.service';
import { ProductsPublicService } from './products-public.service';
import { ProductsTransferService } from './products-transfer.service';
import { ProductsService } from './products.service';

const IMPORT_LIMIT = { limits: { fileSize: 10 * 1024 * 1024, files: 1 } };
const IMAGE_LIMIT = { limits: { fileSize: 10 * 1024 * 1024, files: 10 } };

@AdminApi('Products')
@AuditEntity('Product')
@Controller('admin/products')
export class AdminProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly images: ProductImagesService,
    private readonly transfer: ProductsTransferService,
    private readonly inventory: InventoryAdminService,
  ) {}

  @RequirePermissions('products:view')
  @Get()
  list(@Query() q: ProductQueryDto) {
    return this.products.list(q);
  }

  @RequirePermissions('products:export')
  @AuditAction('EXPORT')
  @Get('export')
  export(@Query() q: ProductExportQueryDto) {
    return this.transfer.export(q, q.format ?? 'xlsx');
  }

  @RequirePermissions('products:create')
  @Get('import/template')
  template(@Query() q: ExportFormatDto) {
    return this.transfer.template(q.format ?? 'xlsx');
  }

  @RequirePermissions('products:create', 'products:update')
  @AuditAction('IMPORT')
  @Post('import')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiOperation({ summary: 'Import/upsert products by SKU from CSV or XLSX (see import/template)' })
  @UseInterceptors(FileInterceptor('file', IMPORT_LIMIT))
  import(@UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: AdminPrincipal) {
    if (!file) throw new BadRequestException('Attach a CSV or XLSX file in field "file"');
    return this.transfer.import(file, user.id);
  }

  @RequirePermissions('products:update')
  @AuditAction('BULK_UPDATE')
  @Post('bulk')
  @HttpCode(200)
  bulk(@Body() dto: BulkProductDto) {
    return this.products.bulk(dto);
  }

  @RequirePermissions('products:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.get(id);
  }

  @RequirePermissions('products:create')
  @Post()
  create(@Body() dto: CreateProductDto, @CurrentUser() user: AdminPrincipal) {
    return this.products.create(dto, user.id);
  }

  @RequirePermissions('products:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProductDto, @CurrentUser() user: AdminPrincipal) {
    return this.products.update(id, dto, user.id);
  }

  @RequirePermissions('products:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.remove(id);
  }

  // ---- images & Beauty Studio media (role defaults to MAIN = gallery image, the previous behaviour)
  @RequirePermissions('products:update')
  @Post(':id/images')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload product media',
    description:
      'Without `role` the files become gallery images (MAIN). Set `role` (and `variantId` for shade media) to upload Beauty Studio assets. ' +
      'MP4/MOV/WebM videos are accepted for roles APPLICATION and TRY_ON_PREVIEW.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
        role: { type: 'string', enum: Object.values(MediaRole), default: 'MAIN' },
        variantId: { type: 'string', format: 'uuid' },
        altText: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FilesInterceptor('files', 10, IMAGE_LIMIT))
  upload(@Param('id', ParseUUIDPipe) id: string, @UploadedFiles() files: Express.Multer.File[], @Body() dto: UploadMediaDto) {
    return this.images.upload(id, files, dto);
  }

  @RequirePermissions('products:update')
  @Post(':id/images/urls')
  addUrls(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddImageUrlsDto) {
    const { urls, ...fields } = dto;
    return this.images.addUrls(id, urls, fields);
  }

  @RequirePermissions('products:update')
  @Put(':id/images/reorder')
  reorderImages(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReorderDto) {
    return this.images.reorder(id, dto.ids);
  }

  @RequirePermissions('products:update')
  @Patch(':id/images/:imageId')
  updateImage(@Param('id', ParseUUIDPipe) id: string, @Param('imageId', ParseUUIDPipe) imageId: string, @Body() dto: UpdateImageDto) {
    return this.images.update(id, imageId, dto);
  }

  @RequirePermissions('products:update')
  @Delete(':id/images/:imageId')
  removeImage(@Param('id', ParseUUIDPipe) id: string, @Param('imageId', ParseUUIDPipe) imageId: string) {
    return this.images.remove(id, imageId);
  }

  // ---- variants
  @RequirePermissions('products:update')
  @Post(':id/variants')
  addVariant(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VariantDto, @CurrentUser() user: AdminPrincipal) {
    return this.products.addVariant(id, dto, user.id);
  }

  @RequirePermissions('products:update')
  @Put(':id/variants/:variantId')
  updateVariant(@Param('id', ParseUUIDPipe) id: string, @Param('variantId', ParseUUIDPipe) variantId: string, @Body() dto: UpdateVariantDto) {
    return this.products.updateVariant(id, variantId, dto);
  }

  @RequirePermissions('products:update')
  @Delete(':id/variants/:variantId')
  removeVariant(@Param('id', ParseUUIDPipe) id: string, @Param('variantId', ParseUUIDPipe) variantId: string) {
    return this.products.removeVariant(id, variantId);
  }

  // ---- history
  @RequirePermissions('products:view')
  @Get(':id/price-history')
  priceHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.priceHistory(id);
  }

  @RequirePermissions('products:view', 'inventory:view')
  @Get(':id/stock-movements')
  movements(@Param('id', ParseUUIDPipe) id: string, @Query() q: MovementQueryDto) {
    return this.inventory.movements({ ...q, productId: id });
  }
}

@CustomerApi('Products')
@ApiLang()
@Controller('products')
export class ProductsController {
  constructor(
    private readonly service: ProductsPublicService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private canViewPrices(user?: Principal): boolean {
    if (user?.type === 'admin') return true;
    if (user?.type === 'customer') return user.qualificationStatus === WholesaleQualificationStatus.ELIGIBLE;
    const hidePublic = this.config?.get<boolean>('wholesale.hidePublicPrices') ?? true;
    return !hidePublic;
  }

  @Public()
  @Get()
  list(@Query() q: PublicProductQueryDto, @ReqLang() lang: Lang, @CurrentUser() user?: Principal) {
    return this.service.list(q, lang, this.canViewPrices(user));
  }

  @Public()
  @Get('featured')
  featured(@Query() q: CollectionQueryDto, @ReqLang() lang: Lang, @CurrentUser() user?: Principal) {
    return this.service.collection('featured', q.limit, lang, this.canViewPrices(user));
  }

  @Public()
  @Get('best-sellers')
  bestSellers(@Query() q: CollectionQueryDto, @ReqLang() lang: Lang, @CurrentUser() user?: Principal) {
    return this.service.collection('best-sellers', q.limit, lang, this.canViewPrices(user));
  }

  @Public()
  @Get('new-arrivals')
  newArrivals(@Query() q: CollectionQueryDto, @ReqLang() lang: Lang, @CurrentUser() user?: Principal) {
    return this.service.collection('new-arrivals', q.limit, lang, this.canViewPrices(user));
  }

  @Public()
  @Get('search')
  search(@Query() q: SearchQueryDto, @ReqLang() lang: Lang, @CurrentUser() user?: Principal) {
    return this.service.list(q, lang, this.canViewPrices(user));
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Product detail by id or slug (includes related products)' })
  get(@Param('id') id: string, @ReqLang() lang: Lang, @CurrentUser() user?: Principal) {
    return this.service.get(id, lang, this.canViewPrices(user));
  }
}
