import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ALL_PERMISSIONS, SYSTEM_ROLES } from '../../src/modules/permissions/permission.catalog';

/** Idempotent: syncs the permission catalogue and system roles, creates the first super admin. */
export async function seedRbac(prisma: PrismaClient) {
  for (const p of ALL_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { slug: p.slug },
      update: { module: p.module, action: p.action },
      create: { ...p, description: `${p.action} ${p.module}` },
    });
  }
  // Remove permissions no longer in the catalogue.
  await prisma.permission.deleteMany({ where: { slug: { notIn: ALL_PERMISSIONS.map((p) => p.slug) } } });
  const perms = await prisma.permission.findMany();
  const idBySlug = new Map(perms.map((p) => [p.slug, p.id]));

  for (const r of SYSTEM_ROLES) {
    const existing = await prisma.role.findUnique({ where: { name: r.name } });
    const role = await prisma.role.upsert({
      where: { name: r.name },
      update: { description: r.description, isSystem: true },
      create: { name: r.name, description: r.description, isSystem: true },
    });
    // Default permissions only on first creation — later edits in the dashboard are preserved.
    if (!existing && r.permissions !== '*') {
      await prisma.rolePermission.createMany({
        data: r.permissions.map((slug) => ({ roleId: role.id, permissionId: idBySlug.get(slug)! })),
        skipDuplicates: true,
      });
    }
  }

  const email = (process.env.SEED_ADMIN_EMAIL ?? 'admin@tawreedpluse.ye').toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) throw new Error('SEED_ADMIN_PASSWORD must be set');
  const superRole = await prisma.role.findUniqueOrThrow({ where: { name: 'SUPER_ADMIN' } });
  const admin = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      fullName: 'Tawreed Plus Super Admin',
      phone: '+967700000001',
      passwordHash: await bcrypt.hash(password, Number(process.env.BCRYPT_ROUNDS ?? 12)),
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: superRole.id } },
    update: {},
    create: { userId: admin.id, roleId: superRole.id },
  });
  console.log(`✔ RBAC: ${perms.length} permissions, ${SYSTEM_ROLES.length} roles, super admin ${email}`);
  return admin;
}
