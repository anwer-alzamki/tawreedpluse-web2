import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiLang, CurrentUser, CustomerApi, ReqLang, type Lang } from '../../common/decorators';
import type { CustomerPrincipal } from '../../common/types/principal';
import { CartService } from './cart.service';
import { AddCartItemDto, UpdateCartItemDto } from './dto/cart.dto';

@CustomerApi('Cart')
@ApiLang()
@Controller('cart')
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  get(@CurrentUser() user: CustomerPrincipal, @ReqLang() lang: Lang) {
    return this.cart.get(user.id, lang);
  }

  @Post('items')
  add(@CurrentUser() user: CustomerPrincipal, @Body() dto: AddCartItemDto, @ReqLang() lang: Lang) {
    return this.cart.add(user.id, dto.productId, dto.variantId, dto.quantity, lang);
  }

  @Put('items/:id')
  update(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCartItemDto, @ReqLang() lang: Lang) {
    return this.cart.update(user.id, id, dto.quantity, lang);
  }

  @Delete('items/:id')
  remove(@CurrentUser() user: CustomerPrincipal, @Param('id', ParseUUIDPipe) id: string, @ReqLang() lang: Lang) {
    return this.cart.remove(user.id, id, lang);
  }

  @Delete()
  clear(@CurrentUser() user: CustomerPrincipal) {
    return this.cart.clear(user.id);
  }
}
