import { Module } from '@nestjs/common';
import { AdminCategoriesController, CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';

@Module({ controllers: [AdminCategoriesController, CategoriesController], providers: [CategoriesService], exports: [CategoriesService] })
export class CategoriesModule {}
