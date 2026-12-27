import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { existsSync } from 'fs';
import { dirname, join, resolve } from 'path';

/**
 * Resolves the Swagger UI browser asset directory. Prefers `dist/swagger-ui`
 * (copied at build time and packaged inside Vercel's `dist/**` bundle) before
 * falling back to `swagger-ui-dist` for `ts-node` dev and Jest runs.
 */
export function resolveSwaggerUiAssetsDir(): string | undefined {
  const candidates = [resolve(__dirname, '..', 'swagger-ui'), resolve(process.cwd(), 'dist', 'swagger-ui')];
  try {
    candidates.push(dirname(require.resolve('swagger-ui-dist/package.json')));
  } catch {
    // Only compiled `dist/swagger-ui` may exist in trimmed deployments.
  }
  return candidates.find((dir) => existsSync(join(dir, 'swagger-ui-bundle.js')) && existsSync(join(dir, 'swagger-ui.css')));
}

export function setupSwagger(app: INestApplication) {
  const doc = new DocumentBuilder()
    .setTitle('tawreedpluse.ye API')
    .setDescription(
      [
        'REST API for the tawreedpluse.ye admin dashboard (`/admin/*`) and the Flutter mobile app.',
        '',
        '* Responses use the envelope `{ success, statusCode, message, data, meta? }`.',
        '* Money values are decimal strings (e.g. `"149.00"`).',
        '* Use the **admin** bearer scheme for `/admin/*` and the **customer** scheme for mobile endpoints.',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'admin')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'customer')
    .build();
  const document = SwaggerModule.createDocument(app, doc);
  const assetsDir = resolveSwaggerUiAssetsDir();
  if (assetsDir && 'useStaticAssets' in app && typeof app.useStaticAssets === 'function') {
    const expressApp = app as NestExpressApplication;
    // Register before SwaggerModule.setup so both `/api/docs/*` and the trailing-slash
    // `/api/docs/docs/*` paths resolve from the bundled assets (working around @nestjs/swagger
    // omitting `customSwaggerUiPath` on its trailing-slash static mount).
    expressApp.useStaticAssets(assetsDir, { prefix: '/api/docs', index: false, redirect: false, maxAge: '1d' });
    expressApp.useStaticAssets(assetsDir, { prefix: '/api/docs/docs', index: false, redirect: false, maxAge: '1d' });
  }
  SwaggerModule.setup('api/docs', app, document, {
    jsonDocumentUrl: 'api/docs-json',
    ...(assetsDir ? { customSwaggerUiPath: assetsDir } : {}),
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'none',
      tagsSorter: 'alpha',
      validatorUrl: null,
    },
  });
}
