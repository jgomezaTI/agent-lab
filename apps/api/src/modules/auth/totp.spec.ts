import { describe, expect, it } from "vitest";
import { decodeBase32, encodeBase32, generateTotpCode, generateTotpSecret, totpOtpAuthUri, verifyTotpCode } from "./totp.token.js";

describe("TOTP (RFC 6238, node:crypto)", () => {
  // RFC 6238 SHA1 test vector: secret "12345678901234567890" -> Base32 "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
  const rfcSecret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

  it("matches RFC 6238 SHA-1 test vectors", () => {
    expect(generateTotpCode(rfcSecret, 59_000)).toBe("287082");
    expect(generateTotpCode(rfcSecret, 1_111_111_109_000)).toBe("081804");
    expect(generateTotpCode(rfcSecret, 1_234_567_890_000)).toBe("005924");
  });

  it("verifies within +/-1 step window and rejects invalid codes or secrets", () => {
    const secret = generateTotpSecret();
    expect(decodeBase32(secret)?.length).toBe(20);
    expect(encodeBase32(Buffer.from("12345678901234567890"))).toBe(rfcSecret);
    const now = 1_766_000_000_000;
    const code = generateTotpCode(secret, now) ?? "";
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, code, now + 30_000)).toBe(true);
    expect(verifyTotpCode(secret, code, now + 90_000)).toBe(false);
    expect(verifyTotpCode(secret, "abcdef", now)).toBe(false);
    expect(verifyTotpCode("!!!", code, now)).toBe(false);
    expect(totpOtpAuthUri({ issuer: "AgentLab", accountName: "admin@mas.cl", secret })).toContain("otpauth://totp/AgentLab%3Aadmin%40mas.cl?secret=");
  });
});
