import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayUnique, IsBoolean, IsEmail, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { PaginationDto, ToBoolean } from '../../../common/dto/pagination.dto';
import { PASSWORD_MESSAGE, PASSWORD_RULE, PHONE_RULE } from '../../auth/dto/auth.dto';

export class CreateUserDto {
  @ApiProperty() @IsEmail() @MaxLength(160) @Transform(({ value }) => String(value).trim().toLowerCase()) email: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) fullName: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PHONE_RULE) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) avatar?: string;
  @ApiProperty() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password: string;
  @ApiProperty({ type: [String] }) @IsUUID('all', { each: true }) @ArrayUnique() roleIds: string[];
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateUserDto extends PartialType(OmitType(CreateUserDto, ['password', 'roleIds'] as const)) {
  @ApiPropertyOptional({ description: 'Set a new password for the user' })
  @IsOptional()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password?: string;
}

export class UserStatusDto {
  @ApiProperty() @IsBoolean() isActive: boolean;
}

export class UserRolesDto {
  @ApiProperty({ type: [String] }) @IsUUID('all', { each: true }) @ArrayUnique() roleIds: string[];
}

export class UserQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() roleId?: string;
  @ApiPropertyOptional() @IsOptional() @ToBoolean() @IsBoolean() isActive?: boolean;
}
