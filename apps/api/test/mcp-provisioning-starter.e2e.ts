import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GOLDEN_WRAPPER_PATH } from "@agentlab/contracts/mcp-factory";
import { describe, expect, it } from "vitest";
import { TsVerifier } from "../src/modules/mcp-factory/ts-verifier.service.js";
import { StarterBlueprintService } from "../src/modules/mcp-provisioning/starter-blueprint.service.js";
import { ToolContractAnalyzer } from "../src/modules/repo-scanner/tool-contract.service.js";

describe("025 AC-08 starter blueprint verification (e2e)", () => {
  it("025 AC-08 verifies materialized starter tree directly with ToolContractAnalyzer and TsVerifier", async () => {
    const files = new StarterBlueprintService().loadStarterFiles();
    const analyzer = new ToolContractAnalyzer();
    const discovered = analyzer.discover(
      files.map((file) => ({
        path: file.path,
        content: file.content,
        sizeBytes: Buffer.byteLength(file.content, "utf8"),
      })),
    );
    expect(discovered).toEqual([]);

    const dir = await mkdtemp(join(tmpdir(), "agentlab-starter-verify-"));
    try {
      for (const file of files) {
        const dest = join(dir, file.path);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, file.content, "utf8");
      }
      const verifier = new TsVerifier();
      expect(await verifier.verify(dir, [GOLDEN_WRAPPER_PATH])).toBe("passed");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
