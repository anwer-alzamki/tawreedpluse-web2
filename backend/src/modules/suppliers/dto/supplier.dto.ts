import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { SettlementMethod } from '@prisma/client';
import { IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { IsMoney } from '../../../common/dto/money.decorator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

export class CreateSupplierDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) companyName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) contactPerson?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() @MaxLength(160) email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) taxNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateSupplierDto extends PartialType(CreateSupplierDto) {}

export class SupplierQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Only suppliers with an outstanding balance' }) @IsOptional() @ToBoolean() @IsBoolean() hasBalance?: boolean;
}

export class SupplierExportQueryDto extends SupplierQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'] }) @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx' = 'xlsx';
}

export class SupplierPaymentDto {
  @ApiProperty({ example: '1500.00' }) @IsMoney() amount: string;
  @ApiPropertyOptional({ enum: SettlementMethod }) @IsOptional() @IsEnum(SettlementMethod) method?: SettlementMethod;
  @ApiPropertyOptional({ description: 'Allocate to a purchase order of this supplier' }) @IsOptional() @IsUUID() purchaseOrderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
}
