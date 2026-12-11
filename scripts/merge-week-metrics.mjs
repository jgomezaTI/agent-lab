/**
 * Junta los JSONL de los artefactos de la semana y arma harness.md.
 * El workflow semanal publica el resultado en la rama metrics. Este script no hace push.
 *
 *   node scripts/merge-week-metrics.mjs --self-test
 *   node scripts/merge-week-metrics.mjs --out dir archivo.jsonl ...
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeLines } from "./harness-collect.mjs";
import { recordsFrom, trendFrom } from "./harness-metrics.mjs";
import { renderHarness } from "./harness-report.mjs";

const BYTES_PER_KIBIBYTE = 1024;
const MAX_ARTIFACT_KIBIBYTES = 256;
export const MAX_ARTIFACT_BYTES = MAX_ARTIFACT_KIBIBYTES * BYTES_PER_KIBIBYTE;
const MAX_JSONL_LINES = 400;
const MAX_STRING_CHARS = 200;
const CONTROL_OR_MARKDOWN = /[\u0000-\u001F\u007F`|]/;

const REQUIRED_STRINGS = ["gate", "feature", "phase", "at"];

function assertString(value, label) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_STRING_CHARS) {
    throw new Error(`${label} no cumple el esquema`);
  }
  if (CONTROL_OR_MARKDOWN.test(value)) throw new Error(`${label} trae caracteres de control`);
}

function assertTree(value, label) {
  if (typeof value === "string") {
    assertString(value, label);
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${label} no es un número finito`);
    return;
  }
  if (typeof value === "boolean" || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) assertTree(item, label);
    return;
  }
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      assertString(key, label);
      assertTree(item, label);
    }
    return;
  }
  throw new Error(`${label} tiene un tipo no admitido`);
}

export function acceptTelemetry(text) {
  if (Buffer.byteLength(text, "utf8") > MAX_ARTIFACT_BYTES) throw new Error("el artefacto supera el tamaño máximo");
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length > MAX_JSONL_LINES) throw new Error("el artefacto supera el máximo de líneas");
  for (const line of lines) {
    const row = JSON.parse(line);
    if (row === null || typeof row !== "object" || Array.isArray(row)) throw new Error("cada línea es un objeto");
    for (const key of REQUIRED_STRINGS) assertString(row[key], key);
    if (typeof row.ok !== "boolean") throw new Error("ok no es booleano");
    assertTree(row, "registro");
  }
  return lines;
}

export function mergeParts(parts) {
  return parts.reduce((acc, lines) => mergeLines(acc, lines), []);
}

export function writeMetrics(dir, lines) {
  mkdirSync(dir, { recursive: true });
  const jsonl = lines.length ? `${lines.join("\n")}\n` : "";
  writeFileSync(join(dir, "runs.jsonl"), jsonl, "utf8");
  writeFileSync(join(dir, "harness.md"), renderHarness(recordsFrom(lines)), "utf8");
}

function linesOf(path) {
  const bytes = statSync(path).size;
  if (bytes > MAX_ARTIFACT_BYTES) throw new Error(`${path} supera el tamaño máximo`);
  return acceptTelemetry(readFileSync(path, "utf8"));
}

function selfTest() {
  const lines = mergeParts([
    ['{"gate":"lint","byRule":{"max-lines":1},"at":"2026-11-02T00:00:00Z","feature":"a","ok":true,"phase":"ci","round":1,"durationMs":1}'],
    ['{"gate":"lint","byRule":{"max-lines":1},"at":"2026-11-02T00:00:00Z","feature":"a","ok":true,"phase":"ci","round":1,"durationMs":1}', '{"gate":"lint-fast","byRule":{"complexity":1},"at":"2026-11-03T00:00:00Z","feature":"a","ok":true,"phase":"ci","round":1,"durationMs":1}'],
  ]);
  if (lines.length !== 2) {
    console.error(lines);
    process.exit(1);
  }
  const markdown = trendFrom(`${lines[0]}\n`, [lines[1]]);
  if (!markdown.includes("max-lines") || !markdown.includes("complexity")) process.exit(1);
  const sample = '{"gate":"lint","feature":"a","phase":"ci","at":"2026-11-02T00:00:00Z","ok":true,"round":1,"durationMs":1}';
  if (acceptTelemetry(`${sample}\n`).length !== 1) process.exit(1);
  let rejected = false;
  try {
    acceptTelemetry('{"gate":"lint|x","feature":"a","phase":"ci","at":"2026-11-02T00:00:00Z","ok":true}');
  } catch {
    rejected = true;
  }
  if (!rejected) process.exit(1);
  console.log("merge-week-metrics self-test ok");
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invoked && process.argv.includes("--self-test")) selfTest();
else if (invoked) {
  const outFlag = process.argv.indexOf("--out");
  const out = outFlag === -1 ? "" : process.argv[outFlag + 1];
  const files = process.argv.slice(2).filter((arg, index, all) => arg !== "--out" && all[index - 1] !== "--out");
  if (!out) {
    console.error("uso: merge-week-metrics.mjs --out dir archivo.jsonl ...");
    process.exit(1);
  }
  writeMetrics(out, files.length ? mergeParts(files.map(linesOf)) : []);
}
