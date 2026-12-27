import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { SettlementMethod } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { EXPORT_FORMATS } from '../../../common/dto/export.dto';
import { IsMoney } from '../../../common/dto/money.decorator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class ExpenseQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: SettlementMethod }) @IsOptional() @IsEnum(SettlementMethod) paymentMethod?: SettlementMethod;
  @ApiPropertyOptional({ example: '2026-01-01' }) @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional({ example: '2026-01-31' }) @IsOptional() @IsString() to?: string;
}

export class ExpenseExportQueryDto extends ExpenseQueryDto {
  @ApiPropertyOptional({ enum: EXPORT_FORMATS }) @IsOptional() @IsIn(EXPORT_FORMATS) format?: 'csv' | 'xlsx';
}

export class CreateExpenseDto {
  @ApiProperty() @IsUUID() categoryId: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(160) title: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(160) vendor?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(120) reference?: string;
  @ApiProperty({ example: '1500.00' }) @IsMoney() amount: string;
  @ApiPropertyOptional({ nullable: true, description: 'URL returned by POST /admin/uploads' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  receiptUrl?: string | null;
  @ApiPropertyOptional({ enum: SettlementMethod, default: SettlementMethod.BANK_TRANSFER }) @IsOptional() @IsEnum(SettlementMethod) paymentMethod?: SettlementMethod;
  @ApiProperty({ example: '2026-11-05' }) @IsDateString() expenseDate: string;
}

export class UpdateExpenseDto extends PartialType(CreateExpenseDto) {}

export class ExpenseCategoryQueryDto {
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
}

export class CreateExpenseCategoryDto {
  @ApiProperty({ example: 'MARKETING' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z][A-Z0-9_]{1,39}$/, { message: 'code must be UPPER_SNAKE_CASE (2-40 chars)' })
  code: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(80) nameEn: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(80) nameAr: string;
  @ApiPropertyOptional({ description: 'Exclude from P&L operating expenses (resale stock purchases)' }) @IsOptional() @IsBoolean() excludeFromPnl?: boolean;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}

export class UpdateExpenseCategoryDto extends PartialType(CreateExpenseCategoryDto) {}
