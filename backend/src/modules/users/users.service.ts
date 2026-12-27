import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AdminPrincipal } from '../../common/types/principal';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import { AccessControlService, SUPER_ADMIN } from '../auth/access-control.service';
import { PasswordService } from '../auth/password.service';
import { USER_PUBLIC_SELECT } from '../auth/selects';
import { TokenService } from '../auth/token.service';
import type { CreateUserDto, UpdateUserDto, UserQueryDto } from './dto/user.dto';

const USER_SELECT = {
  ...USER_PUBLIC_SELECT,
  userRoles: { select: { role: { select: { id: true, name: true, description: true } } } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;
const shape = ({ userRoles, ...u }: UserRow) => ({ ...u, roles: userRoles.map((r) => r.role) });

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly access: AccessControlService,
    private readonly tokens: TokenService,
  ) {}

  async list(q: UserQueryDto) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.roleId ? { userRoles: { some: { roleId: q.roleId } } } : {}),
      ...(q.search
        ? { OR: [{ fullName: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }, { phone: { contains: q.search } }] }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['createdAt', 'fullName', 'email', 'lastLoginAt'], { createdAt: 'desc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginated(rows.map(shape), total, q.page, q.limit);
  }

  async get(id: string) {
    const u = await this.prisma.user.findFirst({ where: { id, deletedAt: null }, select: USER_SELECT });
    if (!u) throw new NotFoundException('User not found');
    return shape(u);
  }

  async create(dto: CreateUserDto, actor: AdminPrincipal) {
    await this.assertAssignable(dto.roleIds, actor);
    const exists = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (exists) throw new ConflictException('A user with this e-mail already exists');
    const { password, roleIds, ...rest } = dto;
    const user = await this.prisma.user.create({
      data: {
        ...rest,
        passwordHash: await this.passwords.hash(password),
        userRoles: { create: roleIds.map((roleId) => ({ roleId })) },
      },
      select: USER_SELECT,
    });
    return shape(user);
  }

  async update(id: string, dto: UpdateUserDto, actor: AdminPrincipal) {
    const target = await this.get(id);
    this.assertCanManage(target, actor);
    const { password, ...rest } = dto;
    const data: Prisma.UserUpdateInput = { ...rest };
    if (password) data.passwordHash = await this.passwords.hash(password);
    const user = await this.prisma.user.update({ where: { id }, data, select: USER_SELECT });
    if (password || dto.isActive === false) await this.tokens.revokeAllFor('admin', id);
    await this.access.invalidateAdmin(id);
    return shape(user);
  }

  async setStatus(id: string, isActive: boolean, actor: AdminPrincipal) {
    if (id === actor.id && !isActive) throw new BadRequestException('You cannot deactivate your own account');
    const target = await this.get(id);
    this.assertCanManage(target, actor);
    if (!isActive) await this.assertNotLastSuperAdmin(target);
    await this.prisma.user.update({ where: { id }, data: { isActive } });
    if (!isActive) await this.tokens.revokeAllFor('admin', id);
    await this.access.invalidateAdmin(id);
    return this.get(id);
  }

  async setRoles(id: string, roleIds: string[], actor: AdminPrincipal) {
    const target = await this.get(id);
    this.assertCanManage(target, actor);
    await this.assertAssignable(roleIds, actor);
    const willBeSuper = (await this.prisma.role.count({ where: { id: { in: roleIds }, name: SUPER_ADMIN } })) > 0;
    if (!willBeSuper) await this.assertNotLastSuperAdmin(target);
    if (id === actor.id && actor.isSuperAdmin && !willBeSuper) {
      throw new BadRequestException('You cannot remove your own SUPER_ADMIN role');
    }
    await this.prisma.$transaction([
      this.prisma.userRole.deleteMany({ where: { userId: id } }),
      this.prisma.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: id, roleId })) }),
    ]);
    await this.access.invalidateAdmin(id);
    return this.get(id);
  }

  async remove(id: string, actor: AdminPrincipal) {
    if (id === actor.id) throw new BadRequestException('You cannot delete your own account');
    const target = await this.get(id);
    this.assertCanManage(target, actor);
    await this.assertNotLastSuperAdmin(target);
    await this.prisma.user.update({
      where: { id },
      // Free the e-mail for re-use while keeping the row for audit history.
      data: { deletedAt: new Date(), isActive: false, email: `deleted+${id}@${target.email.split('@')[1] ?? 'shely.local'}` },
    });
    await this.tokens.revokeAllFor('admin', id);
    await this.access.invalidateAdmin(id);
    return { id, deleted: true };
  }

  /** Only a SUPER_ADMIN may grant the SUPER_ADMIN role. */
  private async assertAssignable(roleIds: string[], actor: AdminPrincipal) {
    const roles = await this.prisma.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } });
    if (roles.length !== roleIds.length) throw new BadRequestException('One or more roles do not exist');
    if (!actor.isSuperAdmin && roles.some((r) => r.name === SUPER_ADMIN)) {
      throw new ForbiddenException('Only a super admin can grant the SUPER_ADMIN role');
    }
  }

  /** Non-super-admins cannot modify super admins. */
  private assertCanManage(target: ReturnType<typeof shape>, actor: AdminPrincipal) {
    if (!actor.isSuperAdmin && target.roles.some((r) => r.name === SUPER_ADMIN)) {
      throw new ForbiddenException('Only a super admin can modify another super admin');
    }
  }

  private async assertNotLastSuperAdmin(target: ReturnType<typeof shape>) {
    if (!target.roles.some((r) => r.name === SUPER_ADMIN)) return;
    const others = await this.prisma.user.count({
      where: { id: { not: target.id }, deletedAt: null, isActive: true, userRoles: { some: { role: { name: SUPER_ADMIN } } } },
    });
    if (others === 0) throw new BadRequestException('At least one active super admin must remain');
  }
}
