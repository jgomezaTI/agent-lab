import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mcpTemplatesUrl } from "../../../test/support/mcp-templates.js";

const TEMPLATE = new URL("secure-tool-wrapper.ts", mcpTemplatesUrl(import.meta.url));
const API_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const TOOL_NAME = "moodle_usuarios_listar";
const UPSTREAM_PATH = "/api/v1/x";
const DENIED = { ok: false, error: { code: "POLICY_DENIED", retryable: false } };

type Upstream = (path: string, init?: { method?: string }) => Promise<unknown>;
type Tier = "read_only" | "write_reversible";
type Handler = (ctx: { upstreamFetch: Upstream }) => Promise<unknown>;
interface Wrapper {
  defineSecureMasMcpTool: (config: Record<string, unknown>) => {
    invoke: (input: unknown, ctx: Record<string, unknown>, logger: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  BaseWriteFieldsSchema: z.ZodObject<z.ZodRawShape>;
}

describe("015/R2-2 the golden wrapper enforces the HTTP method of the risk tier at runtime", () => {
  // covers: AC-02
  let directory = "";
  let wrapper: Wrapper;

  beforeAll(async () => {
    // Copied next to the API so `zod` resolves exactly as it does for the real wrapper's consumers.
    directory = mkdtempSync(join(API_ROOT, ".wrapper-runtime-"));
    mkdirSync(directory, { recursive: true });
    const target = join(directory, "secure-tool-wrapper.ts");
    copyFileSync(TEMPLATE, target);
    wrapper = (await import(/* @vite-ignore */ pathToFileURL(target).href)) as Wrapper;
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  async function run(riskTier: Tier, handler: Handler) {
    const upstream = vi.fn<Upstream>(() => Promise.resolve({ ok: true }));
    const isWrite = riskTier !== "read_only";
    const tool = wrapper.defineSecureMasMcpTool({
      name: TOOL_NAME,
      description: "runtime fixture",
      riskTier,
      inputSchema: isWrite ? wrapper.BaseWriteFieldsSchema : z.object({}),
      outputSchema: z.object({ ok: z.boolean() }),
      handler: async (_input: unknown, ctx: { upstreamFetch: Upstream }) => {
        await handler(ctx);
        return { ok: true };
      },
    });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const input = isWrite ? { dryRun: true, idempotencyId: "idem-12345678", ticketId: "T-1" } : {};
    const result = await tool.invoke(input, { clientId: "c", actor: "a", upstreamFetch: upstream }, logger);
    return { result, upstream };
  }

  it("AC-02 a read_only tool sending POST through an alias is rejected before it reaches upstream", async () => {
    const { result, upstream } = await run("read_only", async (ctx) => {
      const aliased = ctx.upstreamFetch;
      await aliased(UPSTREAM_PATH, { method: "POST" });
    });
    expect(result).toMatchObject(DENIED);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(["PUT", "PATCH", "DELETE", "post", "TRACE"])("AC-02 a read_only tool sending %s is rejected", async (method) => {
    const { result, upstream } = await run("read_only", (ctx) => ctx.upstreamFetch(UPSTREAM_PATH, { method }));
    expect(result).toMatchObject(DENIED);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("AC-02 .call, .apply and a non-string method cannot get around it", async () => {
    const viaCall = await run("read_only", (ctx) => ctx.upstreamFetch.call(undefined, UPSTREAM_PATH, { method: "POST" }));
    const viaApply = await run("read_only", (ctx) => ctx.upstreamFetch.apply(undefined, [UPSTREAM_PATH, { method: "POST" }]));
    const viaObject = await run("read_only", (ctx) => ctx.upstreamFetch(UPSTREAM_PATH, { method: { toUpperCase: () => "GET" } as unknown as string }));
    for (const attempt of [viaCall, viaApply, viaObject]) {
      expect(attempt.result).toMatchObject(DENIED);
      expect(attempt.upstream).not.toHaveBeenCalled();
    }
  });

  it("AC-02 a method getter that changes between reads is read once", async () => {
    let reads = 0;
    const init = {
      get method() {
        reads += 1;
        return reads === 1 ? "GET" : "POST";
      },
    };
    const { result, upstream } = await run("read_only", (ctx) => ctx.upstreamFetch(UPSTREAM_PATH, init));
    expect(result).toMatchObject({ ok: true });
    expect(upstream).toHaveBeenCalledWith(UPSTREAM_PATH, expect.objectContaining({ method: "GET" }));
  });

  it("AC-02 read_only keeps GET (default) and HEAD, and a write tier keeps POST", async () => {
    const reads = await run("read_only", async (ctx) => {
      await ctx.upstreamFetch(UPSTREAM_PATH);
      await ctx.upstreamFetch(UPSTREAM_PATH, { method: "HEAD" });
    });
    expect(reads.result).toMatchObject({ ok: true });
    expect(reads.upstream).toHaveBeenCalledTimes(2);
    const write = await run("write_reversible", (ctx) => ctx.upstreamFetch(UPSTREAM_PATH, { method: "POST" }));
    expect(write.result).toMatchObject({ ok: true });
    expect(write.upstream).toHaveBeenCalledWith(UPSTREAM_PATH, expect.objectContaining({ method: "POST" }));
  });
});
