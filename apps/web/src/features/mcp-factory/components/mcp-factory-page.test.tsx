// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectCleanClose, expectFocusOn, expectTypeEraseClean, openFormDialog } from "../../../shared/testing/form-dialog-cases";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi, type StubRoute } from "../../../shared/testing/render";
import { McpFactoryPage } from "./mcp-factory-page";

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const MCP = "33333333-3333-4333-8333-333333333333";
const NEW_ID = "66666666-6666-4666-8666-666666666666";
const STAMP = "2026-12-11T12:00:00.000Z";
const NEW_PROPOSAL = "Nueva propuesta";
const TOOL = "Nombre de la herramienta";
const PROPOSALS = "/api/v1/change-proposals";
const repository = { id: MCP, customerId: C1, productId: P1, repoRole: "mcp_server", gitUrl: "https://github.com/acme/mcp.git", productionBranch: "master", integrationBranch: "testing", allowedPaths: [], forbiddenPaths: [], secretRefId: null, lastScannedCommitSha: null, lastScannedFileCount: null, createdAt: STAMP, deletedAt: null };
const routes: readonly StubRoute[] = [
  { method: "POST", path: PROPOSALS, status: 202, body: { id: NEW_ID, customerId: C1, status: "queued", mode: "mcp_custom_tool", repositoryId: MCP, riskTier: "read_only" } },
  { path: "/api/v1/clients", body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }]) },
  { path: "/api/v1/products", body: page([{ id: P1, customerId: C1, slug: "lms", displayName: "LMS Enaex", stackType: "moodle5-portal", ...DEFAULT_PRODUCT_PAIR, createdAt: STAMP, deletedAt: null }]) },
  { path: "/api/v1/repositories", body: page([repository]) },
  { path: PROPOSALS, body: page([]) },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("022 F8 Nueva propuesta", () => {
  it("022 AC-12 opens a modal focused on Cliente; the conditional tool name stays clean after type then erase", async () => {
    stubApi(routes);
    renderWithSession(<McpFactoryPage />, undefined, "/mcp-factory");
    const dialog = await openFormDialog(NEW_PROPOSAL, NEW_PROPOSAL);
    await expectFocusOn(dialog, "Cliente");
    await expectTypeEraseClean(dialog, TOOL);
    await expectCleanClose(await openFormDialog(NEW_PROPOSAL, NEW_PROPOSAL));
  });

  it("022 AC-19 a saved proposal closes the dialog, then opens its detail", async () => {
    const calls = stubApi(routes);
    renderWithSession(<McpFactoryPage />, undefined, "/mcp-factory");
    const dialog = await openFormDialog(NEW_PROPOSAL, NEW_PROPOSAL);
    await within(dialog).findByRole("option", { name: "Enaex" });
    fireEvent.change(within(dialog).getByLabelText("Cliente"), { target: { value: C1 } });
    await within(dialog).findByRole("option", { name: "LMS Enaex" });
    fireEvent.change(within(dialog).getByLabelText("Producto"), { target: { value: P1 } });
    await within(dialog).findByRole("option", { name: repository.gitUrl });
    fireEvent.change(within(dialog).getByLabelText("Repositorio"), { target: { value: MCP } });
    fireEvent.change(within(dialog).getByLabelText(TOOL), { target: { value: "moodle_usuarios_listar" } });
    fireEvent.change(within(dialog).getByLabelText("Describe el cambio"), { target: { value: "Listar usuarios del LMS paginados" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Generar propuesta" }));
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: NEW_PROPOSAL })).toBeNull(); });
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    await waitFor(() => { expect(calls.some((call) => call.method === "GET" && call.path.startsWith(PROPOSALS + "/" + NEW_ID))).toBe(true); });
  });
});
