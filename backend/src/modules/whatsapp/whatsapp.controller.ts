import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AdminApi, CurrentUser, Public, RawResponse, RequirePermissions } from '../../common/decorators';
import type { AdminPrincipal } from '../../common/types/principal';
import {
  WhatsAppAiDraftDto,
  WhatsAppControlsUpdateDto,
  WhatsAppConversationQueryDto,
  WhatsAppManualSendDto,
  WhatsAppMessageQueryDto,
} from './dto/whatsapp-inbox.dto';
import { InvoicePdfService } from './invoice-pdf.service';
import { WhatsAppService } from './whatsapp.service';
import type { MetaWebhookPayload } from './whatsapp.types';

type RawBodyRequest = Request & { rawBody?: Buffer };

@ApiTags('WhatsApp Webhook')
@Public()
@Controller('whatsapp/webhook')
export class WhatsAppWebhookController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get()
  @SkipThrottle()
  @RawResponse()
  @ApiOperation({ summary: 'Meta WhatsApp Cloud API webhook verification challenge' })
  @ApiQuery({
    name: 'hub.mode',
    required: true,
    type: String,
    example: 'subscribe',
    description: 'Meta webhook verification mode (must be "subscribe")',
  })
  @ApiQuery({
    name: 'hub.verify_token',
    required: true,
    schema: { type: 'string', format: 'password' },
    description: 'Sensitive webhook verification token matching configured WHATSAPP_VERIFY_TOKEN',
  })
  @ApiQuery({
    name: 'hub.challenge',
    required: true,
    type: String,
    example: '123456789',
    description: 'Challenge string echoed back in plain text when verification succeeds',
  })
  verify(
    @Query('hub.mode') mode: unknown,
    @Query('hub.verify_token') token: unknown,
    @Query('hub.challenge') challenge: unknown,
    @Res({ passthrough: true }) res: Response,
  ): string {
    const verifiedChallenge = this.whatsapp.verifyWebhook(mode, token, challenge);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return verifiedChallenge;
  }

  @Post()
  @SkipThrottle()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Meta WhatsApp Cloud API inbound message and status webhook',
    description:
      'Requires raw JSON request body and a valid X-Hub-Signature-256 HMAC-SHA256 header signed with WHATSAPP_APP_SECRET. Unsigned or empty requests return HTTP 401.',
  })
  @ApiHeader({
    name: 'x-hub-signature-256',
    required: true,
    description: 'HMAC-SHA256 signature of the exact raw request body formatted as sha256=<hex>',
  })
  @ApiBody({
    required: true,
    description: 'Meta WhatsApp Cloud API webhook notification payload',
    schema: {
      type: 'object',
      required: ['object', 'entry'],
      properties: {
        object: { type: 'string', example: 'whatsapp_business_account' },
        entry: { type: 'array', items: { type: 'object' } },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Webhook notification verified and processed' })
  @ApiResponse({ status: 401, description: 'Missing/invalid X-Hub-Signature-256 header or empty/tampered raw body' })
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
  constructor(
    private readonly whatsapp: WhatsAppService,
    private readonly invoicePdf: InvoicePdfService,
  ) {}

  @Get('sandbox-status')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'Inspect WhatsApp Cloud API sandbox/TEST MODE status without exposing credentials' })
  getSandboxStatus() {
    return this.whatsapp.getSandboxStatus();
  }

  @Get('controls')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'Get independent manual sending and Gemini auto-reply runtime controls and effective status' })
  getControls() {
    return this.whatsapp.getControls();
  }

  @Patch('controls')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'Update independent manual sending and Gemini auto-reply controls (audited)' })
  updateControls(@CurrentUser() user: AdminPrincipal, @Body() dto: WhatsAppControlsUpdateDto) {
    if (!user?.isSuperAdmin && !user?.roles?.includes('SUPER_ADMIN') && !user?.permissions?.includes('settings:update')) {
      throw new ForbiddenException('Insufficient permissions to update WhatsApp controls');
    }
    return this.whatsapp.updateControls(dto, user);
  }

  @Get('conversations')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'List paginated WhatsApp customer conversations with search, status, date, and unread filters' })
  listConversations(@Query() q: WhatsAppConversationQueryDto) {
    return this.whatsapp.listConversations(q);
  }

  @Get('conversations/:id')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'Get WhatsApp conversation summary and associated customer details' })
  getConversation(@Param('id', ParseUUIDPipe) id: string) {
    return this.whatsapp.getConversationDetail(id);
  }

  @Get('conversations/:id/messages')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'List paginated message history for a WhatsApp conversation' })
  listMessages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: WhatsAppMessageQueryDto,
  ) {
    return this.whatsapp.listConversationMessages(id, q);
  }

  @Patch('conversations/:id/read')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'Mark inbound messages in a WhatsApp conversation as read in the dashboard database' })
  markRead(@Param('id', ParseUUIDPipe) id: string) {
    return this.whatsapp.markConversationAsRead(id);
  }

  @Post('conversations/:id/ai-draft')
  @RequirePermissions('whatsapp:view')
  @ApiOperation({ summary: 'Generate an unsent Gemini AI draft reply for human review without sending or mutating orders/carts' })
  generateAiDraft(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WhatsAppAiDraftDto,
  ) {
    return this.whatsapp.generateConversationAiDraft(id, dto);
  }

  @Post('conversations/:id/send')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('whatsapp:send')
  @ApiOperation({ summary: 'Send a confirmed manual WhatsApp reply to the conversation customer' })
  sendManualMessage(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AdminPrincipal,
    @Body() dto: WhatsAppManualSendDto,
  ) {
    return this.whatsapp.sendManualMessage(id, dto, user);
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

  @Get('invoices/:orderId/pdf')
  @RequirePermissions('orders:view')
  @RawResponse()
  @ApiOperation({ summary: 'Download generated PDF wholesale invoice for an order' })
  async downloadInvoicePdf(@Param('orderId') orderId: string, @Res({ passthrough: true }) res: Response) {
    const { filename, buffer } = await this.invoicePdf.generatePdfBuffer(orderId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    return new StreamableFile(buffer);
  }

  @Post('invoices/:orderId/retry')
  @RequirePermissions('orders:view')
  @ApiOperation({ summary: 'Retry WhatsApp PDF invoice delivery to customer and configured admin WhatsApp number' })
  retryInvoiceDelivery(@Param('orderId') orderId: string) {
    return this.invoicePdf.generateAndDeliver(orderId);
  }
}
