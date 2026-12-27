import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SkinTone } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { AI_LIMITS, AI_PRODUCT_TYPE_FILTERS, type AiLang, type AiProductTypeFilter } from './ai-assistant.types';

const LANGS: AiLang[] = ['ar', 'en'];
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class AiChatDto {
  @ApiProperty({ example: 'I need a natural makeup look for a party', maxLength: AI_LIMITS.messageMaxChars })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(AI_LIMITS.messageMaxChars)
  message: string;

  @ApiPropertyOptional({ nullable: true, description: 'Omit or null to start a new conversation; send the returned id to continue it.' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('4')
  conversationId?: string | null;

  @ApiPropertyOptional({ enum: LANGS, description: 'App language. The reply follows the language the customer writes in; this is the fallback.' })
  @IsOptional()
  @IsIn(LANGS)
  language?: AiLang;
}

export class AiRecommendationsDto {
  @ApiProperty({ example: 'natural makeup', maxLength: AI_LIMITS.goalMaxChars })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(AI_LIMITS.goalMaxChars)
  goal: string;

  @ApiPropertyOptional({ enum: SkinTone, description: 'Only when the customer chose it; never inferred.' })
  @IsOptional()
  @IsEnum(SkinTone)
  skinTone?: SkinTone;

  @ApiPropertyOptional({
    enum: AI_PRODUCT_TYPE_FILTERS,
    isArray: true,
    example: ['FOUNDATION', 'BLUSH'],
    description: 'Product types, or the groups MAKEUP, SKINCARE and ACCESSORIES. Omit to infer from the goal.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsIn(AI_PRODUCT_TYPE_FILTERS as unknown as string[], { each: true })
  productTypes?: AiProductTypeFilter[];

  @ApiPropertyOptional({ default: false, description: 'Also consider out-of-stock products (only when the customer asked about them).' })
  @IsOptional()
  @IsBoolean()
  includeUnavailable?: boolean;

  @ApiPropertyOptional({ enum: LANGS })
  @IsOptional()
  @IsIn(LANGS)
  language?: AiLang;
}
