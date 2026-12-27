import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache/cache.service';
import { MailService } from './mail/mail.service';
import { PushService } from './push/push.service';
import { QueueService } from './queue/queue.service';
import { StorageService } from './storage/storage.service';

@Global()
@Module({
  providers: [CacheService, QueueService, StorageService, MailService, PushService],
  exports: [CacheService, QueueService, StorageService, MailService, PushService],
})
export class InfrastructureModule {}
