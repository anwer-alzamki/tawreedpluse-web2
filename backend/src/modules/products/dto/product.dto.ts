import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Currency, MediaRole, MediaType, ProductFinish, ProductStatus, ProductTexture, ProductType, VariantType, VirtualTryOnType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsMoney } from '../../../common/dto/money.decorator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{1,59}$/;

export class VariantDto {
  @ApiProperty({ example: 'SHL-GLOW-01-50ML' }) @Matches(SKU, { message: 'sku: 2-60 chars, letters/numbers/._-' }) sku: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) barcode?: string;
  @ApiProperty({ example: '50 ml' }) @IsString() @MinLength(1) @MaxLength(60) titleEn: string;
  @ApiProperty({ example: '50 مل' }) @IsString() @MinLength(1) @MaxLength(60) titleAr: string;
  @ApiProperty({ enum: VariantType }) @IsEnum(VariantType) type: VariantType;
  @ApiProperty({ example: '50ml' }) @IsString() @MinLength(1) @MaxLength(60) value: string;
  @ApiPropertyOptional({ example: '40.00', default: '0', description: "Surcharge in the product's currency (converted to YER on save)" })
  @IsOptional()
  @IsMoney()
  additionalPrice?: string;
  @ApiPropertyOptional({ description: 'Initial stock (create only; later changes go through inventory)', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  stockQuantity?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;

  // ---- Beauty Studio shade data (optional). Shade name = titleEn/titleAr; hex colour = `value` on COLOR variants.
  @ApiPropertyOptional({ example: 'R01', nullable: true, description: 'Brand shade code' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(40)
  shadeCode?: string | null;
  @ApiPropertyOptional({ enum: ProductFinish, nullable: true, description: 'Shade finish; falls back to the product finish when null' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsEnum(ProductFinish)
  finish?: ProductFinish | null;
}

export class UpdateVariantDto extends PartialType(OmitType(VariantDto, ['stockQuantity'] as const)) {}

export class CreateProductDto {
  @ApiProperty({ example: 'SHL-GLOW-01' }) @Matches(SKU, { message: 'sku: 2-60 chars, letters/numbers/._-' }) sku: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) barcode?: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) nameEn: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) nameAr: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10000) descriptionEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10000) descriptionAr?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) shortDescEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) shortDescAr?: string;
  @ApiProperty() @IsUUID() categoryId: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() subcategoryId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() brandId?: string | null;
  @ApiPropertyOptional({
    enum: Currency,
    default: 'YER',
    description: 'Currency the prices below (and variant surcharges) are entered in. SAR prices are converted to YER with the current exchange rate.',
  })
  @IsOptional()
  @IsEnum(Currency, { message: 'currency must be YER or SAR' })
  currency?: Currency;
  @ApiProperty({ example: '45.00', description: 'Unit cost, in `currency`' }) @IsMoney() purchasePrice: string;
  @ApiProperty({ example: '149.00', description: 'In `currency`' }) @IsMoney() sellingPrice: string;
  @ApiPropertyOptional({ example: '129.00', nullable: true, description: 'In `currency`' }) @IsOptional() @IsMoney({ allowNull: true }) discountPrice?: string | null;
  @ApiPropertyOptional({ description: 'Initial stock for products without variants (create only)', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  stockQuantity?: number;
  @ApiPropertyOptional({ default: 5 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) minStockAlert?: number;
  @ApiPropertyOptional({ enum: ProductStatus, default: 'DRAFT' }) @IsOptional() @IsEnum(ProductStatus) status?: ProductStatus;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isFeatured?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isBestSeller?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isNewArrival?: boolean;

  // ---- Beauty Studio metadata (all optional, nullable to clear)
  @ApiPropertyOptional({ enum: ProductType, nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsEnum(ProductType) productType?: ProductType | null;
  @ApiPropertyOptional({ enum: ProductTexture, nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsEnum(ProductTexture) texture?: ProductTexture | null;
  @ApiPropertyOptional({ enum: ProductFinish, nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsEnum(ProductFinish) finish?: ProductFinish | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) ingredientsEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) ingredientsAr?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) howToUseEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) howToUseAr?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) applicationInstructionsEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(5000) applicationInstructionsAr?: string | null;
  @ApiPropertyOptional({ default: false, description: 'Requires virtualTryOnType other than NONE' }) @IsOptional() @IsBoolean() isVirtualTryOnEnabled?: boolean;
  @ApiPropertyOptional({ enum: VirtualTryOnType, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsEnum(VirtualTryOnType)
  virtualTryOnType?: VirtualTryOnType | null;

  @ApiPropertyOptional({ type: [String], description: 'Image URLs already uploaded via /admin/uploads; first is primary' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @IsUrl({ require_tld: false }, { each: true })
  imageUrls?: string[];

  @ApiPropertyOptional({ type: [VariantDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants?: VariantDto[];
}

export class UpdateProductDto extends PartialType(OmitType(CreateProductDto, ['stockQuantity', 'variants', 'imageUrls'] as const)) {
  @ApiPropertyOptional({ description: 'Reason recorded in price history when prices change' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  priceChangeReason?: string;
}

export const ADMIN_PRODUCT_SORT = ['createdAt', 'updatedAt', 'nameEn', 'sku', 'sellingPrice', 'sellingPriceYER', 'stockQuantity', 'soldCount'] as const;

export class ProductQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional({ enum: ProductStatus }) @IsOptional() @IsEnum(ProductStatus) status?: ProductStatus;
  @ApiPropertyOptional({ enum: ['in', 'low', 'out'] }) @IsOptional() @IsIn(['in', 'low', 'out']) stock?: 'in' | 'low' | 'out';
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isFeatured?: boolean;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isBestSeller?: boolean;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isNewArrival?: boolean;
  @ApiPropertyOptional({ description: 'Minimum selling price in YER' }) @IsOptional() @IsMoney() minPrice?: string;
  @ApiPropertyOptional({ description: 'Maximum selling price in YER' }) @IsOptional() @IsMoney() maxPrice?: string;
  @ApiPropertyOptional({ enum: Currency, description: 'Only products priced in this currency' }) @IsOptional() @IsEnum(Currency) currency?: Currency;
  @ApiPropertyOptional({ description: 'Include archived products' }) @IsOptional() @ToBoolean() @IsBoolean() includeArchived?: boolean;
  @ApiPropertyOptional({ enum: ProductType }) @IsOptional() @IsEnum(ProductType) productType?: ProductType;
  @ApiPropertyOptional({ enum: VirtualTryOnType }) @IsOptional() @IsEnum(VirtualTryOnType) virtualTryOnType?: VirtualTryOnType;
}

export class ProductExportQueryDto extends ProductQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'], default: 'xlsx' }) @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx' = 'xlsx';
}

export const BULK_ACTIONS = [
  'activate',
  'draft',
  'archive',
  'delete',
  'feature',
  'unfeature',
  'bestseller',
  'unbestseller',
  'newarrival',
  'unnewarrival',
  'move',
] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

export class BulkProductDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayUnique() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids: string[];
  @ApiProperty({ enum: BULK_ACTIONS }) @IsIn(BULK_ACTIONS) action: BulkAction;
  @ApiPropertyOptional({ description: 'Target category for action=move' }) @IsOptional() @IsUUID() categoryId?: string;
}

/** Optional media fields shared by the image endpoints. Omitted = a MAIN gallery image (previous behaviour). */
export class MediaFieldsDto {
  @ApiPropertyOptional({ enum: MediaRole, default: 'MAIN', description: 'MAIN/HERO = gallery; other roles are Beauty Studio assets' })
  @IsOptional()
  @IsEnum(MediaRole)
  role?: MediaRole;
  @ApiPropertyOptional({ description: 'Variant (shade) of this product the media belongs to. Required for role VARIANT; not allowed for MAIN/HERO.' })
  @IsOptional()
  @IsUUID()
  variantId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) altText?: string;
}

/** Multipart text fields sent with POST /admin/products/:id/images (all optional). */
export class UploadMediaDto extends MediaFieldsDto {}

export class UpdateImageDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) altText?: string;
  @ApiPropertyOptional({ description: 'Only gallery roles (MAIN, HERO) can be primary' }) @IsOptional() @IsBoolean() isPrimary?: boolean;
  @ApiPropertyOptional({ enum: MediaRole }) @IsOptional() @IsEnum(MediaRole) role?: MediaRole;
  @ApiPropertyOptional({ nullable: true, description: 'Link to a variant of this product, or null to unlink' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  variantId?: string | null;
}

export class AddImageUrlsDto extends MediaFieldsDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(15) @IsUrl({ require_tld: false }, { each: true }) urls: string[];
  @ApiPropertyOptional({ enum: MediaType, default: 'IMAGE', description: 'VIDEO is allowed for APPLICATION and TRY_ON_PREVIEW' })
  @IsOptional()
  @IsEnum(MediaType)
  mediaType?: MediaType;
}

export const PUBLIC_SORTS = ['newest', 'price_asc', 'price_desc', 'best_selling', 'name'] as const;

export class PublicProductQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit: number = 20;
  @ApiPropertyOptional({ description: 'Search text (name, brand, SKU)' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ description: 'Category id (includes sub-categories)' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional({ description: 'Minimum customer price (YER)' }) @IsOptional() @IsMoney() minPrice?: string;
  @ApiPropertyOptional({ description: 'Maximum customer price (YER)' }) @IsOptional() @IsMoney() maxPrice?: string;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() inStock?: boolean;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() featured?: boolean;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() bestSeller?: boolean;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() newArrival?: boolean;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() onSale?: boolean;
  @ApiPropertyOptional({ enum: PUBLIC_SORTS, default: 'newest' }) @IsOptional() @IsIn(PUBLIC_SORTS) sort?: (typeof PUBLIC_SORTS)[number];
  @ApiPropertyOptional({ enum: ProductType, description: 'Beauty Studio product type' }) @IsOptional() @IsEnum(ProductType) productType?: ProductType;
  @ApiPropertyOptional({ enum: VirtualTryOnType, description: 'Beauty Studio try-on experience' })
  @IsOptional()
  @IsEnum(VirtualTryOnType)
  virtualTryOnType?: VirtualTryOnType;
  @ApiPropertyOptional({ description: 'Only products with virtual try-on enabled' }) @IsOptional() @ToBoolean() @IsBoolean() tryOn?: boolean;
}

export class CollectionQueryDto {
  @ApiPropertyOptional({ default: 10 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit: number = 10;
}

export class SearchQueryDto extends PublicProductQueryDto {
  @ApiProperty({ description: 'Search text' }) @IsString() @MinLength(1) @MaxLength(100) declare q: string;
}
