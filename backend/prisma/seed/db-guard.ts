import { existsSync } from 'fs';
import { resolve } from 'path';

/**
 * Loads backend/.env into process.env WITHOUT overriding variables already set in the shell.
 * Scripts must call this before checking the target: ts-node scripts do not load .env, and
 * Prisma only loads it later, inside `new PrismaClient()`, which is too late for the guard.
 */
export function loadBackendEnv(path = resolve(__dirname, '..', '..', '.env')): void {
  if (!existsSync(path)) return;
  if (typeof process.loadEnvFile === 'function') return process.loadEnvFile(path);
  // Node < 20.12: dotenv ships with @nestjs/config and also never overrides existing variables.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require('dotenv').config({ path });
}

/**
 * Safety check for scripts that WRITE to the database (seed, catalog backfill).
 *
 * Refuses to run when the target looks like production: a Neon branch whose name contains
 * "prod" (NEON_BRANCH, written by `neon env pull`) or NODE_ENV=production. Set
 * ALLOW_PRODUCTION_DB_WRITE=true only for a reviewed, backed-up production rollout.
 */
export function describeDatabaseTarget(url = process.env.DATABASE_URL ?? ''): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`; // never the user or password
  } catch {
    return '(DATABASE_URL not set or invalid)';
  }
}

export function looksLikeProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return /prod/i.test(env.NEON_BRANCH ?? '') || env.NODE_ENV === 'production';
}

export function assertWritableDatabase(action: string, env: NodeJS.ProcessEnv = process.env): void {
  const target = describeDatabaseTarget(env.DATABASE_URL);
  const branch = env.NEON_BRANCH ? ` (Neon branch "${env.NEON_BRANCH}")` : '';
  if (looksLikeProduction(env) && env.ALLOW_PRODUCTION_DB_WRITE !== 'true') {
    throw new Error(
      `Refusing to ${action}: the target ${target}${branch} looks like production. ` +
        'Point DATABASE_URL at a development branch (e.g. `neon checkout dev` then `neon env pull`), ' +
        'or set ALLOW_PRODUCTION_DB_WRITE=true for a reviewed, backed-up production rollout.',
    );
  }
  console.log(`→ ${action}: ${target}${branch}`);
}
