import { Module } from '@nestjs/common';
import { CouponsModule } from '../coupons/coupons.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { AdminOrdersController, CustomerOrdersController, DeliveryCheckoutController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [CouponsModule, DeliveryModule, PaymentMethodsModule],
  controllers: [AdminOrdersController, CustomerOrdersController, DeliveryCheckoutController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
