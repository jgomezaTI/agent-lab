// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { eligibleRepositories, ProposalForm } from "./proposal-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const MCP = "33333333-3333-4333-8333-333333333333";
const APP = "55555555-5555-4555-8555-555555555555";
const STAMP = "2026-12-11T12:00:00.000Z";
const repo = (id: string, repoRole: string) => ({
  id,
  customerId: C1,
  productId: P1,
  repoRole,
  gitUrl: `https://github.com/acme/${repoRole}.git`,
  productionBranch: "master",
  integrationBranch: "testing",
  allowedPaths: [],
  forbiddenPaths: [],
  secretRefId: null,
  lastScannedCommitSha: null,
  lastScannedFileCount: null,
  createdAt: STAMP,
  deletedAt: null,
});
const ROUTES = [
  { path: "/api/v1/clients", body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }]) },
  { path: "/api/v1/products", body: page([{ id: P1, customerId: C1, slug: "enaex-lms", displayName: "LMS Enaex", stackType: "moodle5-portal", ...DEFAULT_PRODUCT_PAIR, createdAt: STAMP, deletedAt: null }]) },
  { path: "/api/v1/repositories", body: page([repo(MCP, "mcp_server"), repo(APP, "product_app")]) },
] as const;
const PROMPT = "Listar usuarios del LMS paginados";
const TOOL_LABEL = "Nombre de la herramienta";
const GENERATE = "Generar propuesta";
const PROPOSALS = "/api/v1/change-proposals";
const PROMPT_LABEL = "Describe el cambio";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function fillTarget(): Promise<void> {
  await screen.findByRole("option", { name: "Enaex" });
  fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: C1 } });
  fireEvent.change(await screen.findByRole("option", { name: "LMS Enaex" }).then(() => screen.getByLabelText("Producto")), { target: { value: P1 } });
  fireEvent.change(await screen.findByRole("option", { name: "https://github.com/acme/mcp_server.git" }).then(() => screen.getByLabelText("Repositorio")), { target: { value: MCP } });
}

describe("015/AC-01 request a generated change", () => {
  it("AC-01 only offers repositories whose role matches the mode", () => {
    const all = [repo(MCP, "mcp_server"), repo(APP, "product_app")] as never;
    expect(eligibleRepositories(all, C1, "mcp_custom_tool").map((item) => item.id)).toEqual([MCP]);
    expect(eligibleRepositories(all, C1, "product_repo_change").map((item) => item.id)).toEqual([APP]);
    expect(eligibleRepositories(all, "otro", "mcp_custom_tool")).toEqual([]);
  });

  it("AC-01 posts a valid mcp_custom_tool request and reports the accepted id", async () => {
    const calls = stubApi([...ROUTES, { method: "POST", path: PROPOSALS, status: 202, body: { id: "new-id", customerId: C1, status: "queued", mode: "mcp_custom_tool", repositoryId: MCP, riskTier: "read_only" } }]);
    const onCreated = vi.fn();
    renderWithSession(<ProposalForm onCreated={onCreated} />);
    await fillTarget();
    fireEvent.change(screen.getByLabelText(TOOL_LABEL), { target: { value: "moodle_usuarios_listar" } });
    fireEvent.change(screen.getByLabelText(PROMPT_LABEL), { target: { value: PROMPT } });
    fireEvent.click(screen.getByRole("button", { name: GENERATE }));
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith("new-id");
    });
    const post = calls.find((call) => call.method === "POST");
    expect(JSON.parse(post?.body ?? "{}")).toEqual({ customerId: C1, productId: P1, repositoryId: MCP, mode: "mcp_custom_tool", toolName: "moodle_usuarios_listar", riskTier: "read_only", prompt: PROMPT });
  });

  it("AC-01 blocks an incomplete form client-side and shows a save error from the API", async () => {
    const calls = stubApi([...ROUTES, { method: "POST", path: PROPOSALS, status: 422, body: { type: "about:blank", title: "Unprocessable", status: 422, instance: "/x", correlationId: "c" } }]);
    renderWithSession(<ProposalForm onCreated={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: GENERATE }));
    expect((await screen.findAllByText("Completa este campo.")).length).toBeGreaterThanOrEqual(1);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await fillTarget();
    fireEvent.change(screen.getByLabelText(TOOL_LABEL), { target: { value: "moodle_usuarios_listar" } });
    fireEvent.change(screen.getByLabelText(PROMPT_LABEL), { target: { value: PROMPT } });
    fireEvent.click(screen.getByRole("button", { name: GENERATE }));
    expect(await screen.findByText("Revisa los datos ingresados.")).toBeTruthy();
  });

  it("AC-03 hides the tool name for a product change", async () => {
    stubApi(ROUTES);
    renderWithSession(<ProposalForm onCreated={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Modo"), { target: { value: "product_repo_change" } });
    await waitFor(() => {
      expect(screen.queryByLabelText(TOOL_LABEL)).toBeNull();
    });
  });
});

describe("022 AC-08 Ctrl/Cmd+Enter in the prompt", () => {
  const ACCEPTED = { id: "new-id", customerId: C1, status: "queued", mode: "mcp_custom_tool", repositoryId: MCP, riskTier: "read_only" };

  async function fillAll(): Promise<HTMLElement> {
    await fillTarget();
    fireEvent.change(screen.getByLabelText(TOOL_LABEL), { target: { value: "moodle_usuarios_listar" } });
    const prompt = screen.getByLabelText(PROMPT_LABEL);
    fireEvent.change(prompt, { target: { value: PROMPT } });
    return prompt;
  }

  it.each([
    ["Ctrl+Enter", { ctrlKey: true }],
    ["Cmd+Enter", { metaKey: true }],
  ])("022 AC-08 %s submits once", async (_name, modifier) => {
    const calls = stubApi([...ROUTES, { method: "POST", path: PROPOSALS, status: 202, body: ACCEPTED }]);
    const onCreated = vi.fn();
    renderWithSession(<ProposalForm onCreated={onCreated} />);
    const prompt = await fillAll();
    fireEvent.keyDown(prompt, { key: "Enter", ...modifier });
    await waitFor(() => { expect(onCreated).toHaveBeenCalledWith("new-id"); });
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("022 AC-08 plain Enter inside the prompt does not submit", async () => {
    const calls = stubApi([...ROUTES, { method: "POST", path: PROPOSALS, status: 202, body: ACCEPTED }]);
    renderWithSession(<ProposalForm onCreated={vi.fn()} />);
    const prompt = await fillAll();
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    prompt.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });
});
