import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AccessControlService, SUPER_ADMIN } from '../auth/access-control.service';
import type { CreateRoleDto, UpdateRoleDto } from './dto/role.dto';

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
  ) {}

  async list() {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      include: {
        _count: { select: { userRoles: true } },
        rolePermissions: { select: { permission: { select: { slug: true } } } },
      },
    });
    return roles.map(({ rolePermissions, _count, ...r }) => ({
      ...r,
      userCount: _count.userRoles,
      permissions: r.name === SUPER_ADMIN ? ['*'] : rolePermissions.map((rp) => rp.permission.slug),
    }));
  }

  async get(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: {
        _count: { select: { userRoles: true } },
        rolePermissions: { select: { permission: { select: { slug: true } } } },
      },
    });
    if (!role) throw new NotFoundException('Role not found');
    const { rolePermissions, _count, ...r } = role;
    return {
      ...r,
      userCount: _count.userRoles,
      permissions: r.name === SUPER_ADMIN ? ['*'] : rolePermissions.map((rp) => rp.permission.slug),
    };
  }

  async create(dto: CreateRoleDto) {
    if (await this.prisma.role.findUnique({ where: { name: dto.name } })) throw new ConflictException('Role name already exists');
    const permissionIds = await this.resolve(dto.permissions ?? []);
    const role = await this.prisma.role.create({
      data: {
        name: dto.name,
        description: dto.description,
        rolePermissions: { create: permissionIds.map((permissionId) => ({ permissionId })) },
      },
    });
    return this.get(role.id);
  }

  async update(id: string, dto: UpdateRoleDto) {
    const role = await this.get(id);
    if (role.isSystem && dto.name && dto.name !== role.name) throw new BadRequestException('System roles cannot be renamed');
    await this.prisma.role.update({ where: { id }, data: dto });
    return this.get(id);
  }

  async setPermissions(id: string, slugs: string[]) {
    const role = await this.get(id);
    if (role.name === SUPER_ADMIN) throw new ForbiddenException('SUPER_ADMIN always has every permission');
    const permissionIds = await this.resolve(slugs);
    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      this.prisma.rolePermission.createMany({ data: permissionIds.map((permissionId) => ({ roleId: id, permissionId })) }),
    ]);
    await this.access.invalidateAllAdmins();
    return this.get(id);
  }

  async remove(id: string) {
    const role = await this.get(id);
    if (role.isSystem) throw new BadRequestException('System roles cannot be deleted');
    if (role.userCount > 0) throw new BadRequestException(`Role is assigned to ${role.userCount} user(s); reassign them first`);
    await this.prisma.role.delete({ where: { id } });
    await this.access.invalidateAllAdmins();
    return { id, deleted: true };
  }

  async permissions() {
    const perms = await this.prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { action: 'asc' }] });
    const grouped: Record<string, typeof perms> = {};
    for (const p of perms) (grouped[p.module] ??= []).push(p);
    return { items: perms, grouped };
  }

  private async resolve(slugs: string[]): Promise<string[]> {
    if (!slugs.length) return [];
    const found = await this.prisma.permission.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } });
    const missing = slugs.filter((s) => !found.some((f) => f.slug === s));
    if (missing.length) throw new BadRequestException(`Unknown permissions: ${missing.join(', ')}`);
    return found.map((f) => f.id);
  }
}
