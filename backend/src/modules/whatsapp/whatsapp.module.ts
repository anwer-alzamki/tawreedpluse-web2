import { Module } from '@nestjs/common';
import { AiAssistantModule } from '../ai-assistant/ai-assistant.module';
import { SettingsModule } from '../app-content/settings.module';
import { CartModule } from '../cart/cart.module';
import { CouponsModule } from '../coupons/coupons.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { ProductsModule } from '../products/products.module';
import { GeminiCommerceService } from './gemini-commerce.service';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppCommerceToolsService } from './whatsapp-commerce.tools';
import { AdminWhatsAppController, WhatsAppWebhookController } from './whatsapp.controller';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import { WhatsAppService } from './whatsapp.service';

@Module({
  imports: [
    AiAssistantModule,
    ProductsModule,
    CartModule,
    DeliveryModule,
    PaymentMethodsModule,
    CouponsModule,
    SettingsModule,
    OrdersModule,
  ],
  controllers: [WhatsAppWebhookController, AdminWhatsAppController],
  providers: [
    WhatsAppClient,
    WhatsAppCustomerService,
    WhatsAppCommerceToolsService,
    GeminiCommerceService,
    WhatsAppService,
  ],
  exports: [WhatsAppService],
})
export class WhatsAppModule {}
