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

describe("019 AC-12 page patterns add no runtime dependency", () => {
  it("019 AC-12 the web app keeps the dependency set it had when spec 018 merged", () => {
    const web = read("../package.json") as { dependencies: Readonly<Record<string, string>> };
    expect(Object.keys(web.dependencies).sort()).toEqual([
      "@agentlab/contracts", "@agentlab/ui", "@casl/ability", "@casl/react", "@fontsource-variable/inter",
      "@hookform/resolvers", "@tanstack/query-core", "@tanstack/react-query", "@tanstack/react-router",
      "@tanstack/react-table", "@tanstack/table-core", "i18next", "react", "react-dom", "react-hook-form",
      "react-i18next", "shadcn", "zod",
    ]);
  });

  it("019 AC-12 the ui package reuses the existing Radix primitives only", () => {
    const ui = read("../../../packages/ui/package.json") as { dependencies: Readonly<Record<string, string>> };
    expect(Object.keys(ui.dependencies).sort()).toEqual([
      "@radix-ui/react-dialog", "@radix-ui/react-dropdown-menu", "@radix-ui/react-label", "@radix-ui/react-select",
      "@radix-ui/react-slot", "class-variance-authority", "clsx", "react-hook-form", "tailwind-merge", "zod",
    ]);
  });
});
