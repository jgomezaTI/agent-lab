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

const REFRESH = "/api/v1/auth/refresh";
const ME = "/api/v1/auth/me";
const CLIENTS = "/api/v1/clients";
const MFA_CONFIRM = "/api/v1/auth/mfa/confirm";
const ROTATED = "rotated";
const ROTATED_COOKIE = `locale=es-CL; csrf_token=${ROTATED}`;
type FetchCall = [string, RequestInit];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/problem+json" },
  });
}

function unauthorized(): Response {
  return jsonResponse(401, { type: "about:blank", title: "Unauthorized", status: 401, instance: "/x", correlationId: "c" });
}

function headerOf(init: RequestInit, name: string): string | undefined {
  const headers = init.headers as Record<string, string>;
  return headers[name];
}

/**
 * Fake API: `expired` paths answer 401 until the session is refreshed; a successful refresh rotates the CSRF cookie.
 * `alwaysUnauthorized` paths keep answering 401 even after the refresh (e.g. a wrong TOTP code).
 */
function stubSessionApi(options: { refreshStatus?: number; alwaysUnauthorized?: readonly string[] } = {}) {
  const state = { isExpired: true };
  const doc = { cookie: "locale=es-CL; csrf_token=old" };
  const fetchMock = vi.fn<(path: string, init: RequestInit) => Promise<Response>>((path) => {
    if ((options.alwaysUnauthorized ?? []).includes(path)) return Promise.resolve(unauthorized());
    if (path === REFRESH) {
      const status = options.refreshStatus ?? 200;
      if (status !== 200) return Promise.resolve(unauthorized());
      state.isExpired = false;
      doc.cookie = ROTATED_COOKIE;
      return Promise.resolve(jsonResponse(200, { csrfToken: ROTATED }));
    }
    if (state.isExpired) return Promise.resolve(unauthorized());
    return Promise.resolve(jsonResponse(200, { isOk: true }));
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", doc);
  return fetchMock;
}

function callsTo(fetchMock: ReturnType<typeof stubSessionApi>, path: string): FetchCall[] {
  return fetchMock.mock.calls.filter(([called]) => called === path);
}

describe("auto session refresh on 401", () => {
  it("refreshes once on 401, retries with the rotated CSRF cookie and resolves with the parsed body", async () => {
    const fetchMock = stubSessionApi();
    await expect(apiRequest({ path: CLIENTS, method: "POST", body: { a: 1 }, schema: okResponse })).resolves.toEqual({
      isOk: true,
    });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([CLIENTS, REFRESH, CLIENTS]);
    const refresh = callsTo(fetchMock, REFRESH)[0] as FetchCall;
    expect(refresh[1]).toMatchObject({ method: "POST", credentials: "same-origin", body: null });
    expect(refresh[1].headers).toEqual({ accept: "application/json", "x-csrf-token": "old" });
    const [first, retry] = callsTo(fetchMock, CLIENTS) as [FetchCall, FetchCall];
    expect(headerOf(first[1], "x-csrf-token")).toBe("old");
    expect(headerOf(retry[1], "x-csrf-token")).toBe(ROTATED);
    expect(retry[1].body).toBe('{"a":1}');
  });

  it("shares ONE refresh call between concurrent 401s and retries every request", async () => {
    const fetchMock = stubSessionApi();
    const results = await Promise.all([
      apiRequest({ path: ME, schema: okResponse }),
      apiRequest({ path: "/api/v1/auth/mfa/enroll", method: "POST", schema: okResponse }),
      apiRequest({ path: CLIENTS, schema: okResponse }),
    ]);
    expect(results).toEqual([{ isOk: true }, { isOk: true }, { isOk: true }]);
    expect(callsTo(fetchMock, REFRESH)).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("refreshes again for a later 401 once the previous refresh settled", async () => {
    const fetchMock = stubSessionApi();
    await apiRequest({ path: ME, schema: okResponse });
    vi.stubGlobal("document", { cookie: "csrf_token=old" });
    fetchMock.mockImplementationOnce(() => Promise.resolve(unauthorized()));
    await expect(apiRequest({ path: ME, schema: okResponse })).resolves.toEqual({ isOk: true });
    expect(callsTo(fetchMock, REFRESH)).toHaveLength(2);
  });

  it.each(["/api/v1/auth/login", REFRESH, "/api/v1/auth/logout"])("does not refresh on a 401 from %s", async (path) => {
    const fetchMock = stubSessionApi({ alwaysUnauthorized: [path] });
    await expect(apiRequest({ path, method: "POST", body: {}, schema: okResponse })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    if (path !== REFRESH) expect(callsTo(fetchMock, REFRESH)).toHaveLength(0);
  });

  it("throws the original 401 ApiError without retrying when the refresh fails", async () => {
    const fetchMock = stubSessionApi({ refreshStatus: 401 });
    const error = await apiRequest({ path: ME, schema: okResponse }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, message: "Unauthorized" });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([ME, REFRESH]);
  });

  it("throws the original 401 ApiError when the refresh call fails with a network error", async () => {
    const fetchMock = stubSessionApi();
    fetchMock.mockImplementation((path) =>
      path === REFRESH ? Promise.reject(new TypeError("network")) : Promise.resolve(unauthorized()),
    );
    await expect(apiRequest({ path: ME, schema: okResponse })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not loop when the retry after a successful refresh still answers 401", async () => {
    const fetchMock = stubSessionApi({ alwaysUnauthorized: [MFA_CONFIRM] });
    const error = await apiRequest({
      path: MFA_CONFIRM,
      method: "POST",
      body: { code: "000000" },
      schema: okResponse,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401 });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      MFA_CONFIRM,
      REFRESH,
      MFA_CONFIRM,
    ]);
  });

  it("does not refresh on non-401 failures", async () => {
    const fetchMock = stubFetch(403, null, "text/html");
    await expect(apiRequest({ path: CLIENTS, schema: okResponse })).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
