import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AccessControlService } from '../../modules/auth/access-control.service';
import { AUDIENCE_KEY, IS_PUBLIC_KEY, type Audience } from '../decorators/auth.decorators';
import { JWT_ACCEPTED_AUDIENCES, type JwtPayload, type Principal } from '../types/principal';

/**
 * Global authentication guard. Admin controllers (@AdminApi) only accept
 * admin-audience tokens; everything else only accepts customer tokens.
 * On @Public() customer routes, an attached Bearer customer token is still optionally
 * resolved onto `req.user` (without failing if absent/expired) for eligibility gating.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly access: AccessControlService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
    const audience = this.reflector.getAllAndOverride<Audience>(AUDIENCE_KEY, targets) ?? 'customer';
    const req = context.switchToHttp().getRequest<Request & { user?: Principal }>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');

    if (isPublic) {
      if (audience === 'customer' && scheme?.toLowerCase() === 'bearer' && token) {
        try {
          const payload = await this.jwt.verifyAsync<JwtPayload>(token, {
            audience: [...JWT_ACCEPTED_AUDIENCES.customer],
          });
          if (payload.typ === 'customer') {
            const principal = await this.access.loadCustomer(payload.sub);
            if (principal) req.user = principal;
          }
        } catch {
          // Ignore invalid optional token on public endpoints.
        }
      }
      return true;
    }

    if (scheme?.toLowerCase() !== 'bearer' || !token) throw new UnauthorizedException('Authentication required');

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token, { audience: [...JWT_ACCEPTED_AUDIENCES[audience]] });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
    if (payload.typ !== audience) throw new UnauthorizedException('Token not valid for this API');

    const principal =
      audience === 'admin' ? await this.access.loadAdmin(payload.sub) : await this.access.loadCustomer(payload.sub);
    if (!principal) throw new UnauthorizedException('Account is disabled or no longer exists');
    req.user = principal;
    return true;
  }
}
