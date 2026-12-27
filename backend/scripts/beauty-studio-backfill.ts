/**
 * Beauty Studio catalog backfill: sets productType / virtualTryOnType / finish / texture (and
 * enables try-on where shade colours exist) on existing products, matched by SKU.
 *
 *   npm run beauty:backfill            # dry run: prints what would change, writes nothing
 *   npm run beauty:backfill -- --apply # writes (refused on a production-looking target)
 *
 * Fill-blanks only; prices, stock, categories, variants and images are never touched.
 * Requires the 20261107120000_beauty_studio migration on the target database.
 */
import { PrismaClient } from '@prisma/client';
import { seedBeautyStudio } from '../prisma/seed/beauty-studio';
import { assertWritableDatabase, describeDatabaseTarget, loadBackendEnv } from '../prisma/seed/db-guard';
import { withConnectTimeout } from '../src/database/database-url';

async function main() {
  loadBackendEnv();
  const apply = process.argv.includes('--apply');
  if (apply) assertWritableDatabase('apply the Beauty Studio catalog backfill');
  else console.log(`→ Dry run (read-only) against ${describeDatabaseTarget()}. Pass --apply to write.`);

  const prisma = new PrismaClient({ datasourceUrl: withConnectTimeout(process.env.DATABASE_URL) });
  try {
    const report = await seedBeautyStudio(prisma, { dryRun: !apply });
    for (const c of report.changes) console.log(`  ${c.sku}: ${JSON.stringify(c.fields)}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
