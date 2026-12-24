import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GOLDEN_WRAPPER_PATH, GOLDEN_WRAPPER_SHA256 } from "@agentlab/contracts/mcp-factory";
import { describe, expect, it } from "vitest";
import { secretFindings } from "../repo-scanner/index.js";
import { loadStarterFilesFrom, normalizedSha256, StarterBlueprintService } from "./starter-blueprint.service.js";

describe("025 AC-01 AC-08 StarterBlueprintService", () => {
  it("025 AC-01 025 AC-08 loads secret-free starter files with unmodified golden secure tool wrapper", () => {
    const service = new StarterBlueprintService();
    const files = service.loadStarterFiles();
    const byPath = new Map(files.map((file) => [file.path, file.content]));

    const wrapper = byPath.get(GOLDEN_WRAPPER_PATH);
    expect(wrapper).toBeDefined();
    expect(normalizedSha256(wrapper ?? "")).toBe(GOLDEN_WRAPPER_SHA256);
    expect(byPath.has("tools/custom/.gitkeep")).toBe(true);
    expect(byPath.has("src/server.ts")).toBe(true);
    expect(byPath.has("Dockerfile")).toBe(true);

    const forbiddenToolTs = files.filter((file) => /^tools\/(?:core|custom)\/.+\.ts$/.test(file.path));
    expect(forbiddenToolTs).toEqual([]);

    for (const file of files) {
      expect(secretFindings(file.content), `secret finding in ${file.path}`).toBe(0);
    }

    const pkg = JSON.parse(byPath.get("package.json") ?? "{}") as {
      type?: string;
      engines?: { node?: string };
      dependencies?: Record<string, string>;
    };
    expect(pkg.type).toBe("module");
    expect(pkg.engines?.node).toBe(">=26.0.0");
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual(["@modelcontextprotocol/sdk", "pino", "zod"]);
  });

  it("025 AC-01 025 AC-08 fails closed at runtime if any starter file contains a secret or wrapper digest mismatches", () => {
    const files = new StarterBlueprintService().loadStarterFiles();
    const STARTER_DIR = "mcp-mas-starter";
    const root = mkdtempSync(join(tmpdir(), "agentlab-starter-b1-"));
    try {
      for (const file of files) {
        const dest =
          file.path === GOLDEN_WRAPPER_PATH
            ? join(root, "templates", "mcp-mas-secure-tool", "secure-tool-wrapper.ts")
            : join(root, "templates", STARTER_DIR, file.path);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, file.content, "utf8");
      }
      expect(loadStarterFilesFrom(root).length).toBe(files.length);

      const leakedToken = ["gh", "p_", "A".repeat(36)].join("");
      writeFileSync(join(root, "templates", STARTER_DIR, "README.md"), `Leaked: ${leakedToken}\n`, "utf8");
      expect(() => loadStarterFilesFrom(root)).toThrow(/Secret finding detected/);

      writeFileSync(join(root, "templates", STARTER_DIR, "README.md"), "# Clean\n", "utf8");
      writeFileSync(join(root, "templates", "mcp-mas-secure-tool", "secure-tool-wrapper.ts"), "// tampered\n", "utf8");
      expect(() => loadStarterFilesFrom(root)).toThrow(/digest mismatch/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
