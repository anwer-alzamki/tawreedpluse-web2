import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryMethod, PaymentFeeType, PaymentMethodType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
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
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { PAYMENT_PHONE_MESSAGE, PAYMENT_PHONE_RULE } from '../payment-methods.constants';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const trimOrNull = () =>
  Transform(({ value }) => {
    if (value === null || value === undefined) return value;
    if (typeof value !== 'string') return value;
    const t = value.trim();
    return t.length ? t : null;
  });
const toBool = () =>
  Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value));

const normalizeCities = () =>
  Transform(({ value }) => {
    if (value === undefined || value === null) return value;
    const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const cleaned = item.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  });

const SAFE_LOGO_URL_RULE = /^(\/(?!\/)|https?:\/\/)/i;

export const ADMIN_PAYMENT_METHOD_STATUS_FILTERS = ['ALL', 'ACTIVE', 'DISABLED', 'ARCHIVED'] as const;
export type AdminPaymentMethodStatusFilter = (typeof ADMIN_PAYMENT_METHOD_STATUS_FILTERS)[number];

export class CreatePaymentMethodDto {
  @ApiPropertyOptional({ example: 'kuraimi-bank', description: 'Unique code/slug (auto-generated from nameEn if omitted)' })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, { message: 'code must use letters, numbers, and hyphens only' })
  code?: string | null;

  @ApiProperty({ enum: PaymentMethodType, example: PaymentMethodType.BANK_TRANSFER })
  @IsEnum(PaymentMethodType)
  type: PaymentMethodType;

  @ApiProperty({ example: 'Kuraimi Bank Transfer' })
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nameEn: string;

  @ApiProperty({ example: 'التحويل عبر بنك الكريمي' })
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nameAr: string;

  @ApiPropertyOptional({ example: 'Al-Kuraimi Islamic Bank', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(140)
  providerNameEn?: string | null;

  @ApiPropertyOptional({ example: 'بنك الكريمي الإسلامي', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(140)
  providerNameAr?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(400)
  descriptionEn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(400)
  descriptionAr?: string | null;

  @ApiPropertyOptional({ description: 'Method-specific customer payment instructions (English)', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  instructionsEn?: string | null;

  @ApiPropertyOptional({ description: 'Method-specific customer payment instructions (Arabic)', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  instructionsAr?: string | null;

  @ApiPropertyOptional({ description: 'Uploaded logo URL from POST /admin/uploads?folder=payment-methods', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  @Matches(SAFE_LOGO_URL_RULE, { message: 'logoUrl must be a valid relative path or http(s) URL' })
  logoUrl?: string | null;

  @ApiPropertyOptional({ example: 'SHELY Beauty Trading', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(140)
  beneficiaryName?: string | null;

  @ApiPropertyOptional({ example: '3012456789', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(80)
  accountNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(64)
  iban?: string | null;

  @ApiPropertyOptional({ example: '777123456', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(80)
  walletNumber?: string | null;

  @ApiPropertyOptional({ example: '+967770001111', nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(PAYMENT_PHONE_RULE, { message: PAYMENT_PHONE_MESSAGE })
  phoneNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  transferDetailsEn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  transferDetailsAr?: string | null;

  @ApiPropertyOptional({ enum: PaymentFeeType, default: PaymentFeeType.NONE })
  @IsOptional()
  @IsEnum(PaymentFeeType)
  feeType?: PaymentFeeType;

  @ApiPropertyOptional({ example: '0.00', description: 'YER amount when FIXED, or percentage 0-100 when PERCENTAGE' })
  @IsOptional()
  @IsMoney()
  feeValue?: string;

  @ApiPropertyOptional({ type: [String], description: 'Restricted cities (empty = available in all cities)' })
  @IsOptional()
  @normalizeCities()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  availableCities?: string[];

  @ApiPropertyOptional({ enum: DeliveryMethod, isArray: true, description: 'Restricted delivery methods (empty = all delivery methods)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsEnum(DeliveryMethod, { each: true })
  allowedDeliveryMethods?: DeliveryMethod[];

  @ApiPropertyOptional({ example: '1000.00', nullable: true, description: 'Optional minimum order amount in YER' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsMoney()
  minOrderAmount?: string | null;

  @ApiPropertyOptional({ example: '500000.00', nullable: true, description: 'Optional maximum order amount in YER' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsMoney()
  maxOrderAmount?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requiresTransferProof?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Automatically record full balance paid when order transitions to DELIVERED' })
  @IsOptional()
  @IsBoolean()
  autoMarkPaidOnDelivery?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  sortOrder?: number;
}

export class UpdatePaymentMethodDto {
  @ApiPropertyOptional({ example: 'kuraimi-bank' })
  @IsOptional()
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, { message: 'code must use letters, numbers, and hyphens only' })
  code?: string;

  @ApiPropertyOptional({ enum: PaymentMethodType })
  @IsOptional()
  @IsEnum(PaymentMethodType)
  type?: PaymentMethodType;

  @ApiPropertyOptional()
  @IsOptional()
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nameEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nameAr?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(140)
  providerNameEn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(140)
  providerNameAr?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(400)
  descriptionEn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(400)
  descriptionAr?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  instructionsEn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  instructionsAr?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  @Matches(SAFE_LOGO_URL_RULE, { message: 'logoUrl must be a valid relative path or http(s) URL' })
  logoUrl?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(140)
  beneficiaryName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(80)
  accountNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(64)
  iban?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(80)
  walletNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(PAYMENT_PHONE_RULE, { message: PAYMENT_PHONE_MESSAGE })
  phoneNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  transferDetailsEn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimOrNull()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  transferDetailsAr?: string | null;

  @ApiPropertyOptional({ enum: PaymentFeeType })
  @IsOptional()
  @IsEnum(PaymentFeeType)
  feeType?: PaymentFeeType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMoney()
  feeValue?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @normalizeCities()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  availableCities?: string[];

  @ApiPropertyOptional({ enum: DeliveryMethod, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsEnum(DeliveryMethod, { each: true })
  allowedDeliveryMethods?: DeliveryMethod[];

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsMoney()
  minOrderAmount?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsMoney()
  maxOrderAmount?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresTransferProof?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoMarkPaidOnDelivery?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  sortOrder?: number;
}

export class PaymentMethodStatusDto {
  @ApiProperty()
  @IsBoolean()
  isActive: boolean;
}

export class RestorePaymentMethodDto {
  @ApiPropertyOptional({ default: true, description: 'Whether to immediately re-enable the restored payment method' })
  @IsOptional()
  @IsBoolean()
  activate?: boolean;
}

export class ReorderItemDto {
  @ApiProperty()
  @IsUUID()
  id: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  sortOrder: number;
}

export class ReorderPaymentMethodsDto {
  @ApiPropertyOptional({ type: [String], description: 'Ordered array of payment method IDs (sortOrder assigned sequentially)' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  ids?: string[];

  @ApiPropertyOptional({ type: [ReorderItemDto], description: 'Explicit list of { id, sortOrder } pairs' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReorderItemDto)
  items?: ReorderItemDto[];
}

export class AdminPaymentMethodQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: PaymentMethodType })
  @IsOptional()
  @IsEnum(PaymentMethodType)
  type?: PaymentMethodType;

  @ApiPropertyOptional({ enum: ADMIN_PAYMENT_METHOD_STATUS_FILTERS })
  @IsOptional()
  @IsIn(ADMIN_PAYMENT_METHOD_STATUS_FILTERS)
  status?: AdminPaymentMethodStatusFilter;

  @ApiPropertyOptional()
  @IsOptional()
  @toBool()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Include soft-deleted / archived payment methods' })
  @IsOptional()
  @toBool()
  @IsBoolean()
  includeArchived?: boolean;

  @ApiPropertyOptional({ description: 'Filter by city availability' })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(80)
  city?: string;
}

export class PublicPaymentMethodQueryDto {
  @ApiPropertyOptional({ description: 'Filter to methods available in this city' })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional({ enum: DeliveryMethod, description: 'Filter to methods compatible with this delivery method' })
  @IsOptional()
  @IsEnum(DeliveryMethod)
  deliveryMethod?: DeliveryMethod;

  @ApiPropertyOptional({ example: '15000.00', description: 'Order subtotal in YER to check min/max bounds and compute estimatedFee' })
  @IsOptional()
  @IsMoney()
  orderAmount?: string;
}

export class ValidatePaymentMethodDto {
  @ApiProperty({ description: 'Selected dynamic payment method ID' })
  @IsUUID()
  paymentMethodId: string;

  @ApiPropertyOptional({ description: 'Delivery city to verify city availability' })
  @IsOptional()
  @trim()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional({ enum: DeliveryMethod, description: 'Delivery method to verify compatibility' })
  @IsOptional()
  @IsEnum(DeliveryMethod)
  deliveryMethod?: DeliveryMethod;

  @ApiPropertyOptional({ example: '15000.00', description: 'Order subtotal in YER to verify bounds and compute fee' })
  @IsOptional()
  @IsMoney()
  orderAmount?: string;
}
