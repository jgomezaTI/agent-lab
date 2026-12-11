import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, testPrisma, type Session } from "./support/harness.e2e.js";

const API_V1_CLIENTS = "/api/v1/clients";
const API_V1_REPOSITORIES = "/api/v1/repositories";
const API_V1_PRODUCTS = "/api/v1/products";

describe("AC-02 clients, products and repositories", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let customerId = "";
  let productId = "";

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@clients.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp();
    admin = await login(app, "admin@clients.test");
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("AC-02 creates a client and a product that persist with deletedAt = null", async () => {
    const customer = await admin.post(API_V1_CLIENTS, { slug: "enaex", displayName: "Enaex" });
    expect(customer.status).toBe(201);
    customerId = customer.body.id;
    const product = await admin.post(API_V1_PRODUCTS, {
      customerId,
      slug: "enaex-lms",
      displayName: "LMS Enaex",
      stackType: "moodle5-portal",
    });
    expect(product.status).toBe(201);
    productId = product.body.id;
    const stored = await prisma.customer.findUnique({ where: { id: customerId } });
    expect(stored?.deletedAt).toBeNull();
  });

  it("AC-02 links mcp_server and product_app repositories with master/testing branches", async () => {
    for (const [repoRole, name] of [["mcp_server", "mcp"], ["product_app", "app"]] as const) {
      const res = await admin.post(API_V1_REPOSITORIES, {
        customerId,
        productId,
        repoRole,
        gitUrl: `https://github.com/mas/${name}.git`,
        productionBranch: "master",
        integrationBranch: "testing",
        forbiddenPaths: ["config/secrets"],
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ repoRole, productionBranch: "master", integrationBranch: "testing", deletedAt: null });
    }
    expect(await prisma.repository.count({ where: { customerId, deletedAt: null } })).toBe(2);
  });

  it("AC-02 rejects identical production and integration branches with 422", async () => {
    const res = await admin.post(API_V1_REPOSITORIES, {
      customerId,
      productId,
      repoRole: "product_app",
      gitUrl: "https://github.com/mas/same.git",
      productionBranch: "master",
      integrationBranch: "master",
      forbiddenPaths: ["config"],
    });
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([expect.objectContaining({ path: "integrationBranch", message: "repos.validation.sameBranch" })]);
    const repoId = (await prisma.repository.findFirstOrThrow({ where: { customerId } })).id;
    const patch = await admin.patch(`/api/v1/repositories/${repoId}`, { integrationBranch: "master" });
    expect(patch.status).toBe(422);
  });

  it("AC-02 rejects non-https or credentialed git URLs and empty forbiddenPaths", async () => {
    const base = { customerId, productId, repoRole: "product_app", forbiddenPaths: ["x"] };
    expect((await admin.post(API_V1_REPOSITORIES, { ...base, gitUrl: "git@github.com:mas/a.git" })).status).toBe(422);
    expect((await admin.post(API_V1_REPOSITORIES, { ...base, gitUrl: "https://user:pw@github.com/mas/a.git" })).status).toBe(422);
    expect((await admin.post(API_V1_REPOSITORIES, { ...base, gitUrl: "https://github.com/mas/b.git", forbiddenPaths: [] })).status).toBe(422);
  });

  it("N2 rejects git URLs that git and the WHATWG parser read differently", async () => {
    const base = { customerId, productId, repoRole: "product_app", forbiddenPaths: ["x"] };
    for (const gitUrl of ["https://github.com\\@evil.test/x.git", "https://token@github.com/x.git", "https://github.com/a b.git", "https://github.com/a\tb.git"]) {
      expect((await admin.post(API_V1_REPOSITORIES, { ...base, gitUrl })).status, gitUrl).toBe(422);
    }
  });

  it("AC-02 lists with server-side pagination and sorting", async () => {
    for (const slug of ["habitat", "banco-internacional", "carozzi"]) {
      await admin.post(API_V1_CLIENTS, { slug, displayName: slug });
    }
    const page1 = await admin.get("/api/v1/clients?page=1&pageSize=2&sort=slug&order=asc");
    expect(page1.status).toBe(200);
    expect(page1.body).toMatchObject({ page: 1, pageSize: 2, total: 4 });
    expect(page1.body.items.map((item) => item.slug)).toEqual(["banco-internacional", "carozzi"]);
    const page2 = await admin.get("/api/v1/clients?page=2&pageSize=2&sort=slug&order=asc");
    expect(page2.body.items.map((item) => item.slug)).toEqual(["enaex", "habitat"]);
    const repos = await admin.get(`/api/v1/repositories?customerId=${customerId}&repoRole=mcp_server`);
    expect(repos.body.total).toBe(1);
    expect((await admin.get("/api/v1/clients?pageSize=500")).status).toBe(422);
  });

  it("AC-02 soft-deletes and restores, and a duplicate active slug is a 409", async () => {
    const created = await admin.post(API_V1_CLIENTS, { slug: "temporal", displayName: "Temporal" });
    const id = created.body.id;
    expect((await admin.post(API_V1_CLIENTS, { slug: "temporal", displayName: "Otra" })).status).toBe(409);
    const removed = await admin.delete(`/api/v1/clients/${id}`);
    expect(removed.status).toBe(200);
    expect(removed.body.deletedAt).not.toBeNull();
    const list = await admin.get("/api/v1/clients?q=temporal");
    expect(list.body.total).toBe(0);
    expect((await admin.get("/api/v1/clients?q=temporal&includeDeleted=true")).body.total).toBe(1);
    const restored = await admin.post(`/api/v1/clients/${id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.deletedAt).toBeNull();
  });

  it("AC-02 updates a client and audits the changed fields", async () => {
    const res = await admin.patch(`/api/v1/clients/${customerId}`, { displayName: "Enaex S.A." });
    expect(res.status).toBe(200);
    const row = await prisma.auditLog.findFirst({ where: { action: "clients.customer_updated", entityId: customerId } });
    expect(row?.metadata).toMatchObject({ changedFields: "displayName" });
    expect(row?.customerId).toBe(customerId);
  });

  it("AC-02 updates, soft-deletes and restores a product, each with its audit row", async () => {
    const created = await admin.post(API_V1_PRODUCTS, { customerId, slug: "enaex-portal", displayName: "Portal", stackType: "moodle5-portal" });
    const id = created.body.id;
    const updated = await admin.patch(`/api/v1/products/${id}`, { displayName: "Portal Enaex" });
    expect(updated.status).toBe(200);
    expect(updated.body.displayName).toBe("Portal Enaex");
    const removed = await admin.delete(`/api/v1/products/${id}`);
    expect(removed.body.deletedAt).not.toBeNull();
    expect((await admin.get(`/api/v1/products?customerId=${customerId}`)).body.items.map((item: { id: string }) => item.id)).not.toContain(id);
    expect((await admin.patch(`/api/v1/products/${id}`, { displayName: "X" })).status).toBe(404);
    const withDeleted = await admin.get(`/api/v1/products?customerId=${customerId}&includeDeleted=true`);
    expect(withDeleted.body.items.map((item: { id: string }) => item.id)).toContain(id);
    const restored = await admin.post(`/api/v1/products/${id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.deletedAt).toBeNull();
    const actions = (await prisma.auditLog.findMany({ where: { entityId: id, result: "success" }, orderBy: { at: "asc" } })).map((row) => row.action);
    expect(actions).toEqual(["clients.product_created", "clients.product_updated", "clients.product_deleted", "clients.product_restored"]);
  });

  it("AC-03 includeDeleted without the restore permission is a 403", async () => {
    await createUser(prisma, { email: "viewer@clients.test", permissions: ["clients:ver", "productos:ver", "repositorios:ver"], customerIds: [customerId] });
    const viewer = await login(app, "viewer@clients.test");
    for (const path of [API_V1_CLIENTS, API_V1_PRODUCTS, API_V1_REPOSITORIES]) {
      expect((await viewer.get(`${path}?includeDeleted=true`)).status, path).toBe(403);
      expect((await viewer.get(path)).status, path).toBe(200);
    }
  });

  it("AC-06 a mutation whose audit row cannot be written is rolled back", async () => {
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION e2e_reject_audit() RETURNS trigger AS $$ BEGIN
         IF NEW.action = 'clients.customer_updated' THEN RAISE EXCEPTION 'audit store down'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`,
    );
    await prisma.$executeRawUnsafe(`CREATE TRIGGER e2e_reject_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION e2e_reject_audit()`);
    try {
      const res = await admin.patch(`/api/v1/clients/${customerId}`, { displayName: "No debe quedar" });
      expect(res.status).toBe(500);
      expect((await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).displayName).not.toBe("No debe quedar");
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER e2e_reject_audit ON audit_logs`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION e2e_reject_audit()`);
    }
  });
});
