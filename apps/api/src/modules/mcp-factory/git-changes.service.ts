import type { GateFile } from "./gates.token.js";

const SPECIAL_MODES: readonly string[] = ["120000", "160000"];
const NO_MODE = "000000";
/** `--raw -z` emits two NUL-separated fields per entry: metadata, then path. */
const RAW_FIELDS_PER_ENTRY = 2;

interface RawEntry {
  readonly status: string;
  readonly isSpecialMode: boolean;
}

/** `git diff --raw -z`: `:<old> <new> <sha> <sha> <status>\0<path>\0`. */
function rawEntry(metadata: string): RawEntry {
  const [oldMode = "", newMode = "", , , status = ""] = metadata.replace(/^:/, "").split(" ");
  const isModeChange = oldMode !== NO_MODE && newMode !== NO_MODE && oldMode !== newMode;
  return { status, isSpecialMode: SPECIAL_MODES.includes(newMode) || SPECIAL_MODES.includes(oldMode) || isModeChange };
}

export function parseRaw(output: string): Map<string, RawEntry> {
  const parts = output.split("\0");
  const entries = new Map<string, RawEntry>();
  for (let index = 0; index + 1 < parts.length; index += RAW_FIELDS_PER_ENTRY) {
    const path = parts[index + 1] ?? "";
    if (path !== "") entries.set(path, rawEntry(parts[index] ?? ""));
  }
  return entries;
}

/** `git diff --numstat -z`: `<added>\t<removed>\t<path>\0` (`-` for binaries). */
export function parseNumstat(output: string): Map<string, { added: number; removed: number; isBinary: boolean }> {
  const stats = new Map<string, { added: number; removed: number; isBinary: boolean }>();
  for (const record of output.split("\0")) {
    const [added = "", removed = "", path = ""] = record.split("\t");
    if (path === "") continue;
    const isBinary = added === "-" || removed === "-";
    stats.set(path, { added: isBinary ? 0 : Number(added), removed: isBinary ? 0 : Number(removed), isBinary });
  }
  return stats;
}

/** Added lines per file from a unified diff (`+++ b/<path>` headers). */
export function addedLinesByFile(diff: string): Map<string, string[]> {
  const lines = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.startsWith("+++ b/") ? line.slice("+++ b/".length) : "";
      current = path === "" ? null : (lines.get(path) ?? []);
      if (current !== null) lines.set(path, current);
    } else if (current !== null && line.startsWith("+")) current.push(line.slice(1));
  }
  return lines;
}

function changeType(status: string): GateFile["changeType"] {
  if (status === "A") return "added";
  if (status === "M") return "modified";
  return status === "D" ? "deleted" : "other";
}

export interface ChangeSources {
  readonly raw: string;
  readonly numstat: string;
  readonly diff: string;
  /** New content of every added/modified regular text file. */
  readonly contents: ReadonlyMap<string, string>;
}

export function gateFiles(sources: ChangeSources): GateFile[] {
  const raw = parseRaw(sources.raw);
  const stats = parseNumstat(sources.numstat);
  const added = addedLinesByFile(sources.diff);
  return [...raw.entries()].map(([path, entry]) => {
    const stat = stats.get(path) ?? { added: 0, removed: 0, isBinary: false };
    const type = changeType(entry.status);
    const isText = !stat.isBinary && !entry.isSpecialMode && (type === "added" || type === "modified");
    return {
      path,
      changeType: type,
      isBinary: stat.isBinary,
      isSpecialMode: entry.isSpecialMode,
      linesAdded: stat.added,
      linesRemoved: stat.removed,
      content: isText ? (sources.contents.get(path) ?? null) : null,
      addedLines: added.get(path) ?? [],
    };
  });
}
