import { Global, Module } from '@nestjs/common';
import { AdminNotificationsController, CustomerNotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  controllers: [AdminNotificationsController, CustomerNotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
