import { Module } from '@nestjs/common';
import { AdminBrandsController, BrandsController } from './brands.controller';
import { BrandsService } from './brands.service';

@Module({ controllers: [AdminBrandsController, BrandsController], providers: [BrandsService] })
export class BrandsModule {}
