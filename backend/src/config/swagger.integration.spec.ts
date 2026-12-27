import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import request from 'supertest';
import { setupSwagger } from './swagger';

@Controller('health')
class SwaggerTestHealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}

@Module({ controllers: [SwaggerTestHealthController] })
class SwaggerIntegrationAppModule {}

describe('Swagger HTTP docs (integration)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(SwaggerIntegrationAppModule, { logger: false });
    app.use(
      helmet({
        crossOriginResourcePolicy: { policy: 'cross-origin' },
        contentSecurityPolicy: { directives: { upgradeInsecureRequests: [] } },
      }),
    );
    app.setGlobalPrefix('api/v1');
    setupSwagger(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('serves /api/docs HTML, /api/docs/ trailing slash, assets, init JS, and /api/docs-json', async () => {
    const server = app.getHttpServer();

    const html = await request(server).get('/api/docs').expect(200);
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.text).toContain('./docs/swagger-ui.css');
    expect(html.text).toContain('./docs/swagger-ui-bundle.js');
    expect(html.text).toContain('./docs/swagger-ui-standalone-preset.js');
    expect(html.text).toContain('./docs/swagger-ui-init.js');

    await request(server).get('/api/docs/').expect(200);

    for (const prefix of ['/api/docs', '/api/docs/docs']) {
      const css = await request(server).get(`${prefix}/swagger-ui.css`).expect(200);
      expect(css.headers['content-type']).toContain('text/css');

      const bundle = await request(server).get(`${prefix}/swagger-ui-bundle.js`).expect(200);
      expect(bundle.headers['content-type']).toContain('javascript');

      const preset = await request(server).get(`${prefix}/swagger-ui-standalone-preset.js`).expect(200);
      expect(preset.headers['content-type']).toContain('javascript');

      const initJs = await request(server).get(`${prefix}/swagger-ui-init.js`).expect(200);
      expect(initJs.headers['content-type']).toContain('javascript');
      expect(initJs.text).toContain('"validatorUrl": null');
    }

    const fav = await request(server).get('/api/docs/favicon-32x32.png').expect(200);
    expect(fav.headers['content-type']).toContain('image/png');

    const json = await request(server).get('/api/docs-json').expect(200);
    expect(json.body.openapi).toBe('3.0.0');
    expect(json.body.info.title).toBe('tawreedpluse.ye API');
    expect(json.body.paths).toHaveProperty('/api/v1/health');
  });
});

