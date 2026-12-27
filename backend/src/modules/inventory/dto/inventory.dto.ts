import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StockOperationType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export const MANUAL_OPERATIONS = ['ADDITION', 'DEDUCTION', 'ADJUSTMENT', 'DAMAGED', 'EXPIRED'] as const;
export type ManualOperation = (typeof MANUAL_OPERATIONS)[number];

export class StockAdjustmentDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;

  @ApiProperty({ enum: MANUAL_OPERATIONS, description: 'ADJUSTMENT sets the counted quantity; others add/remove `quantity`' })
  @IsIn(MANUAL_OPERATIONS)
  type: ManualOperation;

  @ApiProperty({ minimum: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  quantity: number;

  @ApiProperty({ example: 'Monthly stock count' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason: string;
}

export class StockQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() brandId?: string;
  @ApiPropertyOptional({ enum: ['in', 'low', 'out'] }) @IsOptional() @IsIn(['in', 'low', 'out']) stock?: 'in' | 'low' | 'out';
}

export class MovementQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiPropertyOptional({ enum: StockOperationType }) @IsOptional() @IsIn(Object.values(StockOperationType)) type?: StockOperationType;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
}

export class StockExportQueryDto extends StockQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'], default: 'xlsx' })
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx' = 'xlsx';
}
