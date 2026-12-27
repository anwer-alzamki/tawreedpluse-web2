import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

const lower = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));
/** Trims + lower-cases; a blank string means "not provided" and is dropped. */
const blankToUndefined = () =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const v = value.trim().toLowerCase();
    return v === '' ? undefined : v;
  });
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;
export const PASSWORD_MESSAGE = 'Password must be 8-72 characters and contain at least one letter and one number';
export const PHONE_RULE = /^\+?[0-9]{8,15}$/;

export class LoginDto {
  @ApiPropertyOptional({ example: 'admin@shely.com', description: 'E-mail (customers may also use their phone number)' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  @lower()
  identifier?: string;

  @ApiPropertyOptional({ example: 'admin@shely.com', description: 'E-mail alias for identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  @lower()
  email?: string;

  @ApiProperty({ example: 'ShelyAdmin2026!' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(72)
  password: string;
}

export class RegisterDto {
  @ApiProperty({ example: 'Sarah Al-Otaibi' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName: string;

  @ApiPropertyOptional({ example: 'sarah@example.com', description: 'Optional. Omit, or send null, when the customer has no e-mail.' })
  @IsOptional()
  @blankToUndefined()
  @IsEmail()
  @MaxLength(160)
  email?: string;

  @ApiProperty({ example: '+966551234567' })
  @Matches(PHONE_RULE, { message: 'phone must be 8-15 digits, optionally starting with +' })
  phone: string;

  @ApiProperty({ example: 'Secret123' })
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;

  @ApiPropertyOptional({ example: 'Riyadh' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;
}

export class RefreshDto {
  @ApiPropertyOptional({ description: 'Refresh token (admin dashboard may rely on the httpOnly cookie instead)' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refreshToken?: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'sarah@example.com' })
  @IsEmail()
  @lower()
  email: string;
}

export class ResetPasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  token: string;

  @ApiProperty()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  currentPassword: string;

  @ApiProperty()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  newPassword: string;
}

export class UpdateCustomerEmailDto {
  @ApiProperty({ nullable: true, example: 'sarah@example.com', description: 'New e-mail, or null to remove it.' })
  @ValidateIf((_, v) => v !== null)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(160)
  email: string | null;

  @ApiProperty({ description: 'Current password (an e-mail is a password-recovery channel, so changing it is re-authenticated).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(72)
  currentPassword: string;
}

export class UpdateAdminProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(PHONE_RULE)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  avatar?: string;
}
