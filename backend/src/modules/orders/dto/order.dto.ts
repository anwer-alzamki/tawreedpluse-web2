import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryMethod, OrderStatus, PaymentMethod, PaymentStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { EXPORT_FORMATS } from '../../../common/dto/export.dto';
import { IsMoney } from '../../../common/dto/money.decorator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { DeliveryDetailsDto } from '../../delivery/dto/delivery.dto';
import { OrderLineDto } from './order-line.dto';

export { OrderLineDto };

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class OrderQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: OrderStatus }) @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
  @ApiPropertyOptional({ enum: PaymentStatus }) @IsOptional() @IsEnum(PaymentStatus) paymentStatus?: PaymentStatus;
  @ApiPropertyOptional({ enum: PaymentMethod }) @IsOptional() @IsEnum(PaymentMethod) paymentMethod?: PaymentMethod;
  @ApiPropertyOptional({ description: 'Filter by dynamic payment method ID' }) @IsOptional() @IsUUID() paymentMethodId?: string;
  @ApiPropertyOptional({ enum: DeliveryMethod }) @IsOptional() @IsEnum(DeliveryMethod) deliveryMethod?: DeliveryMethod;
  @ApiPropertyOptional() @IsOptional() @IsUUID() customerId?: string;
  @ApiPropertyOptional({ example: '2026-01-01', description: 'placedAt from (inclusive)' }) @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional({ example: '2026-01-31', description: 'placedAt to (inclusive)' }) @IsOptional() @IsString() to?: string;
}

export class OrderExportQueryDto extends OrderQueryDto {
  @ApiPropertyOptional({ enum: EXPORT_FORMATS }) @IsOptional() @IsIn(EXPORT_FORMATS) format?: 'csv' | 'xlsx';
}

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: OrderStatus }) @IsEnum(OrderStatus) status: OrderStatus;
  @ApiPropertyOptional({ description: 'Shown in the status history; required as the reason when cancelling' })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(500)
  note?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(100) trackingNumber?: string;
  @ApiPropertyOptional({ default: true, description: 'RETURNED only: put items back into stock' }) @IsOptional() @IsBoolean() restock?: boolean;
}

export class CancelOrderDto {
  @ApiProperty() @trim() @IsString() @MinLength(3) @MaxLength(500) reason: string;
}

export class RecordPaymentDto {
  @ApiProperty({ example: '149.00' }) @IsMoney() amount: string;
  @ApiPropertyOptional({ description: 'Selected dynamic payment method ID (preferred over legacy method enum)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  paymentMethodId?: string | null;
  @ApiPropertyOptional({ enum: PaymentMethod, description: 'Legacy payment method fallback when paymentMethodId is omitted' })
  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(120) transactionRef?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(500) notes?: string;
}

export class RefundOrderDto {
  @ApiProperty({ example: '50.00', description: 'Amount returned to the customer (0 allowed only with markReturned)' }) @IsMoney() amount: string;
  @ApiProperty() @trim() @IsString() @MinLength(3) @MaxLength(500) reason: string;
  @ApiPropertyOptional({ default: true, description: 'With markReturned: put items back into stock (untick for damaged goods)' })
  @IsOptional()
  @IsBoolean()
  restock?: boolean;
  @ApiPropertyOptional({ default: false, description: 'Also move the order to RETURNED (SHIPPED/DELIVERED orders only)' })
  @IsOptional()
  @IsBoolean()
  markReturned?: boolean;
}

export class OrderNotesDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) adminNotes?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(100) trackingNumber?: string;
}

// ---------------------------------------------------------------- mobile app
export class CreateOrderDto {
  @ApiPropertyOptional({ enum: DeliveryMethod, description: 'Delivery method (defaults to HOME_DELIVERY when legacy addressId is supplied)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsEnum(DeliveryMethod)
  deliveryMethod?: DeliveryMethod | null;

  @ApiPropertyOptional({ nullable: true, description: 'Saved address to ship to (HOME_DELIVERY)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  addressId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Selected active pickup point id (PICKUP_POINT)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  pickupPointId?: string | null;

  @ApiPropertyOptional({ type: DeliveryDetailsDto, nullable: true, description: 'Delivery details for HOME_DELIVERY or CUSTOM_LOCATION' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @ValidateNested()
  @Type(() => DeliveryDetailsDto)
  deliveryDetails?: DeliveryDetailsDto | null;

  @ApiPropertyOptional({ nullable: true, description: 'Selected active dynamic payment method ID (preferred)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  paymentMethodId?: string | null;

  @ApiPropertyOptional({ enum: PaymentMethod, description: 'Legacy fallback payment method when paymentMethodId is omitted' })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @MaxLength(30)
  couponCode?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ type: [OrderLineDto], description: 'Buy-now lines. When omitted, the current cart is ordered and then cleared.' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items?: OrderLineDto[];
}

export class ChangeOrderPickupPointDto {
  @ApiProperty({ description: 'New active pickup point id' })
  @IsUUID()
  pickupPointId: string;
}

export class CustomerCancelOrderDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(500) reason?: string;
}
