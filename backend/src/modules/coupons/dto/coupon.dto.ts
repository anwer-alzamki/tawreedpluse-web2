import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { DiscountType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsMoney } from '../../../common/dto/money.decorator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

const upper = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));

export class CreateCouponDto {
  @ApiProperty({ example: 'SHELY20' }) @upper() @Matches(/^[A-Z0-9_-]{3,30}$/, { message: 'code: 3-30 chars A-Z, 0-9, _ or -' }) code: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) descriptionEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) descriptionAr?: string;
  @ApiProperty({ enum: DiscountType }) @IsEnum(DiscountType) discountType: DiscountType;
  @ApiProperty({ example: '20', description: 'Percent (0-100) or fixed amount' }) @IsMoney() discountValue: string;
  @ApiPropertyOptional({ default: '0' }) @IsOptional() @IsMoney() minOrderAmount?: string;
  @ApiPropertyOptional({ nullable: true, description: 'Cap for percentage coupons' }) @IsOptional() @IsMoney({ allowNull: true }) maxDiscount?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Total redemptions allowed (null = unlimited)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  usageLimit?: number | null;
  @ApiPropertyOptional({ nullable: true, default: 1, description: 'Redemptions per customer (null = unlimited)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  perCustomerLimit?: number | null;
  @ApiProperty() @IsDateString() startDate: string;
  @ApiProperty() @IsDateString() endDate: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateCouponDto extends PartialType(CreateCouponDto) {}

export class CouponQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ enum: ['active', 'scheduled', 'expired'] }) @IsOptional() @IsIn(['active', 'scheduled', 'expired']) state?: 'active' | 'scheduled' | 'expired';
}

export class PreviewCouponDto {
  @ApiProperty({ example: 'SHELY20' }) @upper() @IsString() @MaxLength(30) code: string;
  @ApiProperty({ example: '250.00', description: 'Merchandise subtotal to test against' }) @IsMoney() subtotal: string;
}

export class ValidateCouponDto {
  @ApiProperty({ example: 'SHELY20' }) @upper() @IsString() @MaxLength(30) code: string;
  @ApiPropertyOptional({ description: 'Merchandise subtotal; defaults to the current cart subtotal' }) @IsOptional() @IsMoney() subtotal?: string;
}
