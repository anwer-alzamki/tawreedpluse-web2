import { PrismaClient } from '@prisma/client';
import { withConnectTimeout } from '../../src/database/database-url';
import { seedBeautyStudio } from './beauty-studio';
import { seedCatalog } from './catalog';
import { assertWritableDatabase, loadBackendEnv } from './db-guard';
import { seedRbac } from './rbac';
import { seedReferenceData } from './reference-data';

async function main() {
  loadBackendEnv();
  assertWritableDatabase('seed the database');
  // Generous transaction timeout: each product is created in one interactive transaction,
  // which needs ~10 round-trips and exceeds Prisma's 5s default against a remote database.
  const prisma = new PrismaClient({
    datasourceUrl: withConnectTimeout(process.env.DATABASE_URL),
    transactionOptions: { maxWait: 10_000, timeout: 30_000 },
  });
  try {
    await seedRbac(prisma);
    await seedReferenceData(prisma);
    // Legacy SHELY beauty catalog is excluded from Tawreed Plus seeding by default.
    if (process.env.SEED_LEGACY_SHELY_CATALOG === 'true') {
      await seedCatalog(prisma);
      await seedBeautyStudio(prisma); // fill-blanks only; never overwrites dashboard edits
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
