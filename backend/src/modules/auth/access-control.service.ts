import { Injectable } from '@nestjs/common';
import { CacheService } from '../../common/cache/cache.service';
import type { AdminPrincipal, CustomerPrincipal } from '../../common/types/principal';
import { PrismaService } from '../../database/prisma.service';

export const SUPER_ADMIN = 'SUPER_ADMIN';
const TTL = 60;

/**
 * Resolves authenticated principals (with roles & permissions) and caches them
 * briefly. Any change to users/roles/permissions must call an invalidate method.
 */
@Injectable()
export class AccessControlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async loadAdmin(userId: string): Promise<AdminPrincipal | null> {
    const cached = await this.cache.get<AdminPrincipal | false>(`principal:admin:${userId}`);
    if (cached !== undefined) return cached || null;

    const user = await this.prisma.user.findFirst({
      where: { id: userId, isActive: true, deletedAt: null },
      select: {
        id: true,
        email: true,
        fullName: true,
        userRoles: {
          select: {
            role: { select: { name: true, rolePermissions: { select: { permission: { select: { slug: true } } } } } },
          },
        },
      },
    });

    let principal: AdminPrincipal | null = null;
    if (user) {
      const roles = user.userRoles.map((ur) => ur.role.name);
      const isSuperAdmin = roles.includes(SUPER_ADMIN);
      const permissions = isSuperAdmin
        ? (await this.prisma.permission.findMany({ select: { slug: true } })).map((p) => p.slug)
        : [...new Set(user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.slug)))];
      principal = { type: 'admin', id: user.id, email: user.email, fullName: user.fullName, roles, permissions, isSuperAdmin };
    }
    await this.cache.set(`principal:admin:${userId}`, principal ?? false, TTL);
    return principal;
  }

  async loadCustomer(customerId: string): Promise<CustomerPrincipal | null> {
    const cached = await this.cache.get<CustomerPrincipal | false>(`principal:customer:${customerId}`);
    if (cached !== undefined) return cached || null;
    const c = await this.prisma.customer.findFirst({
      where: { id: customerId, status: 'ACTIVE', deletedAt: null },
      select: { id: true, email: true, fullName: true, qualificationStatus: true },
    });
    const principal: CustomerPrincipal | null = c ? { type: 'customer', ...c } : null;
    await this.cache.set(`principal:customer:${customerId}`, principal ?? false, TTL);
    return principal;
  }

  invalidateAdmin(userId: string) {
    return this.cache.del(`principal:admin:${userId}`);
  }

  invalidateAllAdmins() {
    return this.cache.delByPrefix('principal:admin:');
  }

  invalidateCustomer(customerId: string) {
    return this.cache.del(`principal:customer:${customerId}`);
  }
}
