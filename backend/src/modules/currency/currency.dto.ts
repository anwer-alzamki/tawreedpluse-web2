import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Currency } from '@prisma/client';
import { FOREIGN_CURRENCIES, RATE_PATTERN } from './currency';

export class SetExchangeRateDto {
  @ApiProperty({ enum: FOREIGN_CURRENCIES, default: 'SAR', description: 'Foreign currency (base currency YER is fixed)' })
  @IsOptional()
  @IsIn(FOREIGN_CURRENCIES)
  currency?: Currency;

  @ApiProperty({ example: '140', description: 'How many YER equal 1 unit of the currency (> 0, at most 4 decimals)' })
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(RATE_PATTERN, { message: 'rate must be a positive number with at most 4 decimals' })
  rate: string;

  @ApiPropertyOptional({ description: 'Why the rate changed (kept in the history)' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class ExchangeRateHistoryQueryDto {
  @ApiPropertyOptional({ enum: FOREIGN_CURRENCIES, default: 'SAR' }) @IsOptional() @IsIn(FOREIGN_CURRENCIES) currency?: Currency;
  @ApiPropertyOptional({ default: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}
