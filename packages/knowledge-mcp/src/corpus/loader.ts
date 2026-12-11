import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { MAX_CORPUS_DEPTH, MAX_CORPUS_FILES, MAX_FILE_BYTES, SOURCE_ID_PATTERN } from "../limits.js";
import { chunkDocument, documentTitle, type KnowledgeSection } from "./chunker.js";

const MARKDOWN_FILE = /\.(?:md|markdown)$/i;
const MAX_SOURCE_ID_CHARS = 121;

/** File-system port: production uses node:fs/promises; tests inject spies to prove what is touched. */
export interface CorpusFileSystem {
  realpath(path: string): Promise<string>;
  lstat(path: string): Promise<{ isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean; readonly size: number }>;
  readdir(path: string): Promise<string[]>;
  readFile(path: string): Promise<Buffer>;
}

export const nodeFileSystem: CorpusFileSystem = { realpath, lstat, readdir, readFile };

export interface KnowledgeDocument {
  readonly sourceId: string;
  readonly clientId: string;
  readonly title: string;
  readonly relativePath: string;
  /** SHA-256 (hex) of the file bytes as read at boot. */
  readonly versionHash: string;
  readonly sectionCount: number;
  readonly indexedAt: string;
  readonly sections: readonly KnowledgeSection[];
}

const SKIP_REASONS = ["symlinks", "unsupported", "oversized", "overflow", "collisions", "outsideRoot"] as const;
type SkipReason = (typeof SKIP_REASONS)[number];
type SkippedFiles = Record<SkipReason, number>;

/** Skip counters (one per reason). */
class SkipCounter {
  private readonly counts = new Map<SkipReason, number>();

  bump(reason: SkipReason): void {
    this.counts.set(reason, (this.counts.get(reason) ?? 0) + 1);
  }

  snapshot(): SkippedFiles {
    return Object.fromEntries(SKIP_REASONS.map((reason) => [reason, this.counts.get(reason) ?? 0])) as SkippedFiles;
  }
}

export interface LoadedCorpus {
  readonly documents: readonly KnowledgeDocument[];
  readonly skipped: Readonly<SkippedFiles>;
}

/** Thrown at boot when CORPUS_DIR is missing or not a directory (fail fast; no path in the message). */
export class CorpusError extends Error {
  constructor() {
    super("CORPUS_DIR is not a readable directory");
    this.name = "CorpusError";
  }
}

/** `prd/01-Login.md` -> `prd.01-login`. Accents folded, separators to dots; null when no valid id is left. */
export function sourceIdFor(relativePath: string): string | null {
  const id = relativePath
    .replace(MARKDOWN_FILE, "")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[\\/]+/g, ".")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, MAX_SOURCE_ID_CHARS);
  return SOURCE_ID_PATTERN.test(id) ? id : null;
}

interface WalkState {
  readonly fs: CorpusFileSystem;
  readonly realRoot: string;
  readonly files: { readonly rel: string; readonly real: string }[];
  readonly skipped: SkipCounter;
}

/** Realpath containment: a file is indexed only when it resolves inside CORPUS_DIR. */
async function keep(state: WalkState, entry: { full: string; rel: string }): Promise<void> {
  const real = await state.fs.realpath(entry.full);
  if (real.startsWith(state.realRoot + sep)) state.files.push({ rel: entry.rel, real });
  else state.skipped.bump("outsideRoot");
}

async function visit(state: WalkState, entry: { full: string; rel: string; depth: number }, pending: { full: string; rel: string; depth: number }[]): Promise<void> {
  const info = await state.fs.lstat(entry.full);
  if (info.isSymbolicLink()) {
    state.skipped.bump("symlinks");
    return;
  }
  if (info.isDirectory()) {
    if (entry.depth < MAX_CORPUS_DEPTH) pending.push(entry);
    return;
  }
  if (!info.isFile() || !MARKDOWN_FILE.test(entry.rel)) state.skipped.bump("unsupported");
  else if (info.size > MAX_FILE_BYTES) state.skipped.bump("oversized");
  else if (state.files.length >= MAX_CORPUS_FILES) state.skipped.bump("overflow");
  else await keep(state, entry);
}

/** Sorted, bounded walk. Symlinks are never followed (files or directories); hidden entries are ignored. */
async function walk(state: WalkState): Promise<void> {
  const pending = [{ full: state.realRoot, rel: "", depth: 0 }];
  for (let dir = pending.shift(); dir !== undefined; dir = pending.shift()) {
    const names = (await state.fs.readdir(dir.full)).filter((name) => !name.startsWith(".")).sort();
    for (const name of names) {
      await visit(state, { full: join(dir.full, name), rel: dir.rel === "" ? name : `${dir.rel}/${name}`, depth: dir.depth + 1 }, pending);
    }
  }
}

async function rootOf(fs: CorpusFileSystem, corpusDir: string): Promise<string> {
  try {
    const real = await fs.realpath(corpusDir);
    if ((await fs.lstat(real)).isDirectory()) return real;
  } catch {
    throw new CorpusError();
  }
  throw new CorpusError();
}

function toDocument(rel: string, bytes: Buffer, meta: { clientId: string; indexedAt: string; sourceId: string }): KnowledgeDocument {
  const markdown = bytes.toString("utf8");
  const title = documentTitle(markdown, basename(rel).replace(MARKDOWN_FILE, ""));
  const sections = chunkDocument(markdown, title);
  return {
    sourceId: meta.sourceId,
    clientId: meta.clientId,
    title,
    relativePath: rel,
    versionHash: createHash("sha256").update(bytes).digest("hex"),
    sectionCount: sections.length,
    indexedAt: meta.indexedAt,
    sections,
  };
}

/** Reads, sanitizes and chunks every Markdown file under CORPUS_DIR once, at boot. */
export async function loadCorpus(options: { corpusDir: string; clientId: string; now: Date; fs?: CorpusFileSystem }): Promise<LoadedCorpus> {
  const fs = options.fs ?? nodeFileSystem;
  const state: WalkState = { fs, realRoot: await rootOf(fs, options.corpusDir), files: [], skipped: new SkipCounter() };
  await walk(state);
  const indexedAt = options.now.toISOString();
  const documents: KnowledgeDocument[] = [];
  const seen = new Set<string>();
  for (const { rel, real } of state.files) {
    const sourceId = sourceIdFor(rel);
    if (sourceId === null || seen.has(sourceId)) {
      state.skipped.bump("collisions");
      continue;
    }
    seen.add(sourceId);
    documents.push(toDocument(rel, await fs.readFile(real), { clientId: options.clientId, indexedAt, sourceId }));
  }
  return { documents, skipped: state.skipped.snapshot() };
}
