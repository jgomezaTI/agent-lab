// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { RuleForm } from "./rule-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const R1 = "33333333-3333-4333-8333-333333333333";
const STAMP = "2026-12-10T00:00:00Z";
const RULES = "/api/v1/integrations/jira/routing-rules";
const PRODUCTS_PATH = "/api/v1/products";
const ADD_RULE_LABEL = "Agregar regla de enrutamiento Jira";
const GIT_URL = "https://github.com/mas/enaex-mcp.git";
const customers = [{ id: C1, slug: "enaex", displayName: "Enaex", status: "active" as const, ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }];
const product = { id: P1, customerId: C1, slug: "enaex-lms", displayName: "LMS Enaex", stackType: "moodle5-portal", ...DEFAULT_PRODUCT_PAIR, createdAt: STAMP, deletedAt: null };
const repository = {
  id: R1,
  customerId: C1,
  productId: P1,
  repoRole: "mcp_server",
  gitUrl: GIT_URL,
  productionBranch: "master",
  integrationBranch: "testing",
  allowedPaths: [],
  forbiddenPaths: [],
  secretRefId: null,
  lastScannedCommitSha: null,
  lastScannedFileCount: null,
  createdAt: STAMP,
  deletedAt: null,
};
const created = { id: "44444444-4444-4444-8444-444444444444", customerId: C1, jiraProjectKey: "LMS", triggerLabel: "agentlab", productId: P1, repositoryId: R1, defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: false, createdAt: STAMP };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-02 routing rule form", () => {
  it("AC-02 cascades customer -> product -> repository and never asks for an automatic PR", async () => {
    const calls = stubApi([
      { path: PRODUCTS_PATH, body: page([product]) },
      { path: "/api/v1/repositories", body: page([repository]) },
      { method: "POST", path: RULES, status: 201, body: created },
    ]);
    renderWithSession(<RuleForm customers={customers} />);
    fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
    fireEvent.input(screen.getByLabelText("Proyecto Jira"), { target: { value: "LMS" } });
    fireEvent.input(screen.getByLabelText("Etiqueta"), { target: { value: "agentlab" } });
    await screen.findByRole("option", { name: "LMS Enaex" });
    fireEvent.change(screen.getByLabelText("Producto"), { target: { value: P1 } });
    await screen.findByRole("option", { name: GIT_URL });
    fireEvent.change(screen.getByLabelText("Repositorio"), { target: { value: R1 } });
    fireEvent.click(screen.getByRole("button", { name: ADD_RULE_LABEL }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.path === RULES)).toBe(true);
    });
    expect(calls.some((call) => call.path.includes(`productId=${P1}`))).toBe(true);
    const body: unknown = JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}");
    expect(body).toMatchObject({ customerId: C1, jiraProjectKey: "LMS", triggerLabel: "agentlab", productId: P1, repositoryId: R1, defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: false });
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("026 FR-011 shows Completa este campo on empty submit instead of format errors", async () => {
    stubApi([{ path: PRODUCTS_PATH, body: page([product]) }]);
    renderWithSession(<RuleForm customers={customers} />);
    fireEvent.click(await screen.findByRole("button", { name: ADD_RULE_LABEL }));
    const requiredMessages = await screen.findAllByText("Completa este campo.");
    expect(requiredMessages.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("Usa solo letras mayúsculas y números (por ejemplo: PROJ).")).toBeNull();
  });

  it("AC-02 rejects an invalid project key without calling the API", async () => {
    const calls = stubApi([{ path: PRODUCTS_PATH, body: page([product]) }]);
    renderWithSession(<RuleForm customers={customers} />);
    fireEvent.input(await screen.findByLabelText("Proyecto Jira"), { target: { value: "lms key" } });
    fireEvent.click(screen.getByRole("button", { name: ADD_RULE_LABEL }));
    expect(await screen.findByText("Usa solo letras mayúsculas y números (por ejemplo: PROJ).")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });
});
