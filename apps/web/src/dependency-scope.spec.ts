import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

describe("018 AC-10 dependency and gate scope", () => {
  it("018 AC-10 the only license added to the allowlist is OFL-1.1", () => {
    const gates = read("../../../quality-gates.json") as { deps: { allowedLicenses: readonly string[] } };
    expect(gates.deps.allowedLicenses).toEqual(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "BlueOak-1.0.0", "OFL-1.1"]);
  });

  it("018 AC-10 the font is pinned exactly to 5.3.0 and no command palette package is installed", () => {
    const web = read("../package.json") as { dependencies: Readonly<Record<string, string>> };
    expect(web.dependencies["@fontsource-variable/inter"]).toBe("5.3.0");
    expect(Object.keys(web.dependencies).filter((name) => name === "cmdk" || name.includes("tooltip"))).toEqual([]);
  });
});
