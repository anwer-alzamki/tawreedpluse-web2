import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryMethod } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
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
import { OrderLineDto } from '../../orders/dto/order-line.dto';
import { DELIVERY_PHONE_MESSAGE, DELIVERY_PHONE_RULE } from '../delivery.constants';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

const toOptionalNumber = () =>
  Transform(({ value }) => {
    if (value === undefined || value === null) return value;
    if (typeof value === 'string') {
      const s = value.trim();
      return s === '' ? undefined : Number(s);
    }
    return value;
  });

export class DeliveryDetailsDto {
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(120) recipientName?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(80) city?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(100) area?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(200) street?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(200) buildingDetails?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(20) contactPhone?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) instructions?: string | null;
  @ApiPropertyOptional({ description: 'Alias for instructions' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim()
  @IsString()
  @MaxLength(500)
  additionalInstructions?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(120) locationName?: string | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) addressDescription?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @toOptionalNumber()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @toOptionalNumber()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim()
  @IsString()
  @MaxLength(200)
  landmark?: string | null;
}

export class ValidateDeliveryDto {
  @ApiPropertyOptional({ enum: DeliveryMethod })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsEnum(DeliveryMethod)
  deliveryMethod?: DeliveryMethod | null;

  @ApiPropertyOptional({ nullable: true, description: 'Saved address id (HOME_DELIVERY)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  addressId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Selected pickup point id (PICKUP_POINT)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  pickupPointId?: string | null;

  @ApiPropertyOptional({ type: DeliveryDetailsDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @ValidateNested()
  @Type(() => DeliveryDetailsDto)
  deliveryDetails?: DeliveryDetailsDto | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @MaxLength(30)
  couponCode?: string | null;

  @ApiPropertyOptional({ type: [OrderLineDto], description: 'Optional buy-now lines; defaults to current cart items' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items?: OrderLineDto[];
}

export class PublicPickupPointQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(100) area?: string;
}

export class AdminPickupPointQueryDto extends PublicPickupPointQueryDto {
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
}

export class CreatePickupPointDto {
  @ApiPropertyOptional({ description: 'English name (required unless `name` is provided)' })
  @ValidateIf((o: CreatePickupPointDto) => !o.name)
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nameEn?: string;

  @ApiPropertyOptional({ description: 'Arabic name (required unless `name` is provided)' })
  @ValidateIf((o: CreatePickupPointDto) => !o.name)
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nameAr?: string;

  @ApiPropertyOptional({ description: 'Convenience fallback when nameEn/nameAr are omitted' })
  @IsOptional()
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim()
  @IsString()
  @MaxLength(500)
  descriptionEn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim()
  @IsString()
  @MaxLength(500)
  descriptionAr?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(80) city: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(100) area: string;
  @ApiProperty() @trim() @IsString() @MinLength(3) @MaxLength(300) fullAddress: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @toOptionalNumber()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @toOptionalNumber()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @ApiProperty({ example: '+967771234567' })
  @trim()
  @Matches(DELIVERY_PHONE_RULE, { message: DELIVERY_PHONE_MESSAGE })
  contactPhone: string;

  @ApiPropertyOptional({ nullable: true, description: 'Optional individual fee override in YER; null uses PICKUP_POINT method fee' })
  @IsOptional()
  @IsMoney({ allowNull: true })
  fee?: string | null;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class UpdatePickupPointDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) nameEn?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) nameAr?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) descriptionEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) descriptionAr?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(100) area?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(3) @MaxLength(300) fullAddress?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @toOptionalNumber()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @toOptionalNumber()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @ApiPropertyOptional() @IsOptional() @trim() @Matches(DELIVERY_PHONE_RULE, { message: DELIVERY_PHONE_MESSAGE }) contactPhone?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsMoney({ allowNull: true }) fee?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class PickupPointStatusDto {
  @ApiProperty() @IsBoolean() isActive: boolean;
}

export class PickupPointFeeDto {
  @ApiPropertyOptional({ nullable: true, example: '500.00', description: 'Individual pickup point fee in YER (null clears override)' })
  @ValidateIf((_, v) => v !== null)
  @IsMoney({ allowNull: true })
  fee: string | null;
}

export class UpdateDeliverySettingsDto {
  @ApiPropertyOptional({ example: '1500.00', description: 'Delivery fee in YER' })
  @IsOptional()
  @IsMoney()
  fee?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) nameEn?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) nameAr?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) descriptionEn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(500) descriptionAr?: string | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class DeliveryMethodStatusDto {
  @ApiProperty() @IsBoolean() isEnabled: boolean;
}

export class DeliveryMethodFeeDto {
  @ApiProperty({ example: '1500.00', description: 'Delivery fee in YER' })
  @IsMoney()
  fee: string;
}
