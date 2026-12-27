import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { RequestMeta } from '../../common/types/principal';
import { PrismaService } from '../../database/prisma.service';
import { AccessControlService } from './access-control.service';
import type { LoginDto, UpdateAdminProfileDto } from './dto/auth.dto';
import { PasswordService } from './password.service';
import { USER_PUBLIC_SELECT } from './selects';
import { TokenService } from './token.service';

/** Authentication for dashboard staff. */
@Injectable()
export class AdminAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly access: AccessControlService,
  ) {}

  async login(dto: LoginDto, meta: RequestMeta) {
    const identifier = (dto.identifier || dto.email)?.trim().toLowerCase();
    if (!identifier) throw new BadRequestException('Identifier or email is required');
    const user = await this.prisma.user.findFirst({ where: { email: identifier, deletedAt: null } });
    const ok = await this.passwords.verify(dto.password, user?.passwordHash);
    if (!user || !ok || !user.isActive) {
      await this.audit('LOGIN_FAILED', user?.id, identifier, meta);
      throw new UnauthorizedException(user && ok && !user.isActive ? 'Account is disabled' : 'Invalid credentials');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit('LOGIN', user.id, user.email, meta);
    const tokens = await this.tokens.issue({ type: 'admin', id: user.id, email: user.email }, meta);
    return { user: await this.me(user.id), ...tokens };
  }

  async refresh(refreshToken: string | undefined, meta: RequestMeta) {
    const { subjectId, tokens } = await this.tokens.rotate(refreshToken ?? '', 'admin', meta);
    return { user: await this.me(subjectId), ...tokens };
  }

  async logout(refreshToken: string | undefined) {
    await this.tokens.revoke(refreshToken);
    return { loggedOut: true };
  }

  async me(userId: string) {
    const [user, principal] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: USER_PUBLIC_SELECT }),
      this.access.loadAdmin(userId),
    ]);
    if (!principal) throw new UnauthorizedException('Account is disabled');
    return { ...user, roles: principal.roles, permissions: principal.permissions, isSuperAdmin: principal.isSuperAdmin };
  }

  async updateProfile(userId: string, dto: UpdateAdminProfileDto) {
    await this.prisma.user.update({ where: { id: userId }, data: dto });
    await this.access.invalidateAdmin(userId);
    return this.me(userId);
  }

  async changePassword(userId: string, current: string, next: string, meta: RequestMeta) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.passwords.verify(current, user.passwordHash))) throw new UnauthorizedException('Current password is incorrect');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await this.passwords.hash(next) } });
    await this.tokens.revokeAllFor('admin', userId);
    await this.audit('PASSWORD_CHANGE', userId, user.email, meta);
    // Issue a fresh session for the current device.
    const tokens = await this.tokens.issue({ type: 'admin', id: user.id, email: user.email }, meta);
    return { message: 'Password changed. Other sessions were signed out.', ...tokens };
  }

  private async audit(action: string, userId: string | undefined, email: string, meta: RequestMeta) {
    await this.prisma.auditLog.create({
      data: { action, entityType: 'Auth', entityId: userId, userId, userEmail: email, ipAddress: meta.ip, userAgent: meta.userAgent?.slice(0, 300) },
    });
  }
}
