import { describe, expect, it } from "vitest";
import { decodeQrMatrix } from "./qr-decoder-for-test";
import { encodeQrMatrix, qrSvgPath } from "./qr-encoder";

describe("026 AC-01 026 AC-29 pure TypeScript QR encoder (ISO/IEC 18004 Level M, versions 1-10)", () => {
  it("026 AC-01 encodes short and typical otpauth URIs into valid square matrices with finder patterns", () => {
    const short = encodeQrMatrix("HELLO");
    expect(short?.size).toBe(21);

    const uri = "otpauth://totp/AgentLab:javier@masconsultores.cl?secret=JBSWY3DPEHPK3PXP&issuer=AgentLab";
    const matrix = encodeQrMatrix(uri);
    expect(matrix).not.toBeNull();
    if (matrix === null) return;
    expect(matrix.size).toBeGreaterThanOrEqual(33);
    expect(matrix.modules[0]?.slice(0, 7)).toEqual([true, true, true, true, true, true, true]);
    expect(matrix.modules[6]?.slice(0, 7)).toEqual([true, true, true, true, true, true, true]);
    expect(matrix.modules[3]?.[3]).toBe(true);
    const svg = qrSvgPath(matrix);
    expect(svg.viewBoxSize).toBe(matrix.size + 8);
    expect(svg.path.startsWith("M")).toBe(true);
  });

  it("026 AC-01 returns null for empty input or payloads exceeding version 10 capacity", () => {
    expect(encodeQrMatrix("")).toBeNull();
    expect(encodeQrMatrix("A".repeat(300))).toBeNull();
  });
});

describe("026 AC-01 the encoded QR decodes back to the original text", () => {
  it("026 AC-01 decodes every otpauth URI length across versions 1-10 with level M and valid Reed-Solomon syndromes", () => {
    const samples: string[] = ["HELLO", "ñandú código áéí", "otpauth://totp/AgentLab:admin@mas.cl?secret=JBSWY3DPEHPK3PXP&issuer=AgentLab"];
    for (let length = 1; length <= 213; length += 1) {
      samples.push(("otpauth://totp/AgentLab:user" + String(length) + "@mas.cl?secret=JBSWY3DPEHPK3PXP&issuer=AgentLab&x=" + "q".repeat(length)).slice(0, length));
    }
    const sizes = new Set<number>();
    for (const text of samples) {
      const matrix = encodeQrMatrix(text);
      expect(matrix).not.toBeNull();
      if (matrix === null) continue;
      sizes.add(matrix.size);
      const decoded = decodeQrMatrix(matrix);
      expect(decoded?.text).toBe(text);
      expect(decoded?.isLevelM).toBe(true);
    }
    expect([...sizes].sort((a, b) => a - b)).toEqual([21, 25, 29, 33, 37, 41, 45, 49, 53, 57]);
  });
});
