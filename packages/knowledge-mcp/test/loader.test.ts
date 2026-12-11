import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CorpusError, loadCorpus, nodeFileSystem, sourceIdFor, type CorpusFileSystem } from "../src/corpus/loader.js";
import { MAX_FILE_BYTES } from "../src/limits.js";
import { FIXED_NOW, SGD_CORPUS } from "./support.js";

const scratch = mkdtempSync(join(tmpdir(), "knowledge-mcp-loader-"));
afterAll(() => { rmSync(scratch, { recursive: true, force: true }); });

describe("017 corpus loader", () => {
  it("indexes only Markdown files, sorted, with sha256 version hashes of the bytes", async () => {
    const corpus = await loadCorpus({ corpusDir: SGD_CORPUS, clientId: "sgdhabitat", now: FIXED_NOW });
    expect(corpus.documents.map((document) => document.sourceId)).toEqual(["empty", "injection.manual-comprometido", "manuales.moodle-matricula", "manuales.reseteo-clave", "prd.01-inicio-sesion", "prd.02-solicitudes"]);
    const prd = corpus.documents.find((document) => document.sourceId === "prd.01-inicio-sesion");
    expect(prd?.versionHash).toBe(createHash("sha256").update(readFileSync(join(SGD_CORPUS, "prd/01-inicio-sesion.md"))).digest("hex"));
    expect(prd).toMatchObject({ clientId: "sgdhabitat", title: "PRD 01: Inicio de sesión", relativePath: "prd/01-inicio-sesion.md", indexedAt: FIXED_NOW.toISOString(), sectionCount: 5 });
    expect(corpus.skipped.unsupported).toBe(1);
  });

  it("017 FR-005 never follows a symlink out of CORPUS_DIR (files or directories) and skips hidden or oversized files", async () => {
    const root = join(scratch, "corpus");
    const outside = join(scratch, "outside");
    mkdirSync(join(root, "docs"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "secret.md"), "# Secreto\nclave maestra de otro cliente");
    writeFileSync(join(root, "docs", "ok.md"), "# Ok\ncontenido");
    writeFileSync(join(root, ".hidden.md"), "# Oculto");
    writeFileSync(join(root, "big.md"), "x".repeat(MAX_FILE_BYTES + 1));
    symlinkSync(join(outside, "secret.md"), join(root, "docs", "link.md"));
    symlinkSync(outside, join(root, "linked-dir"));
    const corpus = await loadCorpus({ corpusDir: root, clientId: "c1", now: FIXED_NOW });
    expect(corpus.documents.map((document) => document.sourceId)).toEqual(["docs.ok"]);
    expect(corpus.skipped).toMatchObject({ symlinks: 2, oversized: 1 });
    expect(JSON.stringify(corpus.documents)).not.toContain("clave maestra");
  });

  it("refuses a file whose realpath leaves the root even without a symlink entry", async () => {
    const root = join(scratch, "escape");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "a.md"), "# A");
    const escaping: CorpusFileSystem = { ...nodeFileSystem, realpath: async (path) => (path.endsWith("a.md") ? "/etc/passwd" : nodeFileSystem.realpath(path)) };
    const corpus = await loadCorpus({ corpusDir: root, clientId: "c1", now: FIXED_NOW, fs: escaping });
    expect(corpus.documents).toEqual([]);
    expect(corpus.skipped.outsideRoot).toBe(1);
  });

  it("fails fast when CORPUS_DIR is missing or a file", async () => {
    await expect(loadCorpus({ corpusDir: join(scratch, "missing"), clientId: "c1", now: FIXED_NOW })).rejects.toBeInstanceOf(CorpusError);
    writeFileSync(join(scratch, "file.md"), "# no soy carpeta");
    await expect(loadCorpus({ corpusDir: join(scratch, "file.md"), clientId: "c1", now: FIXED_NOW })).rejects.toBeInstanceOf(CorpusError);
  });

  it("counts sourceId collisions instead of overwriting a document", async () => {
    const root = join(scratch, "collide");
    mkdirSync(join(root, "a"), { recursive: true });
    writeFileSync(join(root, "a", "b.md"), "# uno");
    writeFileSync(join(root, "a.b.md"), "# dos");
    const corpus = await loadCorpus({ corpusDir: root, clientId: "c1", now: FIXED_NOW });
    expect(corpus.documents).toHaveLength(1);
    expect(corpus.skipped.collisions).toBe(1);
  });

  it.each([
    ["prd/01-Login.md", "prd.01-login"],
    ["Inducción Seguridad.markdown", "induccion-seguridad"],
    ["..//x.md", null],
    ["a/xy.md", "a.xy"],
    ["_.md", null],
    ["a.md", null],
  ])("derives the sourceId of %s", (path, expected) => {
    expect(sourceIdFor(path)).toBe(expected);
  });
});
