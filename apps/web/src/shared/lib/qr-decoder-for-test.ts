/**
 * Test-only QR decoder (ISO/IEC 18004, byte mode, level M, versions 1-10) used to prove that the
 * rendered QR matrix decodes back to the original text (spec 026 AC-01). Not imported by product code.
 */
import type { QrMatrix } from "./qr-encoder";
import { QR_VERSIONS_M } from "./qr-tables";

interface BlockGroup {
  readonly blocks: number;
  readonly dataCodewords: number;
}

interface VersionLayout {
  readonly ecPerBlock: number;
  readonly groups: readonly BlockGroup[];
}

const LAYOUTS: Readonly<Record<number, VersionLayout>> = {
  1: { ecPerBlock: 10, groups: [{ blocks: 1, dataCodewords: 16 }] },
  2: { ecPerBlock: 16, groups: [{ blocks: 1, dataCodewords: 28 }] },
  3: { ecPerBlock: 26, groups: [{ blocks: 1, dataCodewords: 44 }] },
  4: { ecPerBlock: 18, groups: [{ blocks: 2, dataCodewords: 32 }] },
  5: { ecPerBlock: 24, groups: [{ blocks: 2, dataCodewords: 43 }] },
  6: { ecPerBlock: 16, groups: [{ blocks: 4, dataCodewords: 27 }] },
  7: { ecPerBlock: 18, groups: [{ blocks: 4, dataCodewords: 31 }] },
  8: { ecPerBlock: 22, groups: [{ blocks: 2, dataCodewords: 38 }, { blocks: 2, dataCodewords: 39 }] },
  9: { ecPerBlock: 22, groups: [{ blocks: 3, dataCodewords: 36 }, { blocks: 2, dataCodewords: 37 }] },
  10: { ecPerBlock: 26, groups: [{ blocks: 4, dataCodewords: 43 }, { blocks: 1, dataCodewords: 44 }] },
};

const GF_SIZE = 256;
const GF_POLY = 0x11d;
const FORMAT_MASK = 0x5412;
const FORMAT_DATA_SHIFT = 10;
const EC_LEVEL_M = 0;
const TIMING_INDEX = 6;
const FORMAT_INDEX = 8;
const MOD_THREE = 3;
const ALIGN_SPAN = 5;
const TOP_RIGHT_FINDER_OFFSET = 7;
const VERSION_INFO_ROWS = 6;
const VERSION_INFO_COLS = 3;
const VERSION_INFO_OFFSET = 11;
const FORMAT_SPLIT = 5;
const EC_LEVEL_SHIFT = 13;
const MASK_BITS = 7;
const SIZE_BASE = 17;
const SIZE_STEP = 4;
const LONG_COUNT_BITS = 16;
const PAIR_WIDTH = 2;
const BITS_PER_BYTE = 8;
const MODE_BYTE = 0b0100;
const MODE_BITS = 4;
const LONG_COUNT_MIN_VERSION = 10;
const VERSION_INFO_MIN = 7;
const FINDER_RESERVED = 8;

type BoolGrid = boolean[][];

/** Multiplies in GF(256) with the QR field polynomial, by shift-and-add (no lookup tables). */
function gfMultiply(a: number, b: number): number {
  let result = 0;
  let left = a;
  let right = b;
  while (right > 0) {
    if ((right & 1) === 1) result ^= left;
    right >>>= 1;
    left <<= 1;
    if (left >= GF_SIZE) left ^= GF_POLY;
  }
  return result;
}

function gfPower(exponent: number): number {
  let result = 1;
  for (let i = 0; i < exponent; i += 1) result = gfMultiply(result, PAIR_WIDTH);
  return result;
}

/** True when every Reed-Solomon syndrome of the block (data + EC) is zero. */
function hasValidSyndromes(codewords: readonly number[], ecCount: number): boolean {
  for (let i = 0; i < ecCount; i += 1) {
    let value = 0;
    for (const codeword of codewords) value = gfMultiply(value, gfPower(i)) ^ codeword;
    if (value !== 0) return false;
  }
  return true;
}

interface Area {
  readonly top: number;
  readonly left: number;
  readonly span: number;
}

function markArea(grid: BoolGrid, area: Area, size: number): void {
  const { top, left, span } = area;
  for (let r = top; r < top + span; r += 1) {
    for (let c = left; c < left + span; c += 1) {
      const row = grid[r];
      if (row !== undefined && r >= 0 && c >= 0 && r < size && c < size) row[c] = true;
    }
  }
}

function mark(map: BoolGrid, row: number, col: number): void {
  const line = map[row];
  if (line !== undefined && col >= 0 && col < line.length) line[col] = true;
}

function markTimingAndFormat(map: BoolGrid, size: number): void {
  for (let i = 0; i < size; i += 1) {
    mark(map, TIMING_INDEX, i);
    mark(map, i, TIMING_INDEX);
  }
  for (let i = 0; i < FINDER_RESERVED; i += 1) {
    mark(map, size - 1 - i, TIMING_INDEX + PAIR_WIDTH);
    mark(map, TIMING_INDEX + PAIR_WIDTH, size - 1 - i);
  }
}

function markAlignment(map: BoolGrid, size: number, centers: readonly number[]): void {
  for (const r of centers) {
    for (const c of centers) {
      const isFinderCorner = (r === TIMING_INDEX && c === TIMING_INDEX) || (r === TIMING_INDEX && c === size - TOP_RIGHT_FINDER_OFFSET) || (r === size - TOP_RIGHT_FINDER_OFFSET && c === TIMING_INDEX);
      if (!isFinderCorner) markArea(map, { top: r - PAIR_WIDTH, left: c - PAIR_WIDTH, span: ALIGN_SPAN }, size);
    }
  }
}

function markVersionInfo(map: BoolGrid, size: number, version: number): void {
  if (version < VERSION_INFO_MIN) return;
  for (let i = 0; i < VERSION_INFO_ROWS; i += 1) {
    for (let j = 0; j < VERSION_INFO_COLS; j += 1) {
      mark(map, i, size - VERSION_INFO_OFFSET + j);
      mark(map, size - VERSION_INFO_OFFSET + j, i);
    }
  }
}

function buildFunctionMap(size: number, version: number): BoolGrid {
  const map: BoolGrid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  markArea(map, { top: -1, left: -1, span: FINDER_RESERVED + 1 }, size);
  markArea(map, { top: -1, left: size - FINDER_RESERVED, span: FINDER_RESERVED + 1 }, size);
  markArea(map, { top: size - FINDER_RESERVED, left: -1, span: FINDER_RESERVED + 1 }, size);
  markTimingAndFormat(map, size);
  markAlignment(map, size, QR_VERSIONS_M[version - 1]?.alignmentCenters ?? []);
  markVersionInfo(map, size, version);
  return map;
}

const MASKS: readonly ((row: number, col: number) => boolean)[] = [
  (row, col) => (row + col) % PAIR_WIDTH === 0,
  (row) => row % PAIR_WIDTH === 0,
  (_row, col) => col % MOD_THREE === 0,
  (row, col) => (row + col) % MOD_THREE === 0,
  (row, col) => (Math.floor(row / PAIR_WIDTH) + Math.floor(col / MOD_THREE)) % PAIR_WIDTH === 0,
  (row, col) => ((row * col) % PAIR_WIDTH) + ((row * col) % MOD_THREE) === 0,
  (row, col) => (((row * col) % PAIR_WIDTH) + ((row * col) % MOD_THREE)) % PAIR_WIDTH === 0,
  (row, col) => (((row + col) % PAIR_WIDTH) + ((row * col) % MOD_THREE)) % PAIR_WIDTH === 0,
];

interface FormatInfo {
  readonly ecLevel: number;
  readonly mask: number;
}

function readFormatInfo(modules: readonly (readonly boolean[])[]): FormatInfo {
  const bits: boolean[] = [];
  for (let i = 0; i <= FORMAT_SPLIT; i += 1) bits.push(modules[i]?.[FORMAT_INDEX] === true);
  bits.push(modules[FORMAT_INDEX - 1]?.[FORMAT_INDEX] === true, modules[FORMAT_INDEX]?.[FORMAT_INDEX] === true, modules[FORMAT_INDEX]?.[FORMAT_INDEX - 1] === true);
  for (let i = FORMAT_SPLIT; i >= 0; i -= 1) bits.push(modules[FORMAT_INDEX]?.[i] === true);
  let value = 0;
  bits.forEach((isBitSet, index) => {
    if (isBitSet) value |= 1 << index;
  });
  value ^= FORMAT_MASK;
  return { ecLevel: value >>> EC_LEVEL_SHIFT, mask: (value >>> FORMAT_DATA_SHIFT) & MASK_BITS };
}

interface ColumnPairInput {
  readonly matrix: QrMatrix;
  readonly functionMap: BoolGrid;
  readonly mask: number;
  readonly col: number;
  readonly isUpward: boolean;
}

function readColumnPair({ matrix, functionMap, mask, col, isUpward }: ColumnPairInput): boolean[] {
  const { size, modules } = matrix;
  const predicate = MASKS[mask];
  const bits: boolean[] = [];
  for (let k = 0; k < size; k += 1) {
    const row = isUpward ? size - 1 - k : k;
    for (const c of [col, col - 1]) {
      if (functionMap[row]?.[c] === true) continue;
      bits.push((modules[row]?.[c] === true) !== (predicate?.(row, c) === true));
    }
  }
  return bits;
}

function readRawBits(matrix: QrMatrix, functionMap: BoolGrid, mask: number): boolean[] {
  const { size } = matrix;
  const bits: boolean[] = [];
  let isUpward = true;
  for (let right = size - 1; right >= 1; right -= PAIR_WIDTH) {
    const col = right === TIMING_INDEX ? right - 1 : right;
    bits.push(...readColumnPair({ matrix, functionMap, mask, col, isUpward }));
    isUpward = !isUpward;
    if (right === TIMING_INDEX) right -= 1;
  }
  return bits;
}

function bitsToCodewords(bits: readonly boolean[]): number[] {
  const codewords: number[] = [];
  for (let i = 0; i + BITS_PER_BYTE <= bits.length; i += BITS_PER_BYTE) {
    let value = 0;
    for (let j = 0; j < BITS_PER_BYTE; j += 1) value = (value << 1) | (bits[i + j] === true ? 1 : 0);
    codewords.push(value);
  }
  return codewords;
}

interface Block {
  readonly dataLength: number;
  readonly data: number[];
  readonly ec: number[];
}

function deinterleave(codewords: readonly number[], layout: VersionLayout): Block[] {
  const blocks: Block[] = [];
  for (const group of layout.groups) {
    for (let i = 0; i < group.blocks; i += 1) blocks.push({ dataLength: group.dataCodewords, data: [], ec: [] });
  }
  let index = 0;
  const longest = Math.max(...blocks.map((block) => block.dataLength));
  for (let i = 0; i < longest; i += 1) {
    for (const block of blocks) {
      if (i < block.dataLength) block.data.push(codewords[index++] ?? 0);
    }
  }
  for (let i = 0; i < layout.ecPerBlock; i += 1) {
    for (const block of blocks) block.ec.push(codewords[index++] ?? 0);
  }
  return blocks;
}

class BitReader {
  private position = 0;
  private readonly bits: boolean[] = [];

  constructor(codewords: readonly number[]) {
    for (const codeword of codewords) {
      for (let j = BITS_PER_BYTE - 1; j >= 0; j -= 1) this.bits.push(((codeword >>> j) & 1) === 1);
    }
  }

  read(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      value = (value << 1) | (this.bits[this.position] === true ? 1 : 0);
      this.position += 1;
    }
    return value;
  }
}

export interface DecodedQr {
  readonly text: string;
  readonly mask: number;
  readonly isLevelM: boolean;
  readonly isReedSolomonValid: boolean;
}

/** Decodes a QR matrix produced by the encoder; returns null for unsupported sizes or modes. */
export function decodeQrMatrix(matrix: QrMatrix): DecodedQr | null {
  const version = (matrix.size - SIZE_BASE) / SIZE_STEP;
  const layout = LAYOUTS[version];
  if (layout === undefined) return null;
  const format = readFormatInfo(matrix.modules);
  const functionMap = buildFunctionMap(matrix.size, version);
  const blocks = deinterleave(bitsToCodewords(readRawBits(matrix, functionMap, format.mask)), layout);
  const isReedSolomonValid = blocks.every((block) => hasValidSyndromes([...block.data, ...block.ec], layout.ecPerBlock));
  const reader = new BitReader(blocks.flatMap((block) => block.data));
  if (reader.read(MODE_BITS) !== MODE_BYTE) return null;
  const length = reader.read(version >= LONG_COUNT_MIN_VERSION ? LONG_COUNT_BITS : BITS_PER_BYTE);
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) bytes[i] = reader.read(BITS_PER_BYTE);
  return { text: new TextDecoder().decode(bytes), mask: format.mask, isLevelM: format.ecLevel === EC_LEVEL_M, isReedSolomonValid };
}
