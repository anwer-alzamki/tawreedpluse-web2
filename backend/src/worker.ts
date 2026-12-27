import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/**
 * Dedicated background worker entrypoint for BullMQ jobs (mail.send, whatsapp.inbound)
 * when running with REDIS_URL outside serverless HTTP lambdas.
 */
async function bootstrapWorker() {
  const logger = new Logger('WorkerBootstrap');
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: false });
  app.enableShutdownHooks();
  logger.log('tawreedpluse.ye background worker is running (BullMQ consumers active).');
}

void bootstrapWorker();
