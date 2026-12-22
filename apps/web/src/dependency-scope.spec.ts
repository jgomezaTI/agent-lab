import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

describe("018 AC-10 dependency and gate scope", () => {
  it("018 AC-10 the only license added to the allowlist is OFL-1.1", () => {
    const gates = read("../../../quality-gates.json") as { deps: { allowedLicenses: readonly string[] } };
    expect(gates.deps.allowedLicenses).toEqual(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "BlueOak-1.0.0", "OFL-1.1"]);
  });

  it("018 AC-10 the font is pinned exactly to 5.3.0 and no command palette package is installed", () => {
    const web = read(WEB_PACKAGE) as { dependencies: Readonly<Record<string, string>> };
    expect(web.dependencies["@fontsource-variable/inter"]).toBe("5.3.0");
    expect(Object.keys(web.dependencies).filter((name) => name === "cmdk" || name.includes("tooltip"))).toEqual([]);
  });
});

const WEB_PACKAGE = "../package.json";
const UI_PACKAGE = "../../../packages/ui/package.json";

describe("020 AC-18 layout polish adds no dependency and changes no baseline-free surface", () => {
  it("020 AC-18 021 AC-19 023 AC-11 the web and ui packages keep the dependency sets of spec 019 plus the 021-approved packages", () => {
    const web = read(WEB_PACKAGE) as { dependencies: Readonly<Record<string, string>> };
    const ui = read(UI_PACKAGE) as { dependencies: Readonly<Record<string, string>> };
    // 021: Javier approved lucide-react on 2026-12-15 22:08 ("Sí, lucide-react y una librería de toasts"); spec 019 set plus one.
    expect(Object.keys(web.dependencies)).toHaveLength(19);
    // 021: @radix-ui/react-toast approved by Javier on 2026-12-15 22:08 ("Sí, lucide-react y una librería de toasts").
    expect(Object.keys(ui.dependencies)).toHaveLength(11);
  });

  it("020 AC-18 021 AC-19 022 AC-22 the fifteen visual references are listed: spec 020's ten minus create-section-light, 021's three and 022's three", () => {
    const map = read("../e2e/visual/fidelity-map.json") as { screens: readonly string[] };
    expect([...map.screens].sort()).toEqual([
      "activity-mobile-dark", "approvals-master-detail-dark", "home-card", "home-dashboard-light",
      "login-light", "mcp-tools-empty-light", "shell-dark", "shell-light", "table-light",
      // 021: toast-light, empty-state-light and activity-avatars-dark approved by Javier on 2026-12-15 22:08 ("Sí, súmalas").
      "activity-avatars-dark", "empty-state-light", "toast-light",
      // 022 D-8 (Javier 2026-12-16): form-dialog-light replaces create-section-light; scroll-dark and mobile-light added.
      "form-dialog-light", "form-dialog-mobile-light", "form-dialog-scroll-dark",
    ].sort());
  });
});

describe("019 AC-12 page patterns add no runtime dependency", () => {
  it("019 AC-12 021 AC-19 the web app keeps the dependency set it had when spec 018 merged plus the 021-approved icon library", () => {
    const web = read(WEB_PACKAGE) as { dependencies: Readonly<Record<string, string>> };
    // 021: lucide-react approved by Javier on 2026-12-15 22:08, pinned exactly.
    expect(web.dependencies["lucide-react"]).toBe("1.72.0");
    expect(Object.keys(web.dependencies).sort()).toEqual([
      "@agentlab/contracts", "@agentlab/ui", "@casl/ability", "@casl/react", "@fontsource-variable/inter",
      "@hookform/resolvers", "@tanstack/query-core", "@tanstack/react-query", "@tanstack/react-router",
      "@tanstack/react-table", "@tanstack/table-core", "i18next", "lucide-react", "react", "react-dom", "react-hook-form",
      "react-i18next", "shadcn", "zod",
    ]);
  });

  it("019 AC-12 021 AC-19 the ui package reuses the existing Radix primitives plus the 021-approved toast primitive", () => {
    const ui = read(UI_PACKAGE) as { dependencies: Readonly<Record<string, string>> };
    // 021: @radix-ui/react-toast approved by Javier on 2026-12-15 22:08, pinned exactly.
    expect(ui.dependencies["@radix-ui/react-toast"]).toBe("1.3.1");
    expect(Object.keys(ui.dependencies).sort()).toEqual([
      "@radix-ui/react-dialog", "@radix-ui/react-dropdown-menu", "@radix-ui/react-label", "@radix-ui/react-select",
      "@radix-ui/react-slot", "@radix-ui/react-toast", "class-variance-authority", "clsx", "react-hook-form", "tailwind-merge", "zod",
    ]);
  });
});

describe("021 AC-19 depth and colour add exactly two exactly pinned packages", () => {
  it("021 AC-19 lucide-react 1.72.0 lands only in web and @radix-ui/react-toast 1.3.1 only in ui, as exact runtime pins", () => {
    type Manifest = { dependencies: Readonly<Record<string, string>>; devDependencies?: Readonly<Record<string, string>> };
    const web = read(WEB_PACKAGE) as Manifest;
    const ui = read(UI_PACKAGE) as Manifest;
    const api = read("../../api/package.json") as Manifest;
    // 021: both approved by Javier on 2026-12-15 22:08 ("Sí, lucide-react y una librería de toasts").
    expect([web.dependencies["lucide-react"], ui.dependencies["@radix-ui/react-toast"]]).toEqual(["1.72.0", "1.3.1"]);
    expect([web.dependencies["@radix-ui/react-toast"], ui.dependencies["lucide-react"]]).toEqual([undefined, undefined]);
    const elsewhere = [web.devDependencies, ui.devDependencies, api.dependencies, api.devDependencies].flatMap((deps) => Object.keys(deps ?? {}));
    expect(elsewhere.filter((name) => name === "lucide-react" || name === "@radix-ui/react-toast")).toEqual([]);
  });
});
