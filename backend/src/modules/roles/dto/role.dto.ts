import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayUnique, IsArray, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class CreateRoleDto {
  @ApiProperty({ example: 'MARKETING_MANAGER' })
  @Transform(({ value }) => String(value).trim().toUpperCase().replace(/\s+/g, '_'))
  @Matches(/^[A-Z][A-Z0-9_]{2,40}$/, { message: 'name must be 3-40 chars: A-Z, 0-9, _' })
  name: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;

  @ApiPropertyOptional({ type: [String], example: ['products:view'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @Matches(/^[a-z-]+:[a-z]+$/, { each: true })
  permissions?: string[];
}

export class UpdateRoleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => String(value).trim().toUpperCase().replace(/\s+/g, '_'))
  @Matches(/^[A-Z][A-Z0-9_]{2,40}$/)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
}

export class RolePermissionsDto {
  @ApiProperty({ type: [String], example: ['products:view', 'products:update'] })
  @IsArray()
  @ArrayUnique()
  @Matches(/^[a-z-]+:[a-z]+$/, { each: true })
  permissions: string[];
}
