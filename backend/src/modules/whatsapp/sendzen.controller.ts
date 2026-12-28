import { Body, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../common/decorators';
import { SendZenService } from './sendzen.service';
import type { SendZenWebhookPayload } from './sendzen.types';

type RawBodyRequest = Request & { rawBody?: Buffer };

@ApiTags('SendZen Webhook')
@Public()
@Controller('sendzen/webhook')
export class SendZenWebhookController {
  constructor(private readonly sendzen: SendZenService) {}

  @Post()
  @SkipThrottle()
  @HttpCode(200)
  @ApiOperation({ summary: 'SendZen WhatsApp API inbound message and delivery status webhook' })
  @ApiHeader({
    name: 'x-hub-signature-256',
    required: true,
    description: 'HMAC-SHA256 signature of the raw request body formatted as sha256=<hex>',
  })
  handle(
    @Req() req: RawBodyRequest,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: SendZenWebhookPayload,
  ) {
    return this.sendzen.handleWebhook(req.rawBody, signature, payload);
  }
}
