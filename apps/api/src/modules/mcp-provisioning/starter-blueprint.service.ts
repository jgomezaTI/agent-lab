import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GOLDEN_WRAPPER_PATH, GOLDEN_WRAPPER_SHA256 } from "@agentlab/contracts/mcp-factory";
import { Injectable } from "@nestjs/common";
import { secretFindings } from "../repo-scanner/index.js";
import type { StarterFile } from "./mcp-provisioning.token.js";

const STARTER_PATHS = [
  "package.json",
  "tsconfig.json",
  "src/server.ts",
  "Dockerfile",
  ".env.example",
  ".gitignore",
  "README.md",
  "tools/custom/.gitkeep",
] as const;

const MAX_WALK_UP = 10;

export function normalizedSha256(content: string): string {
  return createHash("sha256").update(content.replace(/\r\n/g, "\n"), "utf8").digest("hex");
}

function findRepoRoot(startDir: string): string {
  let current = startDir;
  for (let depth = 0; depth < MAX_WALK_UP; depth += 1) {
    const starter = join(current, "templates", "mcp-mas-starter", "package.json");
    const wrapper = join(current, "templates", "mcp-mas-secure-tool", "secure-tool-wrapper.ts");
    if (existsSync(starter) && existsSync(wrapper)) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error("Unable to locate templates/mcp-mas-starter and templates/mcp-mas-secure-tool");
}

/** Loads starter files from a root directory, verifying golden wrapper digest and zero secret findings (fail-closed). */
export function loadStarterFilesFrom(rootDir: string): readonly StarterFile[] {
  const wrapperPath = join(rootDir, "templates", "mcp-mas-secure-tool", "secure-tool-wrapper.ts");
  const wrapperContent = readFileSync(wrapperPath, "utf8");
  if (normalizedSha256(wrapperContent) !== GOLDEN_WRAPPER_SHA256) {
    throw new Error("Golden secure tool wrapper digest mismatch");
  }
  const starterDir = join(rootDir, "templates", "mcp-mas-starter");
  const files: StarterFile[] = STARTER_PATHS.map((relativePath) => ({
    path: relativePath,
    content: readFileSync(join(starterDir, relativePath), "utf8"),
  }));
  files.push({ path: GOLDEN_WRAPPER_PATH, content: wrapperContent });
  for (const file of files) {
    if (secretFindings(file.content) > 0) {
      throw new Error(`Secret finding detected in starter file: ${file.path}`);
    }
  }
  return files;
}

/** Loads the versioned MAS built-in starter blueprint and verifies the golden secure tool wrapper digest. */
@Injectable()
export class StarterBlueprintService {
  private readonly rootDir = findRepoRoot(dirname(fileURLToPath(import.meta.url)));

  loadStarterFiles(): readonly StarterFile[] {
    return loadStarterFilesFrom(this.rootDir);
  }
}
