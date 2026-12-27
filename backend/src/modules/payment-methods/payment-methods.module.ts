import { Module } from '@nestjs/common';
import { AdminPaymentMethodsController, CustomerPaymentMethodsController } from './payment-methods.controller';
import { PaymentMethodsService } from './payment-methods.service';

@Module({
  controllers: [AdminPaymentMethodsController, CustomerPaymentMethodsController],
  providers: [PaymentMethodsService],
  exports: [PaymentMethodsService],
})
export class PaymentMethodsModule {}
