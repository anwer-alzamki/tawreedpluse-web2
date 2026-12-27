import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AdminApi, Public, RawResponse, RequirePermissions } from '../../common/decorators';
import { WhatsAppService } from './whatsapp.service';
import type { MetaWebhookPayload } from './whatsapp.types';

type RawBodyRequest = Request & { rawBody?: Buffer };

@ApiTags('WhatsApp Webhook')
@SkipThrottle()
@Public()
@Controller('whatsapp/webhook')
export class WhatsAppWebhookController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get()
  @RawResponse()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @ApiOperation({ summary: 'Meta WhatsApp Cloud API webhook verification challenge' })
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ): string {
    return this.whatsapp.verifyWebhook(mode, token, challenge);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Meta WhatsApp Cloud API inbound message and status webhook' })
  handle(
    @Req() req: RawBodyRequest,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: MetaWebhookPayload,
  ) {
    return this.whatsapp.handleWebhook(req.rawBody, signature, payload);
  }
}

@AdminApi('WhatsApp')
@Controller('admin/whatsapp')
export class AdminWhatsAppController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get('conversations')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'List WhatsApp customer conversations' })
  listConversations(
    @Query('page', new ParseIntPipe({ optional: true })) page = 1,
    @Query('limit', new ParseIntPipe({ optional: true })) limit = 20,
  ) {
    return this.whatsapp.listConversations(page, Math.min(100, Math.max(1, limit)));
  }

  @Get('conversations/:id')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'Inspect WhatsApp conversation messages and Gemini tool execution logs' })
  getConversation(@Param('id') id: string) {
    return this.whatsapp.getConversationDetail(id);
  }

  @Get('events')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'List WhatsApp webhook events and deduplication status' })
  listEvents(
    @Query('page', new ParseIntPipe({ optional: true })) page = 1,
    @Query('limit', new ParseIntPipe({ optional: true })) limit = 20,
  ) {
    return this.whatsapp.listWebhookEvents(page, Math.min(100, Math.max(1, limit)));
  }
}
