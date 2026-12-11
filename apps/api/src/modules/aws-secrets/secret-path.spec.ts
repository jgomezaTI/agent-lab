import { describe, expect, it } from "vitest";
import { attemptedPrefixFingerprint, buildSecretPath, isWithinPrefix, tenantPrefix } from "./secret-path.guard.js";

const ENV = "prod";
const SLUG = "enaex_brasil";
const ID = "0b8e5d0e-1c1f-4c55-9a43-6f2d7a3b9c10";
const INSIDE = `/agentlab/${ENV}/${SLUG}/jira_api/${ID}`;

describe("016/AC-03 tenant prefix policy for AWS secret paths", () => {
  it("AC-03 builds /agentlab/<env>/<customerSlug>/<name>/<secretRefId> and accepts only that shape", () => {
    // covers: AC-03
    expect(buildSecretPath({ environment: ENV, customerSlug: SLUG, name: "jira_api", secretRefId: ID })).toBe(INSIDE);
    expect(tenantPrefix(ENV, SLUG)).toBe("/agentlab/prod/enaex_brasil/");
    expect(isWithinPrefix(INSIDE, ENV, SLUG)).toBe(true);
  });

  it.each([
    ["another tenant", `/agentlab/${ENV}/enaex/jira_api/${ID}`],
    ["a shorter slug prefix", `/agentlab/${ENV}/enaex_brasilx/jira_api/${ID}`],
    ["another environment", `/agentlab/dev/${SLUG}/jira_api/${ID}`],
    ["dot-dot traversal", `/agentlab/${ENV}/${SLUG}/../enaex/${ID}`],
    ["double slash", `/agentlab/${ENV}/${SLUG}//${ID}`],
    ["percent-encoded traversal", `/agentlab/${ENV}/${SLUG}/%2e%2e/${ID}`],
    ["backslash", `/agentlab/${ENV}/${SLUG}\\jira_api/${ID}`],
    ["control character", `/agentlab/${ENV}/${SLUG}/jira_api\n/${ID}`],
    ["uppercase drift", `/agentlab/${ENV}/${SLUG}/Jira_api/${ID}`],
    ["extra segment", `/agentlab/${ENV}/${SLUG}/jira_api/${ID}/x`],
    ["missing id", `/agentlab/${ENV}/${SLUG}/jira_api`],
    ["local path", `local://${ID}/jira_api`],
    ["empty", ""],
  ])("AC-03 rejects %s", (_label, path) => {
    // covers: AC-03
    expect(isWithinPrefix(path, ENV, SLUG)).toBe(false);
  });

  it("AC-03 rejects invalid environment or slug input and refuses to build an escaping path", () => {
    expect(isWithinPrefix(INSIDE, "../prod", SLUG)).toBe(false);
    expect(isWithinPrefix(INSIDE, ENV, "Enaex")).toBe(false);
    expect(() => buildSecretPath({ environment: ENV, customerSlug: SLUG, name: "../x", secretRefId: ID })).toThrow("secret_path_invalid");
  });

  it("hashes only the first three segments of the attempted path", () => {
    const hash = attemptedPrefixFingerprint(`/agentlab/${ENV}/enaex/anything/${ID}`);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(attemptedPrefixFingerprint(`/agentlab/${ENV}/enaex/other`)).toBe(hash);
    expect(attemptedPrefixFingerprint(INSIDE)).not.toBe(hash);
  });
});
