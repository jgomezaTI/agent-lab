import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const repoRoot = new URL("../../../", import.meta.url).pathname;

function run(args: readonly string[]): string {
  return execFileSync("node", ["scripts/check-design-policy.mjs", ...args], { cwd: repoRoot, encoding: "utf8" });
}

describe("020 AC-08 layout rules of the design policy gate", () => {
  it("020 AC-08 the self-test fires dashed-border, type-scale, spacing-scale and the empty-state svg and image rules", () => {
    expect(run(["--self-test"])).toContain("check-design-policy self-test ok");
    const script = readFileSync(new URL("../../../scripts/check-design-policy.mjs", import.meta.url), "utf8");
    for (const id of ["dashed-border", "type-scale", "spacing-scale", "empty-state-image", "empty-state-svg-visible"]) {
      expect(script).toContain(`id: "${id}"`);
    }
  });
});

describe("018 AC-09 design policy gate", () => {
  it("018 AC-09 its self-test proves every rule on the fixtures", () => {
    expect(run(["--self-test"])).toContain("check-design-policy self-test ok");
  });

  it("018 AC-09 the web and ui sources have no gradient, blur, large shadow or pictograph", () => {
    expect(run([])).toContain("check-design-policy ok");
  });
});
