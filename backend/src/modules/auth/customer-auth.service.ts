import { BadRequestException, ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrincipalType } from '@prisma/client';
import { MailService } from '../../common/mail/mail.service';
import type { RequestMeta } from '../../common/types/principal';
import { randomToken, sha256 } from '../../common/utils/crypto';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AccessControlService } from './access-control.service';
import type { LoginDto, RegisterDto, ResetPasswordDto } from './dto/auth.dto';
import { PasswordService } from './password.service';
import { CUSTOMER_PUBLIC_SELECT } from './selects';
import { TokenService } from './token.service';

const RESET_TTL_MS = 30 * 60 * 1000;

/** Authentication for Flutter app customers. */
@Injectable()
export class CustomerAuthService {
  private readonly logger = new Logger(CustomerAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly access: AccessControlService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
  ) {}

  async register(dto: RegisterDto, meta: RequestMeta) {
    const email = dto.email ?? null;
    const exists = await this.prisma.customer.findFirst({
      where: { OR: [...(email ? [{ email }] : []), { phone: dto.phone }] },
      select: { email: true },
    });
    if (exists) {
      throw new ConflictException(email && exists.email === email ? 'E-mail is already registered' : 'Phone number is already registered');
    }
    const customer = await this.prisma.customer.create({
      data: {
        fullName: dto.fullName.trim(),
        email,
        phone: dto.phone,
        city: dto.city,
        passwordHash: await this.passwords.hash(dto.password),
        lastLoginAt: new Date(),
      },
      select: CUSTOMER_PUBLIC_SELECT,
    });
    await this.notifications.notifyAdmins({
      type: 'NEW_CUSTOMER',
      titleEn: 'New customer registered',
      titleAr: 'تسجيل عميل جديد',
      bodyEn: `${customer.fullName} (${customer.email ?? customer.phone}) just created an account.`,
      bodyAr: `قام ${customer.fullName} بإنشاء حساب جديد.`,
      data: { customerId: customer.id },
    });
    const tokens = await this.tokens.issue({ type: 'customer', id: customer.id, email: customer.email }, meta);
    return { customer, ...tokens };
  }

  async login(dto: LoginDto, meta: RequestMeta) {
    const id = (dto.identifier || dto.email)?.trim();
    if (!id) throw new BadRequestException('Identifier, email, or phone number is required');
    const customer = await this.prisma.customer.findFirst({
      where: { deletedAt: null, OR: [{ email: id.toLowerCase() }, { phone: id }] },
    });
    const ok = await this.passwords.verify(dto.password, customer?.passwordHash);
    if (!customer || !ok) throw new UnauthorizedException('Invalid credentials');
    if (customer.status !== 'ACTIVE') throw new UnauthorizedException('Account is suspended. Please contact support.');

    await this.prisma.customer.update({ where: { id: customer.id }, data: { lastLoginAt: new Date() } });
    const tokens = await this.tokens.issue({ type: 'customer', id: customer.id, email: customer.email }, meta);
    const profile = await this.prisma.customer.findUniqueOrThrow({ where: { id: customer.id }, select: CUSTOMER_PUBLIC_SELECT });
    return { customer: profile, ...tokens };
  }

  async refresh(refreshToken: string | undefined, meta: RequestMeta) {
    const { tokens } = await this.tokens.rotate(refreshToken ?? '', 'customer', meta);
    return tokens;
  }

  async logout(refreshToken: string | undefined) {
    await this.tokens.revoke(refreshToken);
    return { loggedOut: true };
  }

  me(customerId: string) {
    return this.prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: CUSTOMER_PUBLIC_SELECT });
  }

  /** Always succeeds (does not reveal whether the e-mail exists). */
  async forgotPassword(email: string) {
    const customer = await this.prisma.customer.findFirst({ where: { email, deletedAt: null, status: 'ACTIVE' } });
    if (customer?.email) {
      const token = randomToken(32);
      await this.prisma.passwordResetToken.updateMany({
        where: { customerId: customer.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await this.prisma.passwordResetToken.create({
        data: {
          tokenHash: sha256(token),
          principalType: PrincipalType.CUSTOMER,
          customerId: customer.id,
          expiresAt: new Date(Date.now() + RESET_TTL_MS),
        },
      });
      const link = `${this.mail.resetUrl}?token=${encodeURIComponent(token)}`;
      await this.mail.send({
        to: customer.email,
        subject: 'SHELY — Reset your password',
        text: `Hello ${customer.fullName},\n\nUse this link within 30 minutes to reset your password:\n${link}\n\nIf you did not request this, ignore this e-mail.`,
        html: `<p>Hello ${escapeHtml(customer.fullName)},</p><p>Use this link within 30 minutes to reset your password:</p><p><a href="${link}">Reset password</a></p><p>If you did not request this, ignore this e-mail.</p>`,
      });
    }
    return { message: 'If the e-mail is registered, a reset link has been sent.' };
  }

  /**
   * Adds, changes or removes (email = null) the customer's e-mail. Because the e-mail is a
   * password-recovery channel, the current password is required. E-mails are not verified.
   */
  async changeEmail(customerId: string, email: string | null, currentPassword: string) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    if (!(await this.passwords.verify(currentPassword, c.passwordHash))) throw new UnauthorizedException('Current password is incorrect');
    if (email) {
      const taken = await this.prisma.customer.findFirst({ where: { email, id: { not: customerId } }, select: { id: true } });
      if (taken) throw new ConflictException('E-mail is already registered');
    }
    try {
      const updated = await this.prisma.customer.update({ where: { id: customerId }, data: { email }, select: CUSTOMER_PUBLIC_SELECT });
      await this.access.invalidateCustomer(customerId);
      return updated;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('E-mail is already registered');
      throw e;
    }
  }

  async resetPassword(dto: ResetPasswordDto) {
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(dto.token) } });
    if (!record || record.usedAt || record.expiresAt < new Date() || !record.customerId) {
      throw new UnauthorizedException('Reset link is invalid or has expired');
    }
    const customerId = record.customerId;
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      this.prisma.customer.update({ where: { id: customerId }, data: { passwordHash: await this.passwords.hash(dto.password) } }),
    ]);
    await this.tokens.revokeAllFor('customer', customerId);
    await this.access.invalidateCustomer(customerId);
    return { message: 'Password updated. Please sign in again.' };
  }

  async changePassword(customerId: string, current: string, next: string) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    if (!(await this.passwords.verify(current, c.passwordHash))) throw new UnauthorizedException('Current password is incorrect');
    await this.prisma.customer.update({ where: { id: customerId }, data: { passwordHash: await this.passwords.hash(next) } });
    await this.tokens.revokeAllFor('customer', customerId);
    return { message: 'Password changed. Other sessions were signed out.' };
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
