import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WhatsAppConversationStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

export class WhatsAppConversationQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: WhatsAppConversationStatus })
  @IsOptional()
  @IsEnum(WhatsAppConversationStatus)
  status?: WhatsAppConversationStatus;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'lastMessageAt from (inclusive ISO or YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'lastMessageAt to (inclusive ISO or YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  to?: string;

  @ApiPropertyOptional({ description: 'Only return conversations with unread inbound messages' })
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  unreadOnly?: boolean;
}

export class WhatsAppMessageQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc', description: 'Chronological order (asc = oldest first, desc = newest first)' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  override sortOrder: 'asc' | 'desc' = 'asc';
}

export class WhatsAppAiDraftDto {
  @ApiPropertyOptional({ enum: ['ar', 'en'], description: 'Optional preferred language override for the generated draft' })
  @IsOptional()
  @IsIn(['ar', 'en'])
  language?: 'ar' | 'en';
}

export class WhatsAppTestSendDto {
  @ApiProperty({ example: '+967771918046' })
  @IsString()
  @MinLength(8)
  @MaxLength(32)
  recipient!: string;
}

