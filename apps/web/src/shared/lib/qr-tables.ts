/**
 * ISO/IEC 18004 tables for QR Code Versions 1-10, Error Correction Level M, Byte mode (spec 026 D-1(a)).
 */

export interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly ecPerBlock: number;
  readonly g1Blocks: number;
  readonly g1Data: number;
  readonly g2Blocks: number;
  readonly g2Data: number;
  readonly totalDataCodewords: number;
  readonly maxBytes: number;
  readonly countBits: number;
  readonly alignmentCenters: readonly number[];
  readonly versionInfo: number;
}

interface VersionRow {
  readonly version: number;
  readonly size: number;
  readonly ecPerBlock: number;
  readonly g1Blocks: number;
  readonly g1Data: number;
  readonly g2Blocks: number;
  readonly g2Data: number;
  readonly alignmentCenters: readonly number[];
  readonly versionInfo: number;
}

const MODE_AND_SHORT_COUNT_BITS = 12;
const MODE_AND_LONG_COUNT_BITS = 20;
const BITS_PER_BYTE = 8;
const LONG_COUNT_MIN_VERSION = 10;

const DECIMAL_RADIX = 10;

const ROWS: readonly VersionRow[] = [
  { version: 1, size: 21, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, alignmentCenters: parseCenters(""), versionInfo: 0 },
  { version: 2, size: 25, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, alignmentCenters: parseCenters("6,18"), versionInfo: 0 },
  { version: 3, size: 29, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, alignmentCenters: parseCenters("6,22"), versionInfo: 0 },
  { version: 4, size: 33, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, alignmentCenters: parseCenters("6,26"), versionInfo: 0 },
  { version: 5, size: 37, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, alignmentCenters: parseCenters("6,30"), versionInfo: 0 },
  { version: 6, size: 41, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, alignmentCenters: parseCenters("6,34"), versionInfo: 0 },
  { version: 7, size: 45, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, alignmentCenters: parseCenters("6,22,38"), versionInfo: 0x07c94 },
  { version: 8, size: 49, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, alignmentCenters: parseCenters("6,24,42"), versionInfo: 0x085bc },
  { version: 9, size: 53, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, alignmentCenters: parseCenters("6,26,46"), versionInfo: 0x09a99 },
  { version: 10, size: 57, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, alignmentCenters: parseCenters("6,28,50"), versionInfo: 0x0a4d3 },
];

function parseCenters(text: string): readonly number[] {
  if (text === "") return [];
  return text.split(",").map((part) => Number.parseInt(part, DECIMAL_RADIX));
}

function toSpec(row: VersionRow): QrVersionSpec {
  const totalDataCodewords = row.g1Blocks * row.g1Data + row.g2Blocks * row.g2Data;
  const headerBits = row.version >= LONG_COUNT_MIN_VERSION ? MODE_AND_LONG_COUNT_BITS : MODE_AND_SHORT_COUNT_BITS;
  const countBits = headerBits - MODE_AND_SHORT_COUNT_BITS + BITS_PER_BYTE;
  return { ...row, totalDataCodewords, countBits, maxBytes: Math.floor((totalDataCodewords * BITS_PER_BYTE - headerBits) / BITS_PER_BYTE) };
}

export const QR_VERSIONS_M: readonly QrVersionSpec[] = ROWS.map(toSpec);

export function selectQrVersion(byteLength: number): QrVersionSpec | null {
  for (const spec of QR_VERSIONS_M) {
    if (byteLength <= spec.maxBytes) return spec;
  }
  return null;
}
