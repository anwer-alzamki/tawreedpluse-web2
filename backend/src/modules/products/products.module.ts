import { Module } from '@nestjs/common';
import { ProductImagesService } from './product-images.service';
import { AdminProductsController, ProductsController } from './products.controller';
import { ProductsPublicService } from './products-public.service';
import { ProductsTransferService } from './products-transfer.service';
import { ProductsService } from './products.service';

@Module({
  controllers: [AdminProductsController, ProductsController],
  providers: [ProductsService, ProductImagesService, ProductsTransferService, ProductsPublicService],
  exports: [ProductsService, ProductsPublicService],
})
export class ProductsModule {}
