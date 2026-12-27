import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage, ServerResponse } from 'http';
import { AppModule } from './app.module';
import { setupSwagger } from './config/swagger';
import { configureApp } from './main';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let cached: Promise<Handler> | undefined;

/** Builds the Nest app once per warm lambda instance; never calls listen(). */
function init(): Promise<Handler> {
  if (!cached) {
    cached = (async () => {
      const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false, rawBody: true });
      await configureApp(app);
      if (app.get(ConfigService).get<boolean>('swaggerEnabled')) setupSwagger(app);
      await app.init();
      return app.getHttpAdapter().getInstance() as Handler;
    })().catch((err) => {
      cached = undefined; // allow retry on next invocation
      throw err;
    });
  }
  return cached;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const server = await init();
  return server(req, res);
}
