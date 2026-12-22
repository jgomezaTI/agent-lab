import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { SystemIdGenerator } from "../platform/index.js";
import { TotpCipherService } from "./totp-cipher.service.js";

const VAULT_KEY = "a1".repeat(32);
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("TotpCipherService (AES-256-GCM at rest)", () => {
  it("encrypts and decrypts TOTP secrets with random IV and per-user AAD", () => {
    const cipher = new TotpCipherService(new ConfigService({ VAULT_MASTER_KEY: VAULT_KEY }), new SystemIdGenerator());
    const sealedA = cipher.seal(SECRET, "user-1");
    const sealedB = cipher.seal(SECRET, "user-1");
    expect(sealedA).not.toContain(SECRET);
    expect(sealedA).not.toBe(sealedB);
    expect(cipher.open(sealedA, "user-1")).toBe(SECRET);
    // Rejects AAD mismatch (different user) and malformed envelopes
    expect(cipher.open(sealedA, "user-2")).toBeNull();
    expect(cipher.open("plaintext-secret", "user-1")).toBeNull();
  });

  it("derives an HKDF-SHA256 key when VAULT_MASTER_KEY is empty (AWS vault backend)", () => {
    const cipher = new TotpCipherService(
      new ConfigService({ VAULT_MASTER_KEY: "", JWT_ACCESS_SECRET: "test-access-secret-test-access-32" }),
      new SystemIdGenerator(),
    );
    const sealed = cipher.seal(SECRET, "admin-1");
    expect(cipher.open(sealed, "admin-1")).toBe(SECRET);
    expect(cipher.open(sealed, "admin-2")).toBeNull();
  });

  it("returns null on malformed envelopes, bad iv/tag/ciphertext lengths, or tampered ciphertext", () => {
    const cipher = new TotpCipherService(new ConfigService({ VAULT_MASTER_KEY: VAULT_KEY }), new SystemIdGenerator());
    const validIv = Buffer.alloc(12, 1).toString("base64url");
    const validTag = Buffer.alloc(16, 2).toString("base64url");
    expect(cipher.open("not-an-envelope", "u1")).toBeNull();
    expect(cipher.open("v2:a:b:c", "u1")).toBeNull();
    expect(cipher.open("v1:short:short:data", "u1")).toBeNull();
    expect(cipher.open(`v1:${validIv}:short:data`, "u1")).toBeNull();
    expect(cipher.open(`v1:${validIv}:${validTag}:`, "u1")).toBeNull();
    expect(cipher.open(`v1:${validIv}:${validTag}:AAAA`, "u1")).toBeNull();
  });
});
