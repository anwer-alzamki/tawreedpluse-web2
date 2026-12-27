import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrincipalType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { randomToken, sha256 } from '../../common/utils/crypto';
import { JWT_AUDIENCE, type JwtPayload, type RequestMeta } from '../../common/types/principal';
import { PrismaService } from '../../database/prisma.service';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number; // seconds
  refreshExpiresAt: string;
}

interface Subject {
  type: 'admin' | 'customer';
  id: string;
  email: string | null;
}

/** Issues short-lived access JWTs and rotating opaque refresh tokens (stored hashed). */
@Injectable()
export class TokenService {
  private readonly refreshTtlMs: number;
  private readonly accessTtl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.refreshTtlMs = config.get<number>('jwt.refreshTtlDays')! * 86_400_000;
    this.accessTtl = config.get<string>('jwt.accessTtl')!;
  }

  async issue(subject: Subject, meta: RequestMeta, familyId: string = randomUUID()): Promise<TokenPair> {
    return (await this.issueWithId(subject, meta, familyId)).tokens;
  }

  private async issueWithId(subject: Subject, meta: RequestMeta, familyId: string): Promise<{ id: string; tokens: TokenPair }> {
    const payload: JwtPayload = { sub: subject.id, typ: subject.type, email: subject.email };
    const accessToken = await this.jwt.signAsync(payload, {
      audience: JWT_AUDIENCE[subject.type],
      expiresIn: this.accessTtl,
    });
    const refreshToken = randomToken();
    const expiresAt = new Date(Date.now() + this.refreshTtlMs);
    const row = await this.prisma.refreshToken.create({
      select: { id: true },
      data: {
        tokenHash: sha256(refreshToken),
        familyId,
        principalType: subject.type === 'admin' ? PrincipalType.ADMIN : PrincipalType.CUSTOMER,
        userId: subject.type === 'admin' ? subject.id : null,
        customerId: subject.type === 'customer' ? subject.id : null,
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 300),
        ipAddress: meta.ip,
      },
    });
    const decoded = this.jwt.decode<{ exp: number; iat: number }>(accessToken);
    return {
      id: row.id,
      tokens: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
        expiresIn: decoded.exp - decoded.iat,
        refreshExpiresAt: expiresAt.toISOString(),
      },
    };
  }

  /**
   * Rotates a refresh token. Presenting an already-rotated/revoked token is
   * treated as theft: the entire token family is revoked.
   */
  async rotate(rawToken: string, type: 'admin' | 'customer', meta: RequestMeta): Promise<{ subjectId: string; tokens: TokenPair; email: string | null }> {
    if (!rawToken) throw new UnauthorizedException('Refresh token is required');
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { user: { select: { id: true, email: true, isActive: true, deletedAt: true } }, customer: { select: { id: true, email: true, status: true, deletedAt: true } } },
    });
    const expectedType = type === 'admin' ? PrincipalType.ADMIN : PrincipalType.CUSTOMER;
    if (!record || record.principalType !== expectedType) throw new UnauthorizedException('Invalid refresh token');

    if (record.revokedAt) {
      await this.revokeFamily(record.familyId);
      throw new UnauthorizedException('Refresh token reuse detected; all sessions on this device were signed out');
    }
    if (record.expiresAt < new Date()) throw new UnauthorizedException('Refresh token expired');

    const active =
      type === 'admin'
        ? record.user && record.user.isActive && !record.user.deletedAt
        : record.customer && record.customer.status === 'ACTIVE' && !record.customer.deletedAt;
    const email = (type === 'admin' ? record.user?.email : record.customer?.email) ?? null;
    const subjectId = (type === 'admin' ? record.userId : record.customerId) as string;
    if (!active) {
      await this.revokeFamily(record.familyId);
      throw new UnauthorizedException('Account is disabled');
    }

    // Atomically claim the token; a concurrent refresh with the same token loses.
    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: record.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count !== 1) {
      await this.revokeFamily(record.familyId);
      throw new UnauthorizedException('Refresh token reuse detected');
    }
    const next = await this.issueWithId({ type, id: subjectId, email }, meta, record.familyId);
    await this.prisma.refreshToken.update({ where: { id: record.id }, data: { replacedById: next.id } });
    return { subjectId, tokens: next.tokens, email };
  }

  async revoke(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: sha256(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllFor(type: 'admin' | 'customer', id: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { ...(type === 'admin' ? { userId: id } : { customerId: id }), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
