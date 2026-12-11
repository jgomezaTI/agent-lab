// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePermission } from "../../features/auth/index";
import { page, renderWithSession, stubApi, VIEWER_SESSION } from "./render";

function CanSeeClients(): React.ReactElement {
  const canSee = usePermission("clients:ver");
  const canCreate = usePermission("clients:crear");
  return <p>{`${String(canSee)}/${String(canCreate)}`}</p>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("test harness", () => {
  it("answers matching routes, records calls and falls back to a 404 problem", async () => {
    const calls = stubApi([{ method: "POST", path: "/api/v1/x", status: 201, body: page([1]) }]);
    const created = await fetch("/api/v1/x", { method: "POST", body: "{}" });
    const missing = await fetch("/api/v1/y", {});
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ items: [1], page: 1, pageSize: 20, total: 1 });
    expect(missing.status).toBe(404);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/x", body: "{}" },
      { method: "GET", path: "/api/v1/y", body: "" },
    ]);
  });

  it("provides the CASL ability of the given session to the tree", async () => {
    renderWithSession(<CanSeeClients />, VIEWER_SESSION);
    expect(await screen.findByText("true/false")).toBeTruthy();
  });

  it("grants every action to a global session and none without a session", async () => {
    const global = renderWithSession(<CanSeeClients />);
    expect(await screen.findByText("true/true")).toBeTruthy();
    global.unmount();
    renderWithSession(<CanSeeClients />, null);
    expect(await screen.findByText("false/false")).toBeTruthy();
  });
});
