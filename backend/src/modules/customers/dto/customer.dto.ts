import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { CustomerStatus, WholesaleQualificationStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, IsUrl, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { EXPORT_FORMATS } from '../../../common/dto/export.dto';
import { PaginationDto } from '../../../common/dto/pagination.dto';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const lower = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));
const PHONE = /^\+?[0-9]{8,15}$/;

export class CustomerQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: CustomerStatus }) @IsOptional() @IsEnum(CustomerStatus) status?: CustomerStatus;
  @ApiPropertyOptional({ enum: WholesaleQualificationStatus })
  @IsOptional()
  @IsEnum(WholesaleQualificationStatus)
  qualificationStatus?: WholesaleQualificationStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
}

export class CustomerExportQueryDto extends CustomerQueryDto {
  @ApiPropertyOptional({ enum: EXPORT_FORMATS }) @IsOptional() @IsIn(EXPORT_FORMATS) format?: 'csv' | 'xlsx';
}

export class UpdateCustomerDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) fullName?: string;
  @ApiPropertyOptional() @IsOptional() @lower() @IsEmail() @MaxLength(160) email?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @Matches(PHONE, { message: 'phone must be 8-15 digits, optionally starting with +' }) phone?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(80) city?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUrl({ require_tld: false, require_protocol: false })
  @MaxLength(500)
  avatar?: string | null;
}

export class CustomerStatusDto {
  @ApiProperty({ enum: CustomerStatus }) @IsEnum(CustomerStatus) status: CustomerStatus;
}

export class UpdateCustomerQualificationDto {
  @ApiProperty({ enum: WholesaleQualificationStatus })
  @IsEnum(WholesaleQualificationStatus)
  status: WholesaleQualificationStatus;

  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(160) businessName?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(300) businessAddress?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(500) notes?: string;
}

export class CustomerNoteDto {
  @ApiProperty() @trim() @IsString() @MinLength(1) @MaxLength(2000) body: string;
}

// ---------------------------------------------------------------- mobile app
export class UpdateProfileDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) fullName?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @Matches(PHONE, { message: 'phone must be 8-15 digits, optionally starting with +' }) phone?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @trim() @IsString() @MaxLength(80) city?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUrl({ require_tld: false, require_protocol: false })
  @MaxLength(500)
  avatar?: string | null;
}

export class ChangeCustomerPasswordDto {
  @ApiProperty() @IsString() @MaxLength(72) currentPassword: string;
  @ApiProperty({ description: '8-72 chars, at least one letter and one number' })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, { message: 'newPassword must contain at least one letter and one number' })
  newPassword: string;
}

export class AddressDto {
  @ApiPropertyOptional({ default: 'Home' }) @IsOptional() @trim() @IsString() @MaxLength(40) title?: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(120) recipientName: string;
  @ApiProperty() @trim() @Matches(PHONE, { message: 'phone must be 8-15 digits, optionally starting with +' }) phone: string;
  @ApiPropertyOptional({ default: 'SA' }) @IsOptional() @trim() @IsString() @MaxLength(2) country?: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(80) city: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(80) district?: string;
  @ApiProperty() @trim() @IsString() @MinLength(2) @MaxLength(200) street: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(20) buildingNo?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(20) postalCode?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(300) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class UpdateAddressDto extends PartialType(AddressDto) {}
