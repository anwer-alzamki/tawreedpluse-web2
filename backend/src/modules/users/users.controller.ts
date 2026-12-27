import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { AdminApi, AuditAction, AuditEntity, CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import { CreateUserDto, UpdateUserDto, UserQueryDto, UserRolesDto, UserStatusDto } from './dto/user.dto';
import { UsersService } from './users.service';

@AdminApi('Users')
@AuditEntity('User')
@Controller('admin/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @RequirePermissions('users:view')
  @Get()
  list(@Query() q: UserQueryDto) {
    return this.users.list(q);
  }

  @RequirePermissions('users:view')
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.get(id);
  }

  @RequirePermissions('users:create')
  @Post()
  create(@Body() dto: CreateUserDto, @CurrentUser() actor: AdminPrincipal) {
    return this.users.create(dto, actor);
  }

  @RequirePermissions('users:update')
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto, @CurrentUser() actor: AdminPrincipal) {
    return this.users.update(id, dto, actor);
  }

  @RequirePermissions('users:update')
  @AuditAction('STATUS_CHANGE')
  @Patch(':id/status')
  status(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UserStatusDto, @CurrentUser() actor: AdminPrincipal) {
    return this.users.setStatus(id, dto.isActive, actor);
  }

  @RequirePermissions('users:update', 'roles:view')
  @AuditAction('ROLE_ASSIGNMENT')
  @Put(':id/roles')
  roles(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UserRolesDto, @CurrentUser() actor: AdminPrincipal) {
    return this.users.setRoles(id, dto.roleIds, actor);
  }

  @RequirePermissions('users:delete')
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AdminPrincipal) {
    return this.users.remove(id, actor);
  }
}
