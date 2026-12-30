import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ApiLang, CurrentUser, CustomerApi, Public, ReqLang, type Lang } from '../../common/decorators';
import type { CustomerPrincipal } from '../../common/types/principal';
import { AccessControlService } from '../auth/access-control.service';
import { JWT_AUDIENCE } from '../../common/types/principal';
import {
  StorefrontCartAddDto,
  StorefrontCartUpdateDto,
  StorefrontChatDto,
  StorefrontOrderConfirmDto,
  StorefrontOrderQuoteDto,
} from './storefront.dto';
import { StorefrontService } from './storefront.service';

@ApiTags('Storefront')
@ApiLang()
@Controller('storefront')
export class StorefrontController {
  constructor(
    private readonly storefront: StorefrontService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly access: AccessControlService,
  ) {}

  private async tryResolveCustomer(req: Request): Promise<CustomerPrincipal | null> {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return null;
    const token = auth.slice(7).trim();
    if (!token) return null;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; typ: string }>(token, {
        secret: this.config.get<string>('jwt.accessSecret'),
        audience: JWT_AUDIENCE.customer,
      });
      if (payload?.typ !== 'customer' || !payload?.sub) return null;
      return await this.access.loadCustomer(payload.sub);
    } catch {
      return null;
    }
  }

  @Public()
  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send a conversational message to the Tawreed Plus storefront assistant' })
  async chat(@Req() req: Request, @Body() dto: StorefrontChatDto) {
    const customer = await this.tryResolveCustomer(req);
    return this.storefront.chat(customer?.id ?? null, customer?.fullName ?? null, dto);
  }

  @Public()
  @Get('conversations/:id')
  @ApiOperation({ summary: 'Load a website storefront conversation (owner-verified)' })
  async getConversation(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('guestSessionId') guestSessionId?: string,
  ) {
    const customer = await this.tryResolveCustomer(req);
    const { ownerKey } = this.storefront.resolveOwnerKey(customer?.id ?? null, guestSessionId);
    return this.storefront.getConversation(ownerKey, id, customer?.id ?? null);
  }

  @Public()
  @Get('products/:id')
  @ApiOperation({ summary: 'Get verified product details for storefront inline product modal/sheet' })
  async getProduct(
    @Req() req: Request,
    @Param('id') id: string,
    @ReqLang() lang: Lang,
    @Query('conversationId') conversationId?: string,
    @Query('guestSessionId') guestSessionId?: string,
  ) {
    const customer = await this.tryResolveCustomer(req);
    return this.storefront.getProductDetail(id, lang, customer?.id ?? null, conversationId, guestSessionId);
  }

  @CustomerApi('Storefront')
  @Get('cart')
  @ApiOperation({ summary: 'Get authoritative order summary for the authenticated customer' })
  getCart(@CurrentUser() user: CustomerPrincipal, @ReqLang() lang: Lang, @Query('conversationId') conversationId?: string) {
    return this.storefront.getCartSummary(user.id, lang, conversationId);
  }

  @CustomerApi('Storefront')
  @Post('cart/items')
  @ApiOperation({ summary: 'Add a product to the authenticated customer order and recalculate totals' })
  addToCart(@CurrentUser() user: CustomerPrincipal, @Body() dto: StorefrontCartAddDto, @ReqLang() lang: Lang) {
    return this.storefront.addToCart(user.id, dto, lang);
  }

  @CustomerApi('Storefront')
  @Put('cart/items/:id')
  @ApiOperation({ summary: 'Update an order item quantity and recalculate totals' })
  updateCartItem(
    @CurrentUser() user: CustomerPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StorefrontCartUpdateDto,
    @ReqLang() lang: Lang,
  ) {
    return this.storefront.updateCartItem(user.id, id, dto, lang);
  }

  @CustomerApi('Storefront')
  @Delete('cart/items/:id')
  @ApiOperation({ summary: 'Remove an item from the order and recalculate totals' })
  removeCartItem(
    @CurrentUser() user: CustomerPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @ReqLang() lang: Lang,
    @Query('conversationId') conversationId?: string,
  ) {
    return this.storefront.removeCartItem(user.id, id, lang, conversationId);
  }

  @CustomerApi('Storefront')
  @Post('orders/quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate verified delivery fee, totals, and confirmation quoteHash' })
  quoteOrder(@CurrentUser() user: CustomerPrincipal, @Body() dto: StorefrontOrderQuoteDto, @ReqLang() lang: Lang) {
    return this.storefront.quoteOrder(user.id, dto, lang);
  }

  @CustomerApi('Storefront')
  @Post('orders/confirm')
  @ApiOperation({ summary: 'Explicitly confirm a quoted order and create it idempotently' })
  confirmOrder(@CurrentUser() user: CustomerPrincipal, @Body() dto: StorefrontOrderConfirmDto, @ReqLang() lang: Lang) {
    return this.storefront.confirmOrder(user.id, dto, lang);
  }

  @CustomerApi('Storefront')
  @Get('orders')
  @ApiOperation({ summary: 'List recent orders for the authenticated customer' })
  listOrders(@CurrentUser() user: CustomerPrincipal) {
    return this.storefront.listOrders(user.id);
  }

  @CustomerApi('Storefront')
  @Get('orders/:id')
  @ApiOperation({ summary: 'Get order status and details for the authenticated customer' })
  getOrder(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.storefront.getOrder(user.id, id);
  }
}
