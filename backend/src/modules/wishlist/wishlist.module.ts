import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { ApiLang, CurrentUser, CustomerApi, ReqLang, type Lang } from '../../common/decorators';
import type { CustomerPrincipal } from '../../common/types/principal';
import { PrismaService } from '../../database/prisma.service';
import { PUBLIC_CARD_SELECT, ProductsPublicService, VISIBLE } from '../products/products-public.service';
import { ProductsModule } from '../products/products.module';

class WishlistDto {
  @ApiProperty() @IsUUID() productId: string;
}

@Injectable()
export class WishlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsPublicService,
  ) {}

  async list(customerId: string, lang: Lang) {
    const rows = await this.prisma.wishlistItem.findMany({
      where: { customerId, product: VISIBLE },
      orderBy: { createdAt: 'desc' },
      include: { product: { select: PUBLIC_CARD_SELECT } },
    });
    return rows.map((r) => ({ id: r.id, addedAt: r.createdAt, product: this.products.toCard(r.product, lang) }));
  }

  async add(customerId: string, productId: string, lang: Lang) {
    const p = await this.prisma.product.findFirst({ where: { id: productId, ...VISIBLE }, select: { id: true } });
    if (!p) throw new NotFoundException('Product is not available');
    await this.prisma.wishlistItem.upsert({
      where: { customerId_productId: { customerId, productId } },
      create: { customerId, productId },
      update: {},
    });
    return this.list(customerId, lang);
  }

  async remove(customerId: string, productId: string, lang: Lang) {
    await this.prisma.wishlistItem.deleteMany({ where: { customerId, productId } });
    return this.list(customerId, lang);
  }
}

@CustomerApi('Wishlist')
@ApiLang()
@Controller('wishlist')
class WishlistController {
  constructor(private readonly service: WishlistService) {}

  @Get()
  list(@CurrentUser() user: CustomerPrincipal, @ReqLang() lang: Lang) {
    return this.service.list(user.id, lang);
  }

  @Post()
  @HttpCode(200)
  add(@CurrentUser() user: CustomerPrincipal, @Body() dto: WishlistDto, @ReqLang() lang: Lang) {
    return this.service.add(user.id, dto.productId, lang);
  }

  @Delete(':productId')
  remove(@CurrentUser() user: CustomerPrincipal, @Param('productId', ParseUUIDPipe) productId: string, @ReqLang() lang: Lang) {
    return this.service.remove(user.id, productId, lang);
  }
}

@Module({ imports: [ProductsModule], controllers: [WishlistController], providers: [WishlistService] })
export class WishlistModule {}
