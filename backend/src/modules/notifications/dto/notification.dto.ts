import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationType } from '@prisma/client';
import { IsEnum, IsIn, IsObject, IsOptional, IsString, IsUrl, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';

export class NotificationQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'true = unread only, false = read only' })
  @IsOptional()
  @ToBoolean()
  unread?: boolean;

  @ApiPropertyOptional({ enum: NotificationType })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;
}

export class BroadcastPushDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) titleEn: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) titleAr: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(500) bodyEn: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(500) bodyAr: string;

  @ApiPropertyOptional({ description: 'Image shown in the push (https URL)' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  imageUrl?: string;

  @ApiPropertyOptional({ type: [String], description: 'Limit to these customers; omit for all active customers' })
  @IsOptional()
  @IsUUID('all', { each: true })
  customerIds?: string[];

  @ApiPropertyOptional({ description: 'Deep-link data for the Flutter app, e.g. { "productId": "…" }' })
  @IsOptional()
  @IsObject()
  data?: Record<string, string>;
}

export class DeviceTokenDto {
  @ApiProperty() @IsString() @MinLength(20) @MaxLength(4096) token: string;

  @ApiProperty({ enum: ['ANDROID', 'IOS', 'WEB'] })
  @IsIn(['ANDROID', 'IOS', 'WEB'])
  platform: 'ANDROID' | 'IOS' | 'WEB';

  @ApiPropertyOptional({ enum: ['ar', 'en'] })
  @IsOptional()
  @IsIn(['ar', 'en'])
  locale?: 'ar' | 'en';
}

export class RemoveDeviceTokenDto {
  @ApiProperty() @IsString() @MaxLength(4096) token: string;
}
