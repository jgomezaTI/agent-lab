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
  // Append-only tables reject TRUNCATE with `<table>_no_truncate` statement triggers; the e2e reset
  // disables them inside its own transaction only.
  const guards = await client.query(
    `SELECT c.relname AS table_name, t.tgname AS trigger_name
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_no\\_truncate' AND c.relnamespace = current_schema()::regnamespace`,
  );
  const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;
  await client.query("BEGIN");
  for (const row of guards.rows) await client.query(`ALTER TABLE ${quote(row.table_name)} DISABLE TRIGGER ${quote(row.trigger_name)}`);
  await client.query(`TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
  for (const row of guards.rows) await client.query(`ALTER TABLE ${quote(row.table_name)} ENABLE TRIGGER ${quote(row.trigger_name)}`);
  await client.query("COMMIT");
  console.log(`truncated ${String(tables.length)} tables`);
}
await client.end();
