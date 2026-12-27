import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AccessControlService } from '../../modules/auth/access-control.service';
import { AUDIENCE_KEY, IS_PUBLIC_KEY, type Audience } from '../decorators/auth.decorators';
import { JWT_AUDIENCE, type JwtPayload, type Principal } from '../types/principal';

/**
 * Global authentication guard. Admin controllers (@AdminApi) only accept
 * admin-audience tokens; everything else only accepts customer tokens.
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
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const audience = this.reflector.getAllAndOverride<Audience>(AUDIENCE_KEY, targets) ?? 'customer';
    const req = context.switchToHttp().getRequest<Request & { user?: Principal }>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw new UnauthorizedException('Authentication required');

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token, { audience: JWT_AUDIENCE[audience] });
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
