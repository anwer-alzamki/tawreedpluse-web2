import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

export class CreateCategoryDto {
  @ApiProperty({ example: 'Skincare' }) @IsString() @MinLength(2) @MaxLength(80) nameEn: string;
  @ApiProperty({ example: 'العناية بالبشرة' }) @IsString() @MinLength(2) @MaxLength(80) nameAr: string;
  @ApiPropertyOptional({ example: 'skincare' })
  @IsOptional()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'slug must be lowercase letters, numbers and dashes' })
  @MaxLength(90)
  slug?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) descriptionEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) descriptionAr?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) image?: string;
  @ApiPropertyOptional({ example: 'Sparkles', description: 'Lucide icon name or icon URL' }) @IsOptional() @IsString() @MaxLength(200) icon?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() parentId?: string | null;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {}

export class CategoryQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Return a nested tree instead of a flat page' }) @IsOptional() @ToBoolean() @IsBoolean() tree?: boolean;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Filter by parent; "root" for top-level' }) @IsOptional() @IsString() parentId?: string;
}
