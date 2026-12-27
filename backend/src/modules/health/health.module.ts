import { Controller, Get, Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { CacheService } from '../../common/cache/cache.service';
import { Public } from '../../common/decorators';
import { QueueService } from '../../common/queue/queue.service';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../database/prisma.service';

@ApiTags('Health')
@SkipThrottle()
@Controller('health')
class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly queue: QueueService,
    private readonly storage: StorageService,
  ) {}

  @Public()
  @Get()
  async check() {
    const started = Date.now();
    await this.prisma.$queryRaw`SELECT 1`;
    return {
      status: 'ok',
      version: '2d96b90-ai-fallback',
      database: 'up',
      dbLatencyMs: Date.now() - started,
      cache: this.cache.driver,
      queue: this.queue.driver,
      storage: this.storage.driver,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
