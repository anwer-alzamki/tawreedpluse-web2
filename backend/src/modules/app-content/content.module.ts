import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module';
import {
  AdminBannersController,
  AdminCampaignsController,
  AdminFaqsController,
  AdminHomeSectionsController,
  AdminSettingsController,
  AppContentController,
} from './content.controller';
import { ContentService } from './content.service';

@Module({
  imports: [ProductsModule],
  controllers: [AdminBannersController, AdminHomeSectionsController, AdminFaqsController, AdminCampaignsController, AdminSettingsController, AppContentController],
  providers: [ContentService],
})
export class ContentModule {}
