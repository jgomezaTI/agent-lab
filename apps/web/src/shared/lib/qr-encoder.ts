/**
 * Pure TypeScript QR Code encoder (ISO/IEC 18004): Byte mode (UTF-8), Error Correction Level M,
 * Versions 1-10, 0 external dependencies (spec 026 D-1(a), FR-001). Matrix layout lives in ./qr-matrix.
 */
import {
  buildFunctionPatternGrid,
  evaluatePenalty,
  placeDataBits,
  writeFormatInfo,
  type Grid,
} from "./qr-matrix";
import { selectQrVersion, type QrVersionSpec } from "./qr-tables";

export interface QrMatrix {
  readonly size: number;
  readonly modules: readonly (readonly boolean[])[];
}

export interface QrSvgData {
  readonly viewBoxSize: number;
  readonly path: string;
}

const GF_SIZE = 256;
const GF_POLY = 0x11d;
const BYTE_MASK = 0xff;
const BITS_PER_BYTE = 8;
const MODE_BYTE = 0b0100;
const MODE_BITS = 4;
const TERMINATOR_MAX_BITS = 4;
const PAD_BYTE_A = 0xec;
const PAD_BYTE_B = 0x11;
const MASK_COUNT = 8;
const DEFAULT_QUIET_ZONE = 4;
const MOD_TWO = 2;
const MOD_THREE = 3;

const MASK_PREDICATES: readonly ((row: number, col: number) => boolean)[] = [
  (row, col) => (row + col) % MOD_TWO === 0,
  (row) => row % MOD_TWO === 0,
  (_row, col) => col % MOD_THREE === 0,
  (row, col) => (row + col) % MOD_THREE === 0,
  (row, col) => (Math.floor(row / MOD_TWO) + Math.floor(col / MOD_THREE)) % MOD_TWO === 0,
  (row, col) => ((row * col) % MOD_TWO) + ((row * col) % MOD_THREE) === 0,
  (row, col) => (((row * col) % MOD_TWO) + ((row * col) % MOD_THREE)) % MOD_TWO === 0,
  (row, col) => (((row + col) % MOD_TWO) + ((row * col) % MOD_THREE)) % MOD_TWO === 0,
];

const GF_EXP: readonly number[] = (() => {
  const table = new Array<number>(GF_SIZE * MOD_TWO).fill(0);
  let value = 1;
  for (let i = 0; i < GF_SIZE - 1; i += 1) {
    table[i] = value;
    value <<= 1;
    if (value >= GF_SIZE) value ^= GF_POLY;
  }
  for (let i = GF_SIZE - 1; i < table.length; i += 1) table[i] = table[i - (GF_SIZE - 1)] ?? 0;
  return table;
})();

const GF_LOG: readonly number[] = (() => {
  const table = new Array<number>(GF_SIZE).fill(0);
  for (let i = 0; i < GF_SIZE - 1; i += 1) table[GF_EXP[i] ?? 0] = i;
  return table;
})();

function gfMultiply(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0)] ?? 0;
}

function generatorPolynomial(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      const coefficient = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coefficient;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMultiply(coefficient, GF_EXP[i] ?? 0);
    }
    poly = next;
  }
  return poly;
}

/** Reed-Solomon error correction codewords for one block. */
function reedSolomonRemainder(data: readonly number[], degree: number): number[] {
  const generator = generatorPolynomial(degree);
  const buffer = [...data, ...new Array<number>(degree).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const factor = buffer[i] ?? 0;
    if (factor === 0) continue;
    for (let j = 0; j < generator.length; j += 1) {
      buffer[i + j] = (buffer[i + j] ?? 0) ^ gfMultiply(generator[j] ?? 0, factor);
    }
  }
  return buffer.slice(data.length).map((value) => value & BYTE_MASK);
}

class BitBuffer {
  readonly bits: boolean[] = [];

  append(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i -= 1) this.bits.push(((value >>> i) & 1) === 1);
  }
}

function buildDataCodewords(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const buffer = new BitBuffer();
  buffer.append(MODE_BYTE, MODE_BITS);
  buffer.append(bytes.length, spec.countBits);
  for (const byte of bytes) buffer.append(byte, BITS_PER_BYTE);
  const capacityBits = spec.totalDataCodewords * BITS_PER_BYTE;
  buffer.append(0, Math.min(TERMINATOR_MAX_BITS, capacityBits - buffer.bits.length));
  while (buffer.bits.length % BITS_PER_BYTE !== 0) buffer.bits.push(false);
  const codewords: number[] = [];
  for (let i = 0; i < buffer.bits.length; i += BITS_PER_BYTE) {
    let byte = 0;
    for (let j = 0; j < BITS_PER_BYTE; j += 1) byte = (byte << 1) | (buffer.bits[i + j] === true ? 1 : 0);
    codewords.push(byte);
  }
  for (let pad = 0; codewords.length < spec.totalDataCodewords; pad += 1) {
    codewords.push(pad % MOD_TWO === 0 ? PAD_BYTE_A : PAD_BYTE_B);
  }
  return codewords;
}

function splitBlocks(data: readonly number[], spec: QrVersionSpec): number[][] {
  const blocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks + spec.g2Blocks; i += 1) {
    const length = i < spec.g1Blocks ? spec.g1Data : spec.g2Data;
    blocks.push(data.slice(offset, offset + length));
    offset += length;
  }
  return blocks;
}

function interleave(blocks: readonly (readonly number[])[], index: (block: readonly number[]) => number | undefined): number[] {
  const longest = Math.max(...blocks.map((block) => block.length));
  const out: number[] = [];
  for (let i = 0; i < longest; i += 1) {
    for (const block of blocks) {
      const value = index(block) === undefined ? undefined : block[i];
      if (value !== undefined) out.push(value);
    }
  }
  return out;
}

function buildCodewords(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const dataBlocks = splitBlocks(buildDataCodewords(bytes, spec), spec);
  const ecBlocks = dataBlocks.map((block) => reedSolomonRemainder(block, spec.ecPerBlock));
  const data = interleave(dataBlocks, (block) => block.length);
  const ec = interleave(ecBlocks, (block) => block.length);
  return [...data, ...ec];
}

function cloneWithMask(base: Grid, mask: number): Grid {
  const predicate = MASK_PREDICATES[mask];
  const modules = base.modules.map((row, r) =>
    row.map((isModuleDark, c) => {
      if (base.reserved[r]?.[c] === true) return isModuleDark;
      return predicate?.(r, c) === true ? !isModuleDark : isModuleDark;
    }),
  );
  const copy: Grid = { size: base.size, modules, reserved: base.reserved.map((row) => [...row]) };
  writeFormatInfo(copy, mask);
  return copy;
}

/** Encodes a UTF-8 string into an ISO/IEC 18004 Level-M QR matrix (versions 1-10), or null if out of capacity. */
export function encodeQrMatrix(text: string): QrMatrix | null {
  if (text.length === 0) return null;
  const bytes = new TextEncoder().encode(text);
  const spec = selectQrVersion(bytes.length);
  if (spec === null) return null;
  const base = buildFunctionPatternGrid(spec);
  placeDataBits(base, buildCodewords(bytes, spec));

  let best: Grid = cloneWithMask(base, 0);
  let bestScore = evaluatePenalty(best);
  for (let mask = 1; mask < MASK_COUNT; mask += 1) {
    const candidate = cloneWithMask(base, mask);
    const score = evaluatePenalty(candidate);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return { size: best.size, modules: best.modules };
}

/** Builds one SVG path covering every dark module, offset by the quiet zone (4 modules by default). */
export function qrSvgPath(matrix: QrMatrix, quietZone: number = DEFAULT_QUIET_ZONE): QrSvgData {
  const parts: string[] = [];
  matrix.modules.forEach((row, r) => {
    row.forEach((isDark, c) => {
      if (isDark) parts.push(`M${String(c + quietZone)} ${String(r + quietZone)}h1v1h-1z`);
    });
  });
  return { viewBoxSize: matrix.size + quietZone * MOD_TWO, path: parts.join("") };
}

