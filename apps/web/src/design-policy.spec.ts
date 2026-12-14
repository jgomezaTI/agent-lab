import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const repoRoot = new URL("../../../", import.meta.url).pathname;

function run(args: readonly string[]): string {
  return execFileSync("node", ["scripts/check-design-policy.mjs", ...args], { cwd: repoRoot, encoding: "utf8" });
}

describe("018 AC-09 design policy gate", () => {
  it("018 AC-09 its self-test proves every rule on the fixtures", () => {
    expect(run(["--self-test"])).toContain("check-design-policy self-test ok");
  });

  it("018 AC-09 the web and ui sources have no gradient, blur, large shadow or pictograph", () => {
    expect(run([])).toContain("check-design-policy ok");
  });
});
