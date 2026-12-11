import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = new URL(".", import.meta.url).pathname;
const BANNED: readonly string[] = ["local" + "Storage", "session" + "Storage", "dangerously" + "SetInnerHTML"];

function sources(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, acc);
    else if (/\.(ts|tsx)$/.test(name)) acc.push(path);
  }
  return acc;
}

describe("AC-07 web hygiene", () => {
  it("AC-07 apps/web/src stores no tokens in web storage and renders no raw HTML", () => {
    const hits = sources(root).flatMap((file) =>
      BANNED.filter((word) => readFileSync(file, "utf8").includes(word)).map((word) => `${file}: ${word}`),
    );
    expect(hits).toEqual([]);
  });

  it("015/AC-07 the retired Python prototype directories are gone from the repository", () => {
    const repoRoot = new URL("../../../", import.meta.url).pathname;
    const legacy = ["backend", "frontend", "tests/__init__.py", "deploy/entrypoints.py"];
    expect(legacy.filter((path) => existsSync(join(repoRoot, path)))).toEqual([]);
  });
});
