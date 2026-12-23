import type { QrVersionSpec } from "./qr-tables";

const FINDER_SIZE = 7;
const FINDER_CENTER = 3;
const ALIGN_RADIUS = 2;
const TIMING_INDEX = 6;
const DARK_MODULE_SCALE = 4;
const DARK_MODULE_OFFSET = 9;
const FORMAT_ROW = 8;
const FORMAT_MASK = 0x5412;
const FORMAT_EC_M = 0;
const FORMAT_EC_SHIFT = 3;
const FORMAT_REM_BITS = 10;
const FORMAT_REM_SHIFT = 9;
const FORMAT_GENERATOR = 0x537;
const FORMAT_BITS = 15;
const FORMAT_SPLIT_A = 5;
const FORMAT_SPLIT_B = 7;
const FORMAT_SPLIT_C = 8;
const FORMAT_SPLIT_D = 9;
const VERSION_MIN_INFO = 7;
const VERSION_BITS = 18;
const VERSION_COL_COUNT = 3;
const VERSION_OFFSET = 11;
const BYTE_SHIFT = 3;
const BIT_MAX_INDEX = 7;
const PAIR_WIDTH = 2;
const PENALTY_RUN_THRESHOLD = 5;
const PENALTY_RUN_BASE = 3;
const PENALTY_BLOCK = 3;
const PENALTY_FINDER = 40;
const PERCENT_FULL = 100;
const PERCENT_HALF = 50;
const PENALTY_BALANCE_STEP = 5;
const PENALTY_BALANCE_WEIGHT = 10;

export interface Grid {
  readonly size: number;
  readonly modules: boolean[][];
  readonly reserved: boolean[][];
}

interface Cell {
  readonly row: number;
  readonly col: number;
}

function createGrid(size: number): Grid {
  return {
    size,
    modules: Array.from({ length: size }, () => new Array<boolean>(size).fill(false)),
    reserved: Array.from({ length: size }, () => new Array<boolean>(size).fill(false)),
  };
}

function setModule(grid: Grid, cell: Cell, isDark: boolean): void {
  const modRow = grid.modules[cell.row];
  const resRow = grid.reserved[cell.row];
  if (modRow === undefined || resRow === undefined) return;
  modRow[cell.col] = isDark;
  resRow[cell.col] = true;
}

function isFinderDark(dr: number, dc: number): boolean {
  const dist = Math.max(Math.abs(dr - FINDER_CENTER), Math.abs(dc - FINDER_CENTER));
  return dist <= 1 || dist === FINDER_CENTER;
}

function drawFinder(grid: Grid, top: number, left: number): void {
  for (let dr = -1; dr <= FINDER_SIZE; dr += 1) {
    for (let dc = -1; dc <= FINDER_SIZE; dc += 1) {
      const row = top + dr;
      const col = left + dc;
      if (row >= 0 && row < grid.size && col >= 0 && col < grid.size) {
        setModule(grid, { row, col }, isFinderDark(dr, dc));
      }
    }
  }
}

function drawAlignment(grid: Grid, centerRow: number, centerCol: number): void {
  if (grid.reserved[centerRow]?.[centerCol] === true) return;
  for (let dr = -ALIGN_RADIUS; dr <= ALIGN_RADIUS; dr += 1) {
    for (let dc = -ALIGN_RADIUS; dc <= ALIGN_RADIUS; dc += 1) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setModule(grid, { row: centerRow + dr, col: centerCol + dc }, dist !== 1);
    }
  }
}

function drawTimingAndDarkModule(grid: Grid, version: number): void {
  for (let i = FINDER_SIZE + 1; i < grid.size - FINDER_SIZE - 1; i += 1) {
    const isDark = i % PAIR_WIDTH === 0;
    setModule(grid, { row: TIMING_INDEX, col: i }, isDark);
    setModule(grid, { row: i, col: TIMING_INDEX }, isDark);
  }
  setModule(grid, { row: DARK_MODULE_SCALE * version + DARK_MODULE_OFFSET, col: TIMING_INDEX }, true);
}

function reserveFormatAreas(grid: Grid): void {
  for (let i = 0; i <= FORMAT_ROW; i += 1) {
    if (grid.reserved[FORMAT_ROW]?.[i] === false) setModule(grid, { row: FORMAT_ROW, col: i }, false);
    if (grid.reserved[i]?.[FORMAT_ROW] === false) setModule(grid, { row: i, col: FORMAT_ROW }, false);
  }
  for (let i = 0; i < FORMAT_ROW; i += 1) {
    setModule(grid, { row: FORMAT_ROW, col: grid.size - 1 - i }, false);
    if (i < FINDER_SIZE) setModule(grid, { row: grid.size - 1 - i, col: FORMAT_ROW }, false);
  }
}

function drawVersionInfo(grid: Grid, spec: QrVersionSpec): void {
  if (spec.version < VERSION_MIN_INFO) return;
  const bits = spec.versionInfo;
  for (let i = 0; i < VERSION_BITS; i += 1) {
    const isDark = ((bits >>> i) & 1) === 1;
    const a = Math.floor(i / VERSION_COL_COUNT);
    const b = grid.size - VERSION_OFFSET + (i % VERSION_COL_COUNT);
    setModule(grid, { row: a, col: b }, isDark);
    setModule(grid, { row: b, col: a }, isDark);
  }
}

export function buildFunctionPatternGrid(spec: QrVersionSpec): Grid {
  const grid = createGrid(spec.size);
  drawFinder(grid, 0, 0);
  drawFinder(grid, 0, spec.size - FINDER_SIZE);
  drawFinder(grid, spec.size - FINDER_SIZE, 0);
  for (const r of spec.alignmentCenters) {
    for (const c of spec.alignmentCenters) drawAlignment(grid, r, c);
  }
  drawTimingAndDarkModule(grid, spec.version);
  reserveFormatAreas(grid);
  drawVersionInfo(grid, spec);
  return grid;
}

interface PlacementState {
  bitIndex: number;
  isUpward: boolean;
  readonly codewords: readonly number[];
}

function bitAt(codewords: readonly number[], bitIndex: number): boolean {
  const byteIndex = bitIndex >>> BYTE_SHIFT;
  const byte = codewords[byteIndex];
  if (byte === undefined) return false;
  return ((byte >>> (BIT_MAX_INDEX - (bitIndex & BIT_MAX_INDEX))) & 1) === 1;
}

function placeColumnPair(grid: Grid, col: number, state: PlacementState): number {
  let bitIndex = state.bitIndex;
  for (let i = 0; i < grid.size; i += 1) {
    const row = state.isUpward ? grid.size - 1 - i : i;
    for (let dx = 0; dx < PAIR_WIDTH; dx += 1) {
      const c = col - dx;
      if (grid.reserved[row]?.[c] !== false) continue;
      const modRow = grid.modules[row];
      if (modRow !== undefined) modRow[c] = bitAt(state.codewords, bitIndex);
      bitIndex += 1;
    }
  }
  return bitIndex;
}

export function placeDataBits(grid: Grid, codewords: readonly number[]): void {
  const state = { bitIndex: 0, isUpward: true, codewords };
  for (let right = grid.size - 1; right >= 1; right -= PAIR_WIDTH) {
    const col = right === TIMING_INDEX ? right - 1 : right;
    state.bitIndex = placeColumnPair(grid, col, state);
    state.isUpward = !state.isUpward;
    if (right === TIMING_INDEX) right -= 1;
  }
}

function formatBitsForMask(mask: number): number {
  const data = (FORMAT_EC_M << FORMAT_EC_SHIFT) | mask;
  let rem = data;
  for (let i = 0; i < FORMAT_REM_BITS; i += 1) {
    rem = (rem << 1) ^ ((rem >>> FORMAT_REM_SHIFT) * FORMAT_GENERATOR);
  }
  return ((data << FORMAT_REM_BITS) | rem) ^ FORMAT_MASK;
}

function writeFormatPair(grid: Grid, i: number, isDark: boolean): void {
  const size = grid.size;
  let rowA = FORMAT_ROW;
  if (i <= FORMAT_SPLIT_A) rowA = i;
  else if (i <= FORMAT_SPLIT_B) rowA = i + 1;
  let colA = FORMAT_ROW - (i - FORMAT_SPLIT_B) - (i >= FORMAT_SPLIT_D ? 1 : 0);
  if (i <= FORMAT_SPLIT_B) colA = FORMAT_ROW;
  setModule(grid, { row: rowA, col: colA }, isDark);
  const rowB = i < FORMAT_SPLIT_C ? FORMAT_ROW : size - FORMAT_BITS + i;
  const colB = i < FORMAT_SPLIT_C ? size - 1 - i : FORMAT_ROW;
  setModule(grid, { row: rowB, col: colB }, isDark);
}

export function writeFormatInfo(grid: Grid, mask: number): void {
  const bits = formatBitsForMask(mask);
  for (let i = 0; i < FORMAT_BITS; i += 1) {
    writeFormatPair(grid, i, ((bits >>> i) & 1) === 1);
  }
}

function penaltyRuns(line: readonly boolean[]): number {
  let score = 0;
  let isRunDark = line[0] ?? false;
  let runLen = 0;
  for (const isCellDark of line) {
    if (isCellDark === isRunDark) {
      runLen += 1;
    } else {
      if (runLen >= PENALTY_RUN_THRESHOLD) score += PENALTY_RUN_BASE + (runLen - PENALTY_RUN_THRESHOLD);
      isRunDark = isCellDark;
      runLen = 1;
    }
  }
  if (runLen >= PENALTY_RUN_THRESHOLD) score += PENALTY_RUN_BASE + (runLen - PENALTY_RUN_THRESHOLD);
  return score;
}

function penaltyFinderPattern(line: readonly boolean[]): number {
  let score = 0;
  const patternA = [true, false, true, true, true, false, true, false, false, false, false];
  const patternB = [false, false, false, false, true, false, true, true, true, false, true];
  for (let i = 0; i <= line.length - patternA.length; i += 1) {
    const isMatchA = patternA.every((isPatternDark, k) => line[i + k] === isPatternDark);
    const isMatchB = patternB.every((isPatternDark, k) => line[i + k] === isPatternDark);
    if (isMatchA || isMatchB) score += PENALTY_FINDER;
  }
  return score;
}

function isSameBlock(modules: readonly (readonly boolean[])[], r: number, c: number): boolean {
  const isDark = modules[r]?.[c] === true;
  return modules[r]?.[c + 1] === isDark && modules[r + 1]?.[c] === isDark && modules[r + 1]?.[c + 1] === isDark;
}

function penaltyBlocksAndBalance(modules: readonly (readonly boolean[])[], size: number): number {
  let score = 0;
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r]?.[c] === true) darkCount += 1;
      if (r < size - 1 && c < size - 1 && isSameBlock(modules, r, c)) score += PENALTY_BLOCK;
    }
  }
  const percent = (darkCount * PERCENT_FULL) / (size * size);
  return score + Math.floor(Math.abs(percent - PERCENT_HALF) / PENALTY_BALANCE_STEP) * PENALTY_BALANCE_WEIGHT;
}

export function evaluatePenalty(grid: Grid): number {
  let score = penaltyBlocksAndBalance(grid.modules, grid.size);
  for (let i = 0; i < grid.size; i += 1) {
    const row = grid.modules[i] ?? [];
    const col = grid.modules.map((r) => r[i] === true);
    score += penaltyRuns(row) + penaltyRuns(col) + penaltyFinderPattern(row) + penaltyFinderPattern(col);
  }
  return score;
}
