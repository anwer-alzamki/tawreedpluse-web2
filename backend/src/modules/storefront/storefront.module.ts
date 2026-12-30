import { Module } from '@nestjs/common';
import { AiAssistantModule } from '../ai-assistant/ai-assistant.module';
import { AuthModule } from '../auth/auth.module';
import { CartModule } from '../cart/cart.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { ProductsModule } from '../products/products.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { StorefrontController } from './storefront.controller';
import { StorefrontService } from './storefront.service';
import { StorefrontToolsService } from './storefront-tools.service';
import { WhatsAppOtpService } from './whatsapp-otp.service';

@Module({
  imports: [
    AuthModule,
    AiAssistantModule,
    ProductsModule,
    CartModule,
    DeliveryModule,
    PaymentMethodsModule,
    OrdersModule,
    WhatsAppModule,
  ],
  controllers: [StorefrontController],
  providers: [StorefrontToolsService, StorefrontService, WhatsAppOtpService],
  exports: [StorefrontService, StorefrontToolsService, WhatsAppOtpService],
})
export class StorefrontModule {}
