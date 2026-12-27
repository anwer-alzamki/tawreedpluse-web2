import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Principal } from '../types/principal';

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): Principal | undefined => {
  return ctx.switchToHttp().getRequest().user;
});
