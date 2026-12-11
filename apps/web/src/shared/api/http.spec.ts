import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError, apiRequest, readCsrfToken, toQuery } from "./http";

const okResponse = z.object({ isOk: z.boolean() });

function stubFetch(status: number, body: unknown, type = "application/json") {
  const fetchMock = vi.fn<(path: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": type } })),
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { cookie: "locale=es-CL; csrf_token=abc%20123" });
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AC-07 SPA http client", () => {
  it("AC-07 reads the CSRF token from the cookie, not from web storage", () => {
    expect(readCsrfToken("a=1; csrf_token=tok")).toBe("tok");
    expect(readCsrfToken("a=1; __Host-csrf_token=secure")).toBe("secure");
    expect(readCsrfToken("csrf_token=plain; __Host-csrf_token=secure")).toBe("secure");
    expect(readCsrfToken("a=1")).toBe("");
  });

  it("AC-07 sends the CSRF header on writes and parses the body with the contract schema", async () => {
    const fetchMock = stubFetch(200, { isOk: true });
    await expect(apiRequest({ path: "/api/v1/x", method: "POST", body: { a: 1 }, schema: okResponse })).resolves.toEqual({ isOk: true });
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/v1/x");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", body: '{"a":1}' });
    expect(init.headers).toMatchObject({ "x-csrf-token": "abc 123", "content-type": "application/json" });
  });

  it("AC-07 GET carries no CSRF header and rejects bodies that break the contract", async () => {
    const fetchMock = stubFetch(200, { isOk: "yes" });
    await expect(apiRequest({ path: "/api/v1/x", schema: okResponse })).rejects.toThrow();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({ accept: "application/json" });
  });

  it("AC-07 maps problem+json and non-JSON failures to ApiError", async () => {
    stubFetch(403, { type: "about:blank", title: "Forbidden", status: 403, instance: "/x", correlationId: "c" }, "application/problem+json");
    const denied = await apiRequest({ path: "/x", schema: okResponse }).catch((error: unknown) => error);
    expect(denied).toBeInstanceOf(ApiError);
    expect(denied).toMatchObject({ status: 403, message: "Forbidden" });
    stubFetch(502, null, "text/html");
    await expect(apiRequest({ path: "/x", schema: okResponse })).rejects.toMatchObject({ status: 502, problem: null });
  });

  it("AC-07 builds query strings from defined values only", () => {
    expect(toQuery({ page: 2, q: "", customerId: undefined, status: "draft" })).toBe("?page=2&status=draft");
    expect(toQuery({})).toBe("");
  });
});
