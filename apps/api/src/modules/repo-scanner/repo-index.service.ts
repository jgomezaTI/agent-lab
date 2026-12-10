import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { Injectable } from "@nestjs/common";
import type { ScanDiagnostics } from "@agentlab/contracts/scanner";

export const MAX_INDEXED_FILES = 5000;
export const MAX_FILE_BYTES = 1_048_576;
const BINARY_PROBE_BYTES = 8192;
const SKIPPED_DIRS: readonly string[] = [".git", "node_modules", "vendor"];

export interface IndexedFile {
  readonly path: string;
  readonly content: string;
}

export interface PathRules {
  readonly allowedPaths: readonly string[];
  readonly forbiddenPaths: readonly string[];
}

export interface RepoIndex {
  readonly files: readonly IndexedFile[];
  readonly diagnostics: ScanDiagnostics;
}

function underPrefix(path: string, prefix: string): boolean {
  const clean = prefix.replace(/\/+$/, "");
  return path === clean || path.startsWith(`${clean}/`);
}

/** POSIX prefix rules: forbidden wins; an empty allow list allows everything else. */
export function pathAllowed(path: string, rules: PathRules): boolean {
  if (rules.forbiddenPaths.some((prefix) => underPrefix(path, prefix))) return false;
  if (rules.allowedPaths.length === 0) return true;
  return rules.allowedPaths.some((prefix) => underPrefix(path, prefix) || underPrefix(prefix, path));
}

export function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, BINARY_PROBE_BYTES).includes(0);
}

/** One walk over one checkout. Holds its own counters; never shared between scans. */
class IndexWalk {
  readonly files: IndexedFile[] = [];
  skippedSymlinks = 0;
  skippedBinaries = 0;
  skippedForbidden = 0;
  skippedLarge = 0;
  isOverflowing = false;

  constructor(
    private readonly root: string,
    private readonly rules: PathRules,
  ) {}

  result(): RepoIndex {
    return {
      files: this.files,
      diagnostics: {
        code: this.isOverflowing ? "file_limit_exceeded" : null,
        skippedSymlinks: this.skippedSymlinks,
        skippedBinaries: this.skippedBinaries,
        skippedForbidden: this.skippedForbidden,
        skippedLarge: this.skippedLarge,
      },
    };
  }

  async walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (this.isOverflowing) return;
      if (entry.isDirectory() && SKIPPED_DIRS.includes(entry.name)) continue;
      const absolute = join(dir, entry.name);
      const path = relative(this.root, absolute).split(sep).join("/");
      if (pathAllowed(path, this.rules)) await this.visit(absolute, path);
      else this.skippedForbidden += 1;
    }
  }

  /** lstat only: a symlink is counted and skipped, never followed, so nothing escapes the checkout. */
  private async visit(absolute: string, path: string): Promise<void> {
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) this.skippedSymlinks += 1;
    else if (info.isDirectory()) await this.walk(absolute);
    else if (info.isFile()) await this.read(absolute, { path, size: info.size });
  }

  private async read(absolute: string, file: { path: string; size: number }): Promise<void> {
    if (file.size > MAX_FILE_BYTES) {
      this.skippedLarge += 1;
      return;
    }
    const buffer = await readFile(absolute);
    if (looksBinary(buffer)) {
      this.skippedBinaries += 1;
      return;
    }
    if (this.files.length >= MAX_INDEXED_FILES) {
      this.isOverflowing = true;
      return;
    }
    this.files.push({ path: file.path, content: buffer.toString("utf8") });
  }
}

/** Reads a checkout as text. Target code is never executed, imported or required. */
@Injectable()
export class RepoIndexer {
  async index(root: string, rules: PathRules): Promise<RepoIndex> {
    const realRoot = await realpath(root);
    const walk = new IndexWalk(realRoot, rules);
    await walk.walk(realRoot);
    return walk.result();
  }
}
