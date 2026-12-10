import { PrismaPg } from "@prisma/adapter-pg";
import argon2 from "argon2";
import pg from "pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { migrationDatabaseUrl, seedDatabaseUrl } from "./database-url.js";
import { permissionCodes } from "./permission-catalog.js";

const ADMIN_EMAIL = "admin@agentlab.local";
const MIN_ADMIN_PASSWORD = 12;

function readSeedUrl(): string {
  try {
    return seedDatabaseUrl(process.env);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "SEED_DATABASE_URL is required";
    process.stderr.write(`ERROR: ${message}\n`);
    throw error;
  }
}

/** Local admin with every permission (including `plataforma:global`). Skipped without SEED_ADMIN_PASSWORD. */
async function seedAdmin(prisma: PrismaClient, password: string): Promise<void> {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const admin = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: { passwordHash, deletedAt: null },
    create: { email: ADMIN_EMAIL, passwordHash },
  });
  const permissions = await prisma.permission.findMany({ where: { code: { in: permissionCodes() } } });
  for (const permission of permissions) {
    await prisma.userPermission.upsert({
      where: { userId_permissionId: { userId: admin.id, permissionId: permission.id } },
      update: {},
      create: { userId: admin.id, permissionId: permission.id },
    });
  }
}

/** Upserts every manifest permission code into `permissions` (idempotent, never deletes). */
async function syncPermissions(prisma: PrismaClient): Promise<number> {
  const codes = permissionCodes();
  for (const code of codes) {
    await prisma.permission.upsert({ where: { code }, update: {}, create: { code } });
  }
  return codes.length;
}

/** `pnpm permissions:sync` runs `seed.ts --permissions-only` against DATABASE_URL (no admin, no fixtures). */
const isPermissionsOnly = process.argv.includes("--permissions-only");
const url = isPermissionsOnly ? migrationDatabaseUrl(process.env) : readSeedUrl();
const prisma = new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString: url })) });
const count = await syncPermissions(prisma);
if (isPermissionsOnly) {
  process.stdout.write(`permissions:sync ok (${String(count)} codes)\n`);
  await prisma.$disconnect();
  process.exit(0);
}
const adminPassword = process.env["SEED_ADMIN_PASSWORD"] ?? "";
if (adminPassword.length >= MIN_ADMIN_PASSWORD) {
  await seedAdmin(prisma, adminPassword);
  process.stdout.write(`seed ok (${String(count)} permissions, admin ${ADMIN_EMAIL})\n`);
} else {
  process.stdout.write(`seed ok (${String(count)} permissions; admin skipped: set SEED_ADMIN_PASSWORD >= 12 chars)\n`);
}
await prisma.$disconnect();
