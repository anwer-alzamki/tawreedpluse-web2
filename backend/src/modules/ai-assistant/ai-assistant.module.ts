import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CartModule } from '../cart/cart.module';
import { ProductsModule } from '../products/products.module';
import { AiAssistantProductService } from './ai-assistant-product.service';
import { AiAssistantRateLimitGuard } from './ai-assistant-rate-limit.guard';
import { AiAssistantController } from './ai-assistant.controller';
import { AiAssistantService } from './ai-assistant.service';
import { CloudflareAiClient } from './cloudflare-ai.client';
import { GeminiAiClient } from './gemini-ai.client';

/**
 * SHELY AI Beauty Assistant (Google Gemini primary + Cloudflare Workers AI secondary fallback).
 * Configuration: GEMINI_*, CLOUDFLARE_*, and AI_ASSISTANT_* variables, validated at startup in config/configuration.ts.
 */
@Module({
  imports: [ConfigModule, ProductsModule, CartModule],
  controllers: [AiAssistantController],
  providers: [GeminiAiClient, CloudflareAiClient, AiAssistantProductService, AiAssistantService, AiAssistantRateLimitGuard],
  exports: [GeminiAiClient],
})
export class AiAssistantModule {}
