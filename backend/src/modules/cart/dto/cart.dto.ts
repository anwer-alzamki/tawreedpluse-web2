import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class AddCartItemDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiPropertyOptional({ description: 'Required when the product has variants' }) @IsOptional() @IsUUID() variantId?: string;
  @ApiProperty({ minimum: 1, default: 1 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) quantity: number = 1;
}

export class UpdateCartItemDto {
  @ApiProperty({ minimum: 1 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) quantity: number;
}
