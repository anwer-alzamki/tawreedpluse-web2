import { Body, Controller, Get, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { AdminApi, CurrentUser, Public, SkipAudit } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import { requestMeta } from '../../common/utils/request-meta';
import { AdminAuthService } from './admin-auth.service';
import { ChangePasswordDto, LoginDto, RefreshDto, UpdateAdminProfileDto } from './dto/auth.dto';

export const ADMIN_REFRESH_COOKIE = 'shely_admin_rt';
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@AdminApi('Auth')
@SkipAudit()
@Controller('admin/auth')
export class AdminAuthController {
  private readonly cookie: CookieOptions;

  constructor(
    private readonly auth: AdminAuthService,
    config: ConfigService,
  ) {
    this.cookie = {
      httpOnly: true,
      secure: config.get('nodeEnv') === 'production',
      sameSite: 'strict',
      path: '/api/v1/admin/auth',
      maxAge: config.get<number>('jwt.refreshTtlDays')! * 86_400_000,
    };
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Staff login. Sets an httpOnly refresh cookie and returns the access token.' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto, requestMeta(req));
    res.cookie(ADMIN_REFRESH_COOKIE, result.refreshToken, this.cookie);
    return result;
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the refresh token (cookie or body) and get a new access token' })
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = dto.refreshToken ?? (req.cookies?.[ADMIN_REFRESH_COOKIE] as string | undefined);
    try {
      const result = await this.auth.refresh(token, requestMeta(req));
      res.cookie(ADMIN_REFRESH_COOKIE, result.refreshToken, this.cookie);
      return result;
    } catch (e) {
      res.clearCookie(ADMIN_REFRESH_COOKIE, { path: this.cookie.path });
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = dto.refreshToken ?? (req.cookies?.[ADMIN_REFRESH_COOKIE] as string | undefined);
    res.clearCookie(ADMIN_REFRESH_COOKIE, { path: this.cookie.path });
    return this.auth.logout(token);
  }

  @Get('me')
  me(@CurrentUser() user: AdminPrincipal) {
    return this.auth.me(user.id);
  }

  @Put('me')
  updateMe(@CurrentUser() user: AdminPrincipal, @Body() dto: UpdateAdminProfileDto) {
    return this.auth.updateProfile(user.id, dto);
  }

  @Put('me/password')
  @Throttle(AUTH_THROTTLE)
  async changePassword(
    @CurrentUser() user: AdminPrincipal,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword, requestMeta(req));
    res.cookie(ADMIN_REFRESH_COOKIE, result.refreshToken, this.cookie);
    return result;
  }
}
