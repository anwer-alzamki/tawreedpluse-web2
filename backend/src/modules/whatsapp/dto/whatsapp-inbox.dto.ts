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

  @ApiPropertyOptional({ description: 'Only conversations with unread inbound messages' })
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  unreadOnly?: boolean;
}

export class WhatsAppMessageQueryDto extends PaginationDto {}

export class WhatsAppAiDraftDto {
  @ApiPropertyOptional({ enum: ['ar', 'en'] })
  @IsOptional()
  @IsIn(['ar', 'en'])
  language?: 'ar' | 'en';
}

export class WhatsAppManualSendDto {
  @ApiPropertyOptional({ description: 'Plain-text message body (required inside 24h window when templateName is omitted)' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(3900)
  text?: string;

  @ApiPropertyOptional({ description: 'Approved Meta template name (required outside 24h messaging window)' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  templateName?: string;

  @ApiPropertyOptional({ example: 'ar' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  templateLanguage?: string;

  @ApiProperty({ description: 'Client-generated idempotency key to prevent duplicate outbound sends' })
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  clientMessageId!: string;

  @ApiProperty({ description: 'Explicit administrator confirmation before sending' })
  @IsBoolean()
  confirmed!: boolean;
}

export class WhatsAppControlsUpdateDto {
  @ApiPropertyOptional({ description: 'Enable or disable manual WhatsApp Inbox sending' })
  @IsOptional()
  @IsBoolean()
  manualSendEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Enable or disable Gemini automatic replies' })
  @IsOptional()
  @IsBoolean()
  autoReplyEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Explicit confirmation required when enabling Gemini automatic replies' })
  @IsOptional()
  @IsBoolean()
  confirmAutoReply?: boolean;
}
