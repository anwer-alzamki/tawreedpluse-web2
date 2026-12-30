import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { AuthGuard } from './common/guards/auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { InfrastructureModule } from './common/infrastructure.module';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import configuration, { validateEnv } from './config/configuration';
import { globalRateLimit } from './config/rate-limit';
import { PrismaModule } from './database/prisma.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { RolesModule } from './modules/roles/roles.module';
import { UsersModule } from './modules/users/users.module';
import { BrandsModule } from './modules/brands/brands.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { ProductsModule } from './modules/products/products.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { PurchasesModule } from './modules/purchases/purchases.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { SettingsModule } from './modules/app-content/settings.module';
import { ContentModule } from './modules/app-content/content.module';
import { CartModule } from './modules/cart/cart.module';
import { CouponsModule } from './modules/coupons/coupons.module';
import { WishlistModule } from './modules/wishlist/wishlist.module';
import { CustomersModule } from './modules/customers/customers.module';
import { OrdersModule } from './modules/orders/orders.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { BeautyStudioModule } from './modules/beauty-studio/beauty-studio.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { CurrencyModule } from './modules/currency/currency.module';
import { DeliveryModule } from './modules/delivery/delivery.module';
import { PaymentMethodsModule } from './modules/payment-methods/payment-methods.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { StorefrontModule } from './modules/storefront/storefront.module';
// <feature-modules-imports>

function resolveEnvFilePaths(): string[] {
  const custom = process.env.ENV_FILE?.trim();
  if (custom) return [custom];
  return ['.env'];
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: resolveEnvFilePaths(),
      load: [configuration],
      validate: validateEnv,
      cache: true,
    }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: globalRateLimit() }]),
    PrismaModule,
    InfrastructureModule,
    AuthModule,
    NotificationsModule,
    HealthModule,
    UsersModule,
    RolesModule,
    AuditLogsModule,
    UploadsModule,
    InventoryModule,
    CategoriesModule,
    BrandsModule,
    ProductsModule,
    SuppliersModule,
    PurchasesModule,
    SettingsModule,
    CurrencyModule,
    ContentModule,
    CartModule,
    CouponsModule,
    WishlistModule,
    CustomersModule,
    OrdersModule,
    ExpensesModule,
    AnalyticsModule,
    BeautyStudioModule,
    AiAssistantModule,
    DeliveryModule,
    PaymentMethodsModule,
    WhatsAppModule,
    StorefrontModule,
    // <feature-modules>
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
