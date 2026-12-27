import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { AdminApi, AuditAction, AuditEntity, RequirePermissions } from '../../common/decorators';
import { CreateRoleDto, RolePermissionsDto, UpdateRoleDto } from './dto/role.dto';
import { RolesService } from './roles.service';

@AdminApi('Roles & Permissions')
@AuditEntity('Role')
@Controller('admin')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @RequirePermissions('roles:view')
  @Get('roles')
  list() {
    return this.roles.list();
  }

  @RequirePermissions('roles:view')
  @Get('roles/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.roles.get(id);
  }

  @RequirePermissions('roles:create')
  @Post('roles')
  create(@Body() dto: CreateRoleDto) {
    return this.roles.create(dto);
  }

  @RequirePermissions('roles:update')
  @Put('roles/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoleDto) {
    return this.roles.update(id, dto);
  }

  @RequirePermissions('roles:update')
  @AuditAction('PERMISSION_CHANGE')
  @Put('roles/:id/permissions')
  setPermissions(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RolePermissionsDto) {
    return this.roles.setPermissions(id, dto.permissions);
  }

  @RequirePermissions('roles:delete')
  @Delete('roles/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.roles.remove(id);
  }

  @RequirePermissions('roles:view')
  @Get('permissions')
  permissions() {
    return this.roles.permissions();
  }
}
