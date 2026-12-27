import { Module } from '@nestjs/common';
import { AdminDeliverySettingsController, AdminPickupPointsController, DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';

@Module({
  controllers: [AdminDeliverySettingsController, AdminPickupPointsController, DeliveryController],
  providers: [DeliveryService],
  exports: [DeliveryService],
})
export class DeliveryModule {}

