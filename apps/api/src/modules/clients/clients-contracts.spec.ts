import {
  CLIENT_MESSAGES,
  customerCreateSchema,
  customerMcpConfigUpdateSchema,
  customerResponseSchema,
  isValidTemplateRepo,
  mcpGithubOwnerSchema,
  productResponseSchema,
} from "@agentlab/contracts/clients";
import { describe, expect, it } from "vitest";

const UUID = "11111111-1111-4111-8111-111111111111";
const SECRET_ID = "22222222-2222-4222-8222-222222222222";
const REPO_ID = "33333333-3333-4333-8333-333333333333";
const OWNER = "mas-consultores";

describe("024 AC-01 customerCreateSchema MCP defaults", () => {
  it("024 AC-01 defaults MCP branches and leaves nullable fields omitted when minimal fields are provided", () => {
    const parsed = customerCreateSchema.parse({ slug: "enaex", displayName: "Enaex" });
    expect(parsed).toEqual({
      slug: "enaex",
      displayName: "Enaex",
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "testing",
    });
  });

  it("024 AC-01 accepts valid optional GitHub owner, template repo, and distinct branches", () => {
    const parsed = customerCreateSchema.parse({
      slug: "enaex",
      displayName: "Enaex",
      mcpGithubOwner: OWNER,
      mcpTemplateRepo: "mas-consultores/mcp-starter.v1",
      mcpProductionBranch: "main",
      mcpIntegrationBranch: "staging",
    });
    expect(parsed.mcpGithubOwner).toBe(OWNER);
    expect(parsed.mcpTemplateRepo).toBe("mas-consultores/mcp-starter.v1");
  });
});

describe("024 AC-02 and 024 AC-03 customerMcpConfigUpdateSchema validation", () => {
  it("024 AC-02 allows updating or clearing nullable MCP fields to null", () => {
    const updated = customerMcpConfigUpdateSchema.parse({
      mcpGithubOwner: "enaex-org",
      mcpTemplateRepo: "enaex-org/mcp-template",
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "testing",
      mcpSecretRefId: SECRET_ID,
    });
    expect(updated.mcpSecretRefId).toBe(SECRET_ID);

    const cleared = customerMcpConfigUpdateSchema.parse({
      mcpGithubOwner: null,
      mcpTemplateRepo: null,
      mcpSecretRefId: null,
    });
    expect(cleared).toEqual({ mcpGithubOwner: null, mcpTemplateRepo: null, mcpSecretRefId: null });
  });

  it("024 AC-03 rejects invalid GitHub owners, URL/traversal templates, and identical branches", () => {
    expect(mcpGithubOwnerSchema.safeParse("-bad-owner").success).toBe(false);
    expect(mcpGithubOwnerSchema.safeParse("bad--owner").success).toBe(false);
    expect(mcpGithubOwnerSchema.safeParse("good-owner-1").success).toBe(true);

    expect(isValidTemplateRepo("https://github.com/mas/mcp")).toBe(false);
    expect(isValidTemplateRepo("mas/..")).toBe(false);
    expect(isValidTemplateRepo("mas/.")).toBe(false);
    expect(isValidTemplateRepo("mas/mcp/extra")).toBe(false);
    expect(isValidTemplateRepo("mas-consultores/mcp_starter-1.0")).toBe(true);

    const sameBranch = customerMcpConfigUpdateSchema.safeParse({
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "master",
    });
    expect(sameBranch.success).toBe(false);
    if (!sameBranch.success) {
      expect(sameBranch.error.issues[0]?.message).toBe(CLIENT_MESSAGES.mcpSameBranch.i18nKey);
    }
  });
});

describe("024 AC-02 and 024 AC-06 response schemas", () => {
  it("024 AC-02 parses CustomerView with masked mcpSecretRefId and hasMcpSecretRef", () => {
    const parsed = customerResponseSchema.parse({
      id: UUID,
      slug: "enaex",
      displayName: "Enaex",
      status: "active",
      mcpGithubOwner: "mas-consultores",
      mcpTemplateRepo: null,
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "testing",
      mcpSecretRefId: null,
      hasMcpSecretRef: true,
      createdAt: "2026-12-23T00:00:00.000Z",
      deletedAt: null,
    });
    expect(parsed.hasMcpSecretRef).toBe(true);
    expect(parsed.mcpSecretRefId).toBeNull();
  });

  it("024 AC-06 parses ProductView with pair slots", () => {
    const parsed = productResponseSchema.parse({
      id: UUID,
      customerId: UUID,
      customerSlug: "enaex",
      customerDisplayName: "Enaex",
      slug: "sgdhabitat",
      displayName: "SGDHabitat",
      stackType: "cakephp2-mysql",
      productRepo: {
        isConnected: true,
        repository: {
          id: REPO_ID,
          gitUrl: "https://github.com/mas-consultores/sgdhabitat",
          productionBranch: "master",
          integrationBranch: "testing",
        },
      },
      mcpRepo: { isConnected: false, repository: null },
      createdAt: "2026-12-23T00:00:00.000Z",
      deletedAt: null,
    });
    expect(parsed.productRepo.isConnected).toBe(true);
    expect(parsed.mcpRepo.isConnected).toBe(false);
  });
});
