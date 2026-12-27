#!/usr/bin/env node
/**
 * Copies the browser assets required by Swagger UI into `dist/swagger-ui` so
 * serverless deployments (e.g. Vercel, which packages `dist/**` via `includeFiles`
 * and does not trace static files inside `node_modules/swagger-ui-dist`) serve
 * `/api/docs` CSS/JS/favicons reliably.
 */
const fs = require('fs');
const path = require('path');

const ASSETS = [
  'swagger-ui.css',
  'swagger-ui-bundle.js',
  'swagger-ui-standalone-preset.js',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'oauth2-redirect.html',
];

const sourceDir = path.dirname(require.resolve('swagger-ui-dist/package.json'));
const targetDir = path.resolve(__dirname, '..', 'dist', 'swagger-ui');

fs.mkdirSync(targetDir, { recursive: true });

for (const file of ASSETS) {
  const src = path.join(sourceDir, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing Swagger UI asset: ${src}`);
  }
  fs.copyFileSync(src, path.join(targetDir, file));
}

