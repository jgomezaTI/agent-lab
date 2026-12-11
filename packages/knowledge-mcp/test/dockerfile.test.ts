import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGE_DIR = fileURLToPath(new URL("../", import.meta.url));
const dockerfile = readFileSync(join(PACKAGE_DIR, "Dockerfile"), "utf8");
const lines = dockerfile.split("\n").map((line) => line.trim());

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : [path];
  });
}

describe("017 container and Slide 9 contract (static)", () => {
  it("017/AC-06 builds every stage FROM node:26-alpine and runs the final stage as non-root 10001", () => {
    // covers: AC-06
    const froms = lines.filter((line) => line.startsWith("FROM "));
    expect(froms.length).toBeGreaterThanOrEqual(2);
    expect(froms.every((line) => /^FROM node:26-alpine(?:\s|$)/.test(line))).toBe(true);
    const finalStage = lines.slice(lines.lastIndexOf(froms.at(-1) ?? ""));
    expect(finalStage).toContain("USER 10001:10001");
    expect(finalStage.some((line) => line.startsWith("HEALTHCHECK") || line.includes("/healthz"))).toBe(true);
    expect(finalStage).toContain('CMD ["node", "dist/main.js"]');
  });

  it("017/AC-06 never bakes a secret or an env file into the image", () => {
    // covers: AC-06
    expect(lines.filter((line) => /^(?:ARG|ENV)\s/.test(line) && /TOKEN|SECRET|PASSWORD|KEY/i.test(line))).toEqual([]);
    expect(lines.filter((line) => /^(?:COPY|ADD)\s.*\.env/.test(line))).toEqual([]);
  });

  it("017 SC-001 has zero NestJS dependency and keeps the Slide 9 layout", () => {
    const manifest = JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(manifest.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "pino", "zod"]);
    const offenders = sourceFiles(join(PACKAGE_DIR, "src")).filter((path) => readFileSync(path, "utf8").includes("@nestjs/"));
    expect(offenders).toEqual([]);
    for (const path of ["src/server.ts", "src/audit.ts", "src/tools/core", "src/tools/custom", "Dockerfile", ".env.example"]) {
      expect(statSync(join(PACKAGE_DIR, path))).toBeTruthy();
    }
  });
});
