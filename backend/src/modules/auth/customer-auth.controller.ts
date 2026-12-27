import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser, CustomerApi, Public } from '../../common/decorators';
import type { CustomerPrincipal } from '../../common/types/principal';
import { withMessage } from '../../common/utils/pagination';
import { requestMeta } from '../../common/utils/request-meta';
import { CustomerAuthService } from './customer-auth.service';
import { ForgotPasswordDto, LoginDto, RefreshDto, RegisterDto, ResetPasswordDto } from './dto/auth.dto';

const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@CustomerApi('Auth')
@Controller('auth')
export class CustomerAuthController {
  constructor(private readonly auth: CustomerAuthService) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('register')
  @ApiOperation({ summary: 'Create a customer account and sign in' })
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    return withMessage(await this.auth.register(dto, requestMeta(req)), 'Account created');
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in with e-mail or phone + password' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto, requestMeta(req));
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate refresh token. The old token becomes invalid immediately.' })
  refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.auth.refresh(dto.refreshToken, requestMeta(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Body() dto: RefreshDto) {
    return this.auth.logout(dto.refreshToken);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  async forgot(@Body() dto: ForgotPasswordDto) {
    const r = await this.auth.forgotPassword(dto.email);
    return withMessage(null, r.message);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('reset-password')
  @HttpCode(200)
  async reset(@Body() dto: ResetPasswordDto) {
    const r = await this.auth.resetPassword(dto);
    return withMessage(null, r.message);
  }

  @Get('me')
  me(@CurrentUser() user: CustomerPrincipal) {
    return this.auth.me(user.id);
  }
}
