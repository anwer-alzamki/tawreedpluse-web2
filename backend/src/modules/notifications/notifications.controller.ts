import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Sse } from '@nestjs/common';
import { AdminApi, AuditEntity, CurrentUser, CustomerApi, RequirePermissions, SkipAudit } from '../../common/decorators';
import type { CustomerPrincipal } from '../../common/types/principal';
import { BroadcastPushDto, DeviceTokenDto, NotificationQueryDto, RemoveDeviceTokenDto } from './dto/notification.dto';
import { NotificationsService } from './notifications.service';

@AdminApi('Notifications')
@AuditEntity('Notification')
@Controller('admin/notifications')
export class AdminNotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  list(@Query() q: NotificationQueryDto) {
    return this.service.listAdmin(q);
  }

  @Get('unread-count')
  unread() {
    return this.service.unreadCountAdmin();
  }

  @RequirePermissions('notifications:view')
  @Sse('stream')
  stream() {
    return this.service.adminStream();
  }

  @SkipAudit()
  @Patch(':id/read')
  read(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.markReadAdmin(id);
  }

  @SkipAudit()
  @Post('read-all')
  @HttpCode(200)
  readAll() {
    return this.service.markAllReadAdmin();
  }

  @RequirePermissions('notifications:create')
  @Post('push')
  @HttpCode(202)
  push(@Body() dto: BroadcastPushDto) {
    return this.service.broadcast(dto);
  }
}

@CustomerApi('Notifications')
@Controller('notifications')
export class CustomerNotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: CustomerPrincipal, @Query() q: NotificationQueryDto) {
    return this.service.listCustomer(user.id, q);
  }

  @Patch(':id/read')
  read(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.markReadCustomer(user.id, id);
  }

  @Post('device-token')
  @HttpCode(200)
  register(@CurrentUser() user: CustomerPrincipal, @Body() dto: DeviceTokenDto) {
    return this.service.registerDevice(user.id, dto.token, dto.platform, dto.locale);
  }

  @Delete('device-token')
  unregister(@CurrentUser() user: CustomerPrincipal, @Body() dto: RemoveDeviceTokenDto) {
    return this.service.unregisterDevice(user.id, dto.token);
  }
}
