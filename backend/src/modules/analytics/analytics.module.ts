import { Module } from '@nestjs/common';
import { AnalyticsController, ReportsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({ controllers: [AnalyticsController, ReportsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
