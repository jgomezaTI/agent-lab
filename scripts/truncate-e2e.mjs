import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/api/package.json", import.meta.url));
const pg = require("pg");
const url = process.env.SEED_DATABASE_URL;
if (typeof url !== "string" || url.trim() === "") {
  console.error("ERROR: SEED_DATABASE_URL is required to truncate the e2e database");
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
const found = await client.query(
  `SELECT table_name
   FROM information_schema.tables
   WHERE table_type = 'BASE TABLE'
     AND table_schema = current_schema()
     AND table_name <> '_prisma_migrations'`,
);
const tables = found.rows.map((row) => `"${String(row.table_name).replace(/"/g, '""')}"`);
if (tables.length === 0) {
  console.log("no application tables to truncate");
} else {
  // audit_logs rejects TRUNCATE with a statement trigger (append-only). This test-only reset
  // disables it inside one transaction, so production databases keep the guard.
  const guard = await client.query(
    `SELECT 1 FROM pg_trigger WHERE tgname = 'audit_logs_no_truncate' AND tgrelid = to_regclass('audit_logs')`,
  );
  await client.query("BEGIN");
  if (guard.rowCount > 0) await client.query('ALTER TABLE "audit_logs" DISABLE TRIGGER "audit_logs_no_truncate"');
  await client.query(`TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
  if (guard.rowCount > 0) await client.query('ALTER TABLE "audit_logs" ENABLE TRIGGER "audit_logs_no_truncate"');
  await client.query("COMMIT");
  console.log(`truncated ${String(tables.length)} tables`);
}
await client.end();
