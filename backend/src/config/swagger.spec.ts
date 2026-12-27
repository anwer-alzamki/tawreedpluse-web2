import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { resolveSwaggerUiAssetsDir, setupSwagger } from './swagger';

@Controller('health')
class TestHealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}

@Module({ controllers: [TestHealthController] })
class TestSwaggerModule {}

describe('Swagger configuration', () => {
  it('resolves bundled Swagger UI browser assets', () => {
    const dir = resolveSwaggerUiAssetsDir();
    expect(dir).toBeDefined();
    expect(existsSync(join(dir!, 'swagger-ui-bundle.js'))).toBe(true);
    expect(existsSync(join(dir!, 'swagger-ui.css'))).toBe(true);
  });

  it('prefers dist/swagger-ui when compiled assets are present', () => {
    const distSwaggerDir = resolve(process.cwd(), 'dist', 'swagger-ui');
    const createdDir = !existsSync(distSwaggerDir);
    const createdBundle = !existsSync(join(distSwaggerDir, 'swagger-ui-bundle.js'));
    const createdCss = !existsSync(join(distSwaggerDir, 'swagger-ui.css'));
    try {
      mkdirSync(distSwaggerDir, { recursive: true });
      if (createdBundle) writeFileSync(join(distSwaggerDir, 'swagger-ui-bundle.js'), '// test');
      if (createdCss) writeFileSync(join(distSwaggerDir, 'swagger-ui.css'), '/* test */');

      expect(resolveSwaggerUiAssetsDir()).toBe(distSwaggerDir);
    } finally {
      if (createdBundle && existsSync(join(distSwaggerDir, 'swagger-ui-bundle.js'))) {
        rmSync(join(distSwaggerDir, 'swagger-ui-bundle.js'));
      }
      if (createdCss && existsSync(join(distSwaggerDir, 'swagger-ui.css'))) {
        rmSync(join(distSwaggerDir, 'swagger-ui.css'));
      }
      if (createdDir && existsSync(distSwaggerDir)) {
        rmSync(distSwaggerDir, { recursive: true, force: true });
      }
    }
  });

  it('mounts static Swagger UI asset handlers and routes on /api/docs and /api/docs/docs', async () => {
    const app = await NestFactory.create<NestExpressApplication>(TestSwaggerModule, { logger: false });
    const adapter = app.getHttpAdapter();
    const useStaticSpy = jest.spyOn(adapter, 'useStaticAssets');
    try {
      app.setGlobalPrefix('api/v1');
      setupSwagger(app);
      await app.init();

      expect(useStaticSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ prefix: '/api/docs', index: false, redirect: false }),
      );
      expect(useStaticSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ prefix: '/api/docs/docs', index: false, redirect: false }),
      );

      const stack = adapter.getInstance()._router.stack as Array<{ route?: { path: string }; name: string }>;
      const routes = stack.filter((l) => l.route).map((l) => l.route!.path);
      expect(routes).toEqual(
        expect.arrayContaining([
          '/api/docs',
          '/api/docs/',
          '/api/docs/swagger-ui-init.js',
          '/api/docs/docs/swagger-ui-init.js',
          '/api/docs-json',
        ]),
      );
    } finally {
      useStaticSpy.mockRestore();
      await app.close();
    }
  });
});

