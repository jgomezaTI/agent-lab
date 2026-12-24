import { REPO_PATH_PATTERN } from "@agentlab/contracts/clients";
import {
  DEFAULT_MCP_FORBIDDEN_PATHS,
  isValidMcpRepoName,
  MCP_PROVISIONING_MESSAGES,
  mcpProvisionRequestSchema,
  suggestMcpRepoName,
} from "@agentlab/contracts/mcp-provisioning";
import { describe, expect, it } from "vitest";

const SECRET_ID = "44444444-4444-4444-8444-444444444444";

const OWNER = "MAS-Consultores";
const REPO_NAME = "mcp-enaex-sgdhabitat";

describe("025 AC-01 AC-06 MCP provisioning contracts", () => {
  it("025 AC-01 normalizes deterministic suggested repository names and validates DEFAULT_MCP_FORBIDDEN_PATHS", () => {
    expect(suggestMcpRepoName("Enaex S.A.", "SGD_Habitat")).toBe("mcp-enaex-s-a-sgd-habitat");
    expect(suggestMcpRepoName("___", "///")).toBe("mcp-server");
    expect(isValidMcpRepoName(suggestMcpRepoName("a".repeat(80), "b".repeat(80)))).toBe(true);
    expect(isValidMcpRepoName(REPO_NAME)).toBe(true);
    expect(isValidMcpRepoName("Bad_Name")).toBe(false);
    expect(isValidMcpRepoName("mcp..repo")).toBe(false);
    expect(isValidMcpRepoName("mcp-repo.git")).toBe(false);

    for (const path of DEFAULT_MCP_FORBIDDEN_PATHS) {
      expect(REPO_PATH_PATTERN.test(path)).toBe(true);
    }
    expect(DEFAULT_MCP_FORBIDDEN_PATHS).toContain("tools/secure-tool-wrapper.ts");
    expect(DEFAULT_MCP_FORBIDDEN_PATHS).not.toContain("tools/custom");
  });

  it("025 AC-06 enforces private-only visibility, strict schema keys, distinct branches, and templateRepo rules", () => {
    const valid = mcpProvisionRequestSchema.safeParse({
      githubOwner: OWNER,
      repoName: REPO_NAME,
      templateMode: "builtin",
      productionBranch: "master",
      integrationBranch: "testing",
      secretRefId: SECRET_ID,
    });
    expect(valid.success).toBe(true);
    if (valid.success) expect(valid.data.visibility).toBe("private");

    const publicAttempt = mcpProvisionRequestSchema.safeParse({
      githubOwner: OWNER,
      repoName: REPO_NAME,
      templateMode: "builtin",
      productionBranch: "master",
      integrationBranch: "testing",
      visibility: "public",
    });
    expect(publicAttempt.success).toBe(false);

    const extraKeyAttempt = mcpProvisionRequestSchema.safeParse({
      githubOwner: OWNER,
      repoName: REPO_NAME,
      templateMode: "builtin",
      productionBranch: "master",
      integrationBranch: "testing",
      private: false,
    });
    expect(extraKeyAttempt.success).toBe(false);

    const missingTemplate = mcpProvisionRequestSchema.safeParse({
      githubOwner: OWNER,
      repoName: REPO_NAME,
      templateMode: "github_template",
      templateRepo: null,
      productionBranch: "master",
      integrationBranch: "testing",
    });
    expect(missingTemplate.success).toBe(false);
    if (!missingTemplate.success) {
      expect(missingTemplate.error.issues[0]?.message).toBe(MCP_PROVISIONING_MESSAGES.templateRepoRequired.i18nKey);
    }

    const sameBranch = mcpProvisionRequestSchema.safeParse({
      githubOwner: OWNER,
      repoName: REPO_NAME,
      templateMode: "builtin",
      productionBranch: "master",
      integrationBranch: "master",
    });
    expect(sameBranch.success).toBe(false);
  });

  it("025 O-6 rejects Git-invalid branch names without changing the shared BRANCH_PATTERN", () => {
    for (const branch of ["release.lock", "feature.lock/v2", "release.", "release/", ".hidden", "feature/.hidden"]) {
      const parsed = mcpProvisionRequestSchema.safeParse({ githubOwner: OWNER, repoName: REPO_NAME, productionBranch: branch });
      expect(parsed.success, branch).toBe(false);
    }
    for (const branch of ["release/v1", "develop", "feature.lockdown"]) {
      const parsed = mcpProvisionRequestSchema.safeParse({ githubOwner: OWNER, repoName: REPO_NAME, productionBranch: branch });
      expect(parsed.success, branch).toBe(true);
    }
  });
});
