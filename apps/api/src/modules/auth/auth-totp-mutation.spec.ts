import { createDecipheriv, hkdfSync } from "node:crypto";
import { Logger, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import argon2 from "argon2";
import type { Response } from "express";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SystemIdGenerator } from "../platform/index.js";
import type { AuthRepository, AuthUserRecord } from "./auth.repository.js";
import { AuthService } from "./auth.service.js";
import { TotpCipherService } from "./totp-cipher.service.js";
import { decodeBase32, encodeBase32, generateTotpCode, verifyTotpCode } from "./totp.token.js";

const ACCESS_SECRET = "test-access-secret-test-access";
const REFRESH_SECRET = "test-refresh-secret-test-refresh";
const VAULT_KEY = "b2".repeat(32);
const PASSWORD = "correct-password";
const EMAIL = "known@infra.test";
const NOW = 1_766_000_000_000;
const FAMILY_TTL_MS = 2_592_000_000;
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

const jwt = new JwtService({ secret: ACCESS_SECRET });
const config = new ConfigService({ JWT_REFRESH_SECRET: REFRESH_SECRET, VAULT_MASTER_KEY: VAULT_KEY });
const clock = { now: (): number => NOW };
const ids = {
  uuid: (): string => "00000000-0000-4000-8000-000000000001",
  bytes: (size: number): Buffer => Buffer.alloc(size, 1),
};
const cipher = new TotpCipherService(config, new SystemIdGenerator());

const fixture = { passwordHash: "" };
beforeAll(async () => {
  fixture.passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface CookieCall {
  readonly kind: "cookie" | "clear";
  readonly name: string;
  readonly value: string;
  readonly options: Record<string, unknown>;
}

function recordingResponse(header?: unknown): Response & { calls: CookieCall[] } {
  const calls: CookieCall[] = [];
  const jar = new Map<string, string>();
  const res = {
    calls,
    cookie(name: string, value: string, options: Record<string, unknown>) {
      calls.push({ kind: "cookie", name, value, options });
      jar.set(name, value);
    },
    clearCookie(name: string, options: Record<string, unknown>) {
      calls.push({ kind: "clear", name, value: "", options });
      jar.delete(name);
    },
    getHeader(name: string) {
      if (name !== "set-cookie") return undefined;
      if (header !== undefined) return header;
      return [...jar].map(([key, value]) => key + "=" + value + "; Path=/");
    },
  };
  return res as unknown as Response & { calls: CookieCall[] };
}

function user(partial: Partial<AuthUserRecord> = {}): AuthUserRecord {
  return {
    id: "user-1",
    email: EMAIL,
    passwordHash: fixture.passwordHash,
    tokenVersion: 0,
    shouldChangePassword: false,
    passwordChangedAt: null,
    permissions: [],
    ...partial,
  };
}



interface RepoCalls {
    created: Record<string, unknown>[];
    lookups: string[];
  }

  function repoFor(record: AuthUserRecord | null, calls: RepoCalls, refreshRow?: Record<string, unknown> | null): AuthRepository {
    return {
      findUserByEmail: () => Promise.resolve(record),
      findUserById: () => Promise.resolve(record),
      findStamp: () => Promise.resolve(null),
      savePendingTotpSecret: () => Promise.resolve(undefined),
      enableTotp: () => Promise.resolve(undefined),
      createRefresh: (input: Record<string, unknown>) => {
        calls.created.push(input);
        return Promise.resolve(undefined);
      },
      findRefreshByHash: (hash: string) => {
        calls.lookups.push(hash);
        return Promise.resolve(refreshRow ?? null);
      },
      revokeById: () => Promise.resolve(true),
      revokeFamily: () => Promise.resolve(undefined),
      revokeSessions: () => Promise.resolve(undefined),
    } as unknown as AuthRepository;
  }

  function service(repo: AuthRepository, extra: { cipher?: TotpCipherService } = {}): AuthService {
    return new AuthService(repo, jwt, config, clock, ids, undefined, extra.cipher);
  }

  function freshCalls(): RepoCalls {
    return { created: [], lookups: [] };
  }

describe("TOTP helpers", () => {
  it("encodes and decodes Base32 with leftover bits, lowercase, spaces and padding", () => {
    expect(encodeBase32(Buffer.from("f"))).toBe("MY");
    expect(encodeBase32(Buffer.from("fo"))).toBe("MZXQ");
    expect(encodeBase32(Buffer.from("foo"))).toBe("MZXW6");
    expect(encodeBase32(Buffer.from("foob"))).toBe("MZXW6YQ");
    expect(encodeBase32(Buffer.from("fooba"))).toBe("MZXW6YTB");
    expect(encodeBase32(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(decodeBase32("mzxw6ytboi======")?.toString()).toBe("foobar");
    expect(decodeBase32("MZXW 6YTB OI")?.toString()).toBe("foobar");
    expect(decodeBase32("MZ======")?.toString()).toBe("f");
    expect(decodeBase32("========")).toBeNull();
    expect(decodeBase32("   ")).toBeNull();
    expect(decodeBase32("MZXW6YTB!")).toBeNull();
    expect(decodeBase32("AAAAAAAA")?.toString("hex")).toBe("0000000000");
  });

  it("generates codes only for decodable, non-empty secrets", () => {
    expect(generateTotpCode("", NOW)).toBeNull();
    expect(generateTotpCode("!!!!", NOW)).toBeNull();
    expect(generateTotpCode(RFC_SECRET, 59_000)).toBe("287082");
  });

  it("verifies six-digit codes inside the +/-1 step window only", () => {
    const code = generateTotpCode(RFC_SECRET, NOW) ?? "";
    expect(verifyTotpCode(RFC_SECRET, code, NOW)).toBe(true);
    expect(verifyTotpCode(RFC_SECRET, generateTotpCode(RFC_SECRET, NOW - 30_000) ?? "", NOW)).toBe(true);
    expect(verifyTotpCode(RFC_SECRET, generateTotpCode(RFC_SECRET, NOW + 30_000) ?? "", NOW)).toBe(true);
    expect(verifyTotpCode(RFC_SECRET, generateTotpCode(RFC_SECRET, NOW + 60_000) ?? "", NOW)).toBe(false);
    expect(verifyTotpCode(RFC_SECRET, generateTotpCode(RFC_SECRET, NOW - 60_000) ?? "", NOW)).toBe(false);
    expect(verifyTotpCode(RFC_SECRET, code + "0", NOW)).toBe(false);
    expect(verifyTotpCode(RFC_SECRET, "x" + code, NOW)).toBe(false);
    expect(verifyTotpCode(RFC_SECRET, code.slice(1), NOW)).toBe(false);
    expect(verifyTotpCode("", code, NOW)).toBe(false);
    expect(verifyTotpCode("!!!!!!!!", code, NOW)).toBe(false);
  });
});

describe("TotpCipherService envelope and key selection", () => {
  function decryptWith(key: Buffer, envelope: string, userId: string): string | null {
    const [version, iv, tag, data] = envelope.split(":");
    if (version !== "v1" || iv === undefined || tag === undefined || data === undefined) return null;
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
      decipher.setAAD(Buffer.from("totp-secret:v1:" + userId, "utf8"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      // Independent reader: a failed authentication tag or key simply means "cannot open".
      console.debug("independent reader could not open the envelope");
      return null;
    }
  }

  const masterKey = Buffer.from(VAULT_KEY, "hex");
  const derivedKey = Buffer.from(hkdfSync("sha256", ACCESS_SECRET, "agentlab", "agentlab/totp-secret/v1", 32));

  it("seals a v1 envelope that an independent AES-256-GCM reader can open with the vault key", () => {
    const svc = new TotpCipherService(new ConfigService({ VAULT_MASTER_KEY: VAULT_KEY }), new SystemIdGenerator());
    const sealed = svc.seal(RFC_SECRET, "user-1");
    expect(sealed.split(":")).toHaveLength(4);
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(Buffer.from(sealed.split(":")[1] ?? "", "base64url")).toHaveLength(12);
    expect(Buffer.from(sealed.split(":")[2] ?? "", "base64url")).toHaveLength(16);
    expect(decryptWith(masterKey, sealed, "user-1")).toBe(RFC_SECRET);
    expect(decryptWith(masterKey, sealed, "user-2")).toBeNull();
    const padded = new TotpCipherService(new ConfigService({ VAULT_MASTER_KEY: "  " + VAULT_KEY.toUpperCase() + "  " }), new SystemIdGenerator());
    expect(decryptWith(masterKey, padded.seal(RFC_SECRET, "user-1"), "user-1")).toBe(RFC_SECRET);
  });

  it("falls back to the HKDF key unless VAULT_MASTER_KEY is exactly 64 hex characters", () => {
    for (const master of [undefined, "", "zz" + VAULT_KEY, VAULT_KEY + "zz", VAULT_KEY.slice(2)]) {
      const svc = new TotpCipherService(
        new ConfigService({ VAULT_MASTER_KEY: master, JWT_ACCESS_SECRET: ACCESS_SECRET }),
        new SystemIdGenerator(),
      );
      expect(decryptWith(derivedKey, svc.seal(RFC_SECRET, "user-1"), "user-1")).toBe(RFC_SECRET);
    }
  });

  it("rejects envelopes with the wrong version, part count or field lengths", () => {
    const svc = new TotpCipherService(new ConfigService({ VAULT_MASTER_KEY: VAULT_KEY }), new SystemIdGenerator());
    const parts = svc.seal(RFC_SECRET, "user-1").split(":");
    const iv = parts[1] ?? "";
    const tag = parts[2] ?? "";
    const data = parts[3] ?? "";
    expect(svc.open(svc.seal(RFC_SECRET, "user-1"), "user-1")).toBe(RFC_SECRET);
    expect(svc.open(["v2", iv, tag, data].join(":"), "user-1")).toBeNull();
    expect(svc.open(["v1", iv, tag].join(":"), "user-1")).toBeNull();
    expect(svc.open(["v1", iv, tag, data, "x"].join(":"), "user-1")).toBeNull();
    expect(svc.open(["v1", Buffer.alloc(11, 1).toString("base64url"), tag, data].join(":"), "user-1")).toBeNull();
    expect(svc.open(["v1", iv, Buffer.alloc(15, 1).toString("base64url"), data].join(":"), "user-1")).toBeNull();
    expect(svc.open(["v1", iv, tag, ""].join(":"), "user-1")).toBeNull();
  });

  it("logs the failure reason when authentication fails", () => {
    const warn = vi.spyOn(Logger, "warn").mockImplementation(() => undefined);
    const svc = new TotpCipherService(new ConfigService({ VAULT_MASTER_KEY: VAULT_KEY }), new SystemIdGenerator());
    expect(svc.open(svc.seal(RFC_SECRET, "user-1"), "user-2")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual([{ event: "auth.totp_decrypt_failed", error: "Error" }, "TotpCipherService"]);
  });
});

describe("AuthService TOTP flows", () => {
  it("requires a valid TOTP code when TOTP is enabled, decrypting the stored secret", async () => {
    const sealed = cipher.seal(RFC_SECRET, "user-1");
    const code = generateTotpCode(RFC_SECRET, NOW) ?? "";
    const enabled = user({ hasTotpEnabled: true, totpSecret: sealed });
    const svc = service(repoFor(enabled, freshCalls()), { cipher });
    await expect(svc.login({ email: EMAIL, password: PASSWORD, totpCode: code }, recordingResponse())).resolves.toBeDefined();
    await expect(svc.login({ email: EMAIL, password: PASSWORD }, recordingResponse())).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.login({ email: EMAIL, password: PASSWORD, totpCode: "000000" }, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const noSecret = service(repoFor(user({ hasTotpEnabled: true, totpSecret: null }), freshCalls()), { cipher });
    await expect(noSecret.login({ email: EMAIL, password: PASSWORD, totpCode: code }, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const undecryptable = service(repoFor(user({ hasTotpEnabled: true, totpSecret: "v1:broken" }), freshCalls()), { cipher });
    await expect(undecryptable.login({ email: EMAIL, password: PASSWORD, totpCode: code }, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const plain = service(repoFor(user({ hasTotpEnabled: true, totpSecret: RFC_SECRET }), freshCalls()));
    await expect(plain.login({ email: EMAIL, password: PASSWORD, totpCode: code }, recordingResponse())).resolves.toBeDefined();
  });

  it("builds the otpauth URI with the issuer and the account email, falling back to the id", async () => {
    const withEmail = service(repoFor(user(), freshCalls()), { cipher });
    const enrolled = await withEmail.enrollTotp("user-1");
    expect(enrolled.otpauthUri.startsWith("otpauth://totp/AgentLab%3Aknown%40infra.test?secret=" + enrolled.secret)).toBe(true);
    const noEmail = service(repoFor((() => { const record = user(); delete record.email; return record; })(), freshCalls()), { cipher });
    const fallback = await noEmail.enrollTotp("user-1");
    expect(fallback.otpauthUri.startsWith("otpauth://totp/AgentLab%3Auser-1?secret=")).toBe(true);
  });

  it("confirms TOTP, enables it and issues a fresh 30-day family", async () => {
    const sealed = cipher.seal(RFC_SECRET, "user-1");
    const calls = freshCalls();
    const enabled: string[] = [];
    const repo = repoFor(user({ totpSecret: sealed, shouldEnrollTotp: true, permissions: [{ permission: { code: "usuarios:ver" } }] }), calls);
    (repo as unknown as { enableTotp: (id: string) => Promise<void> }).enableTotp = (id) => {
      enabled.push(id);
      return Promise.resolve();
    };
    const res = recordingResponse();
    const code = generateTotpCode(RFC_SECRET, NOW) ?? "";
    await expect(service(repo, { cipher }).confirmTotp("user-1", { totpCode: code }, res)).resolves.toEqual({ csrfToken: "01".repeat(16) });
    expect(enabled).toEqual(["user-1"]);
    expect(calls.created[0]).toMatchObject({ familyExpiresAt: new Date(NOW + FAMILY_TTL_MS) });
    const access = jwt.decode<{ scopes: string[] }>(res.calls[0]?.value ?? "");
    expect(access.scopes).toEqual(["usuarios:ver"]);
    await expect(service(repo, { cipher }).confirmTotp("user-1", { totpCode: "000000" }, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
