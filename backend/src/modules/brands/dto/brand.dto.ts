import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUrl, Matches, MaxLength, MinLength } from 'class-validator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

export class CreateBrandDto {
  @ApiProperty({ example: 'Velvet Rose' }) @IsString() @MinLength(2) @MaxLength(80) name: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(90) slug?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) logo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) descriptionEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) descriptionAr?: string;
  @ApiPropertyOptional({ example: 'France' }) @IsOptional() @IsString() @MaxLength(80) countryOfOrigin?: string;
  @ApiPropertyOptional() @IsOptional() @IsUrl() @MaxLength(300) website?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateBrandDto extends PartialType(CreateBrandDto) {}

export class BrandQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
}
