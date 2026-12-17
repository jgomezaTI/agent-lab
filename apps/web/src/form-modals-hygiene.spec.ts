import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = new URL(".", import.meta.url).pathname;
// Concatenated so this file does not match itself (spec 022 T041).
const RETIRED: readonly string[] = [
  "Create" + "Section",
  "useCreate" + "Section",
  "Created" + "Announcer",
  "useAnnounce" + "Created",
  "create" + "Section.",
  "useCreate" + "Submit",
  "create" + "Submit(",
  "Rotate" + "Section",
  "Ocul" + "tar",
];

function sources(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, acc);
    else if (/\.(ts|tsx|json)$/u.test(name)) acc.push(path);
  }
  return acc;
}

describe("022 AC-21 the inline creation section stays retired", () => {
  it("022 AC-21 apps/web/src has none of the retired names and not the old hide label", () => {
    const hits = sources(root).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return RETIRED.filter((word) => text.includes(word)).map((word) => `${file}: ${word}`);
    });
    expect(hits).toEqual([]);
  });
});
