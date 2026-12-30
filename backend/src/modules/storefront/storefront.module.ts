import { Module } from '@nestjs/common';
import { AiAssistantModule } from '../ai-assistant/ai-assistant.module';
import { AuthModule } from '../auth/auth.module';
import { CartModule } from '../cart/cart.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { ProductsModule } from '../products/products.module';
import { StorefrontController } from './storefront.controller';
import { StorefrontService } from './storefront.service';
import { StorefrontToolsService } from './storefront-tools.service';

@Module({
  imports: [
    AuthModule,
    AiAssistantModule,
    ProductsModule,
    CartModule,
    DeliveryModule,
    PaymentMethodsModule,
    OrdersModule,
  ],
  controllers: [StorefrontController],
  providers: [StorefrontToolsService, StorefrontService],
  exports: [StorefrontService, StorefrontToolsService],
})
export class StorefrontModule {}
