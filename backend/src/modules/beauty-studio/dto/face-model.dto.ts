import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { SkinTone } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, IsUrl, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const URL_OPTS = { require_tld: false, protocols: ['http', 'https'], require_protocol: true };

/** Optional mask URL: a URL from POST /admin/uploads, or null to clear it. */
const MaskUrl = (description: string) =>
  applyDecorators(ApiPropertyOptional({ nullable: true, description }), IsOptional(), ValidateIf((_, v) => v !== null), IsUrl(URL_OPTS), MaxLength(500));

export class CreateFaceModelDto {
  @ApiProperty({ example: 'Model 1' }) @trim() @IsString() @MinLength(1) @MaxLength(80) nameEn: string;
  @ApiProperty({ example: 'العارضة 1' }) @trim() @IsString() @MinLength(1) @MaxLength(80) nameAr: string;
  @ApiProperty({ enum: SkinTone }) @IsEnum(SkinTone) skinTone: SkinTone;
  @ApiProperty({ description: 'Frontal face photo: URL from POST /admin/uploads?folder=beauty-studio' })
  @IsUrl(URL_OPTS)
  @MaxLength(500)
  baseImageUrl: string;
  @MaskUrl('Full-face skin mask (foundation / powder)') faceMaskUrl?: string | null;
  @MaskUrl('Cheek mask (blush)') cheekMaskUrl?: string | null;
  @MaskUrl('Highlight mask (highlighter)') highlightMaskUrl?: string | null;
  @MaskUrl('Contour mask (bronzer / contour)') contourMaskUrl?: string | null;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class UpdateFaceModelDto extends PartialType(CreateFaceModelDto) {}

export class FaceModelStatusDto {
  @ApiProperty() @IsBoolean() isActive: boolean;
}

export class AdminFaceModelQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: SkinTone }) @IsOptional() @IsEnum(SkinTone) skinTone?: SkinTone;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
}

export class PublicFaceModelQueryDto {
  @ApiPropertyOptional({ enum: SkinTone }) @IsOptional() @IsEnum(SkinTone) skinTone?: SkinTone;
}
