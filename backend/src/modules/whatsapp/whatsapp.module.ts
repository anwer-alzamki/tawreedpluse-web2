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
import { InvoicePdfService } from './invoice-pdf.service';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppCommerceToolsService } from './whatsapp-commerce.tools';
import { AdminWhatsAppController, WhatsAppWebhookController } from './whatsapp.controller';
import { WhatsAppCustomerService } from './whatsapp-customer.service';
import { WhatsAppService } from './whatsapp.service';
import { WholesaleQualificationService } from './wholesale-qualification.service';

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
    WholesaleQualificationService,
    InvoicePdfService,
    WhatsAppCommerceToolsService,
    GeminiCommerceService,
    WhatsAppService,
  ],
  exports: [WhatsAppService, WhatsAppClient, WholesaleQualificationService, InvoicePdfService],
})
export class WhatsAppModule {}
