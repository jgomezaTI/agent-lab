import { describe, expect, it } from "vitest";
import { formatDate, formatNumber, formatRut, formatShortDateTime } from "./format";

describe("es-CL", () => {
  it("formats a RUT", () => {
    expect(formatRut("123456785")).toBe("12.345.678-5");
  });
  it("formats a date", () => {
    expect(formatDate(new Date("2026-11-13T00:00:00Z"), "es-CL")).toContain("13");
  });
  it("020 AC-10 formats a short date and time for narrow tables, in Chile time and without the year", () => {
    const short = formatShortDateTime("2026-12-16T00:34:00Z", "es-CL");
    expect(short).toBe("15-12 21:34");
  });
  it("formats a number", () => {
    expect(formatNumber(1234.5, "es-CL")).toBe("1.234,5");
  });
});
