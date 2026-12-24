import { HttpStatus } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { rethrowPrismaConflict } from "./page.js";
import { ConflictProblem, denialOf, fieldErrorsOf, metaOf, problemBody, RemoteProblem, ValidationProblem } from "./problem.js";

describe("ConflictProblem and rethrowPrismaConflict", () => {
  it("extracts RFC 9457 fieldErrors and denial metadata from ConflictProblem", () => {
    const error = new ConflictProblem({
      reason: "bound_to_customer_mcp_config",
      path: "secretRefId",
      message: "vault.revokeBlockedByCustomerMcp",
      customerId: "c1",
    });
    expect(error.getStatus()).toBe(409);
    expect(fieldErrorsOf(error)).toEqual([
      { path: "secretRefId", code: "bound_to_customer_mcp_config", message: "vault.revokeBlockedByCustomerMcp" },
    ]);
    expect(denialOf(error)).toEqual({
      reason: "bound_to_customer_mcp_config",
      requiredPermission: "",
      customerId: "c1",
    });
  });

  it("maps Prisma P2002 violations by constraint name with fallback", () => {
    const roleErr = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: { driverAdapterError: { cause: { constraint: { index: "repositories_active_product_role_key" } } } },
    });
    const urlErr = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: { target: ["product_id", "git_url"] },
    });
    const otherErr = new Error("connection lost");

    const matches = [
      {
        constraint: "repositories_active_product_role_key",
        conflict: { reason: "repo_role_taken", path: "repoRole", message: "repos.validation.duplicateRole" },
      },
    ];
    const fallback = { reason: "repo_git_url_taken", path: "gitUrl", message: "repos.validation.duplicateGitUrl" };

    expect(() => rethrowPrismaConflict(roleErr, matches, fallback)).toThrow(ConflictProblem);
    expect(() => rethrowPrismaConflict(roleErr, matches, fallback)).toThrow(expect.objectContaining({ reason: "repo_role_taken" }));
    expect(() => rethrowPrismaConflict(urlErr, matches, fallback)).toThrow(expect.objectContaining({ reason: "repo_git_url_taken" }));
    expect(() => rethrowPrismaConflict({ code: "P2002", meta: null }, matches, fallback)).toThrow(
      expect.objectContaining({ reason: "repo_git_url_taken" }),
    );
    expect(() => rethrowPrismaConflict(otherErr, matches, fallback)).toThrow("connection lost");
    expect(() => rethrowPrismaConflict("raw-error", matches, fallback)).toThrow("raw-error");
  });

  it("025 AC-04 AC-07 serializes meta on ValidationProblem, ConflictProblem, and RemoteProblem (502/504)", () => {
    const conflict = new ConflictProblem({
      reason: "github_repo_already_exists",
      path: "repoName",
      message: "mcpProvisioning.errors.repoExists",
      meta: { existingGitUrl: "https://github.com/mas/mcp-a.git" },
    });
    const remote = new RemoteProblem({
      status: HttpStatus.GATEWAY_TIMEOUT,
      code: "github_timeout",
      message: "mcpProvisioning.errors.timeout",
      meta: { jobId: "j1" },
    });
    const validation = new ValidationProblem(
      [{ path: "templateRepo", code: "template_non_compliant", message: "mcpProvisioning.errors.templateNonCompliant" }],
      { jobId: "j2" },
    );

    expect(metaOf(conflict)).toEqual({ existingGitUrl: "https://github.com/mas/mcp-a.git" });
    expect(metaOf(remote)).toEqual({ jobId: "j1" });
    expect(metaOf(validation)).toEqual({ jobId: "j2" });
    expect(metaOf(new Error("plain"))).toBeUndefined();
    expect(fieldErrorsOf(remote)).toEqual([{ path: "", code: "github_timeout", message: "mcpProvisioning.errors.timeout" }]);

    expect(
      problemBody({
        status: HttpStatus.GATEWAY_TIMEOUT,
        instance: "/api/v1/products/p1/mcp-repository/provision",
        correlationId: "c1",
        errors: fieldErrorsOf(remote),
        meta: metaOf(remote),
      }),
    ).toMatchObject({
      title: "Gateway Timeout",
      status: 504,
      meta: { jobId: "j1" },
    });
  });
});
