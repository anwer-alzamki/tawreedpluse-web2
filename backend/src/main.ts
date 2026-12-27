import { Logger, RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { IncomingMessage } from 'http';
import { resolve } from 'path';
import { AppModule } from './app.module';
import { createValidationPipe } from './common/pipes/validation.pipe';
import { setupSwagger } from './config/swagger';

export async function configureApp(app: NestExpressApplication) {
  const config = app.get(ConfigService);
  app.set('trust proxy', 1);
  const isProd = config.get<string>('nodeEnv') === 'production';
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      // Over plain HTTP (local dev, LAN IP), `upgrade-insecure-requests` makes the browser
      // rewrite Swagger UI's JS/CSS to https://, which fails and leaves /api/docs blank.
      contentSecurityPolicy: {
        directives: { upgradeInsecureRequests: isProd ? [] : null },
      },
      hsts: isProd,
    }),
  );
  app.use(cookieParser());
  app.enableCors({
    origin: config.get<string[]>('corsOrigins'),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept-Language'],
    exposedHeaders: ['Content-Disposition'],
    maxAge: 600,
  });
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'uploads/:folder/:period/:filename', method: RequestMethod.GET }],
  });
  app.useGlobalPipes(createValidationPipe());
  app.useBodyParser('json', {
    limit: '1mb',
    verify: (req: IncomingMessage & { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
      req.rawBody = buf;
    },
  });
  // Bundled catalog artwork (backend/public/images), e.g. /images/products/lipstick/lipstick-01.svg
  app.useStaticAssets(resolve(__dirname, '..', 'public', 'images'), {
    prefix: '/images/',
    maxAge: '7d',
    index: false,
    dotfiles: 'deny',
  });
  if (config.get('storage.driver') === 'local') {
    app.useStaticAssets(resolve(config.get<string>('storage.localDir')!), {
      prefix: '/uploads/',
      maxAge: '30d',
      index: false,
      dotfiles: 'deny',
    });
  }
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false, rawBody: true });
  await configureApp(app);
  const config = app.get(ConfigService);
  if (config.get<boolean>('swaggerEnabled')) setupSwagger(app);
  const port = config.get<number>('port')!;
  await app.listen(port, '0.0.0.0');
  Logger.log(`tawreedpluse.ye API listening on http://localhost:${port}/api/v1 (docs: /api/docs)`, 'Bootstrap');
}

if (require.main === module) {
  void bootstrap();
}
