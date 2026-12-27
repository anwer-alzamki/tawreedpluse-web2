import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { BannerActionType, BannerPlacement, HomeSectionType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

// ---------------------------------------------------------------- banners
export class BannerQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: BannerPlacement }) @IsOptional() @IsEnum(BannerPlacement) placement?: BannerPlacement;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
}

export class CreateBannerDto {
  @ApiProperty() @trim() @IsString() @MinLength(1) @MaxLength(120) titleEn: string;
  @ApiProperty() @trim() @IsString() @MinLength(1) @MaxLength(120) titleAr: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(200) subtitleEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(200) subtitleAr?: string | null;
  @ApiProperty({ description: 'URL from POST /admin/uploads' }) @IsString() @MinLength(1) @MaxLength(500) imageUrl: string;
  @ApiPropertyOptional({ nullable: true, description: 'Optional RTL artwork' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) imageUrlAr?: string | null;
  @ApiPropertyOptional({ enum: BannerPlacement, default: BannerPlacement.HOME_HERO }) @IsOptional() @IsEnum(BannerPlacement) placement?: BannerPlacement;
  @ApiPropertyOptional({ enum: BannerActionType, default: BannerActionType.NONE }) @IsOptional() @IsEnum(BannerActionType) actionType?: BannerActionType;
  @ApiPropertyOptional({ nullable: true, description: 'Category/product/brand id or URL' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim()
  @IsString()
  @MaxLength(500)
  actionValue?: string | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() startsAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() endsAt?: string | null;
}

export class UpdateBannerDto extends PartialType(CreateBannerDto) {}

// ---------------------------------------------------------------- home sections
export class CreateHomeSectionDto {
  @ApiProperty({ enum: HomeSectionType }) @IsEnum(HomeSectionType) type: HomeSectionType;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(120) titleEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(120) titleAr?: string | null;
  @ApiPropertyOptional({ description: '{ limit, productIds[], categoryId, bannerPlacement }' }) @IsOptional() @IsObject() config?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateHomeSectionDto extends PartialType(CreateHomeSectionDto) {}

// ---------------------------------------------------------------- faqs
export class CreateFaqDto {
  @ApiProperty() @trim() @IsString() @MinLength(3) @MaxLength(300) questionEn: string;
  @ApiProperty() @trim() @IsString() @MinLength(3) @MaxLength(300) questionAr: string;
  @ApiProperty() @trim() @IsString() @MinLength(1) @MaxLength(5000) answerEn: string;
  @ApiProperty() @trim() @IsString() @MinLength(1) @MaxLength(5000) answerAr: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateFaqDto extends PartialType(CreateFaqDto) {}

// ---------------------------------------------------------------- campaigns
export class CreateCampaignDto {
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(120) nameEn: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(120) nameAr: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(2000) descriptionEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(2000) descriptionAr?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) imageUrl?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() couponId?: string | null;
  @ApiProperty() @IsDateString() startsAt: string;
  @ApiProperty() @IsDateString() endsAt: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(120) pushTitleEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(120) pushTitleAr?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) pushBodyEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) pushBodyAr?: string | null;
}

export class UpdateCampaignDto extends PartialType(CreateCampaignDto) {}

// ---------------------------------------------------------------- settings
export class UpdateSettingDto {
  @ApiProperty({ description: 'Setting value (object)' }) @IsObject() value: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPublic?: boolean;
}

export class PublicBannerQueryDto {
  @ApiPropertyOptional({ enum: BannerPlacement }) @IsOptional() @IsEnum(BannerPlacement) placement?: BannerPlacement;
}
