import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, testPrisma, type Session } from "./support/harness.e2e.js";

const API_V1_CLIENTS = "/api/v1/clients";
const API_V1_REPOSITORIES = "/api/v1/repositories";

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
    const product = await admin.post("/api/v1/products", {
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
});
