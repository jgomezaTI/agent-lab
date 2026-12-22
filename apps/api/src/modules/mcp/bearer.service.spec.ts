import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { describe, expect, it } from "vitest";
import { BearerVerifier } from "./bearer.service.js";

describe("BearerVerifier", () => {
  const jwt = new JwtService({ secret: "test-access-secret-test-access" });
  const sessions = {
    findStamp: () => Promise.resolve({ tokenVersion: 1, passwordChangedAt: null, shouldChangePassword: false }),
  };

  it("uses payload.exp from the verified JWT and configured MCP_RESOURCE_BASE_URL", async () => {
    const config = new ConfigService({ MCP_RESOURCE_BASE_URL: "https://agentlab.example.cl" });
    const verifier = new BearerVerifier(jwt, sessions as never, config);
    const token = jwt.sign({ sub: "user-1", scopes: ["mcp:read"], csrf: "c1", ver: 1 }, { expiresIn: 300 });
    const decoded = jwt.verify<{ exp: number }>(token);
    const info = await verifier.verifyAccessToken(token);
    expect(info).not.toBeNull();
    expect(info?.expiresAt).toBe(decoded.exp);
    expect(info?.resource?.href).toBe("https://agentlab.example.cl/api/v1/mcp");
  });

  it("rejects tokens without an exp claim", async () => {
    const config = new ConfigService({});
    const verifier = new BearerVerifier(jwt, sessions as never, config);
    const noExpToken = jwt.sign({ sub: "user-1", scopes: [], csrf: "c1", ver: 1 }, { noTimestamp: true });
    expect(await verifier.verifyAccessToken(noExpToken)).toBeNull();
  });
});
