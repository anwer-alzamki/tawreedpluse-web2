import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiLang, CurrentUser, CustomerApi, ReqLang, type Lang } from '../../common/decorators';
import type { CustomerPrincipal } from '../../common/types/principal';
import { AiAssistantRateLimitGuard } from './ai-assistant-rate-limit.guard';
import { AiChatDto, AiRecommendationsDto } from './ai-assistant.dto';
import { AiAssistantService } from './ai-assistant.service';

const UNAVAILABLE =
  'Assistant unavailable. errors.code is AI_DISABLED, AI_QUOTA_EXHAUSTED, AI_UNAVAILABLE, AI_TIMEOUT or AI_INVALID_RESPONSE; errors.browseCatalog is true (show the normal catalog).';

/** AI Beauty Assistant for the mobile app. Customer token required; never public. */
@CustomerApi('AI Beauty Assistant')
@ApiLang()
@ApiUnauthorizedResponse({ description: 'Missing or invalid customer token' })
@ApiBadRequestResponse({ description: 'Validation failed (message length, ids, enums)' })
@ApiTooManyRequestsResponse({ description: 'Per-customer limit reached. errors.code = AI_RATE_LIMITED, errors.retryAfterSeconds; Retry-After header.' })
@ApiServiceUnavailableResponse({ description: UNAVAILABLE })
@UseGuards(AiAssistantRateLimitGuard)
@Controller('ai-assistant')
export class AiAssistantController {
  constructor(private readonly service: AiAssistantService) {}

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Chat with SHELY AI',
    description:
      'Answers beauty questions and recommends real, available SHELY products. Send the returned conversationId to continue a conversation (kept for 2 hours).',
  })
  @ApiOkResponse({ description: '{ conversationId, language, answer, recommendations[{ productId, variantId, reason, product, variant }], followUpQuestion, safetyNotice }' })
  chat(@CurrentUser() user: CustomerPrincipal, @Body() dto: AiChatDto, @ReqLang() lang: Lang) {
    return this.service.chat(user.id, dto, lang);
  }

  @Post('recommendations')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Product recommendations for a beauty goal',
    description: 'Retrieves matching products from the catalog first, then asks SHELY AI to choose and explain. Only in-stock, visible products unless includeUnavailable is true.',
  })
  @ApiOkResponse({ description: 'Same shape as /chat; conversationId is null.' })
  recommendations(@CurrentUser() user: CustomerPrincipal, @Body() dto: AiRecommendationsDto, @ReqLang() lang: Lang) {
    return this.service.recommend(user.id, dto, lang);
  }
}
