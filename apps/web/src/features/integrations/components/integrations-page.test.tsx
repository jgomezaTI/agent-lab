// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectCleanClose, expectDirtyCloseAsks, expectFocusOn, expectTypeEraseClean, openFormDialog } from "../../../shared/testing/form-dialog-cases";
import { DEFAULT_CUSTOMER_MCP, page, renderWithSession, stubApi, VIEWER_SESSION, type StubRoute } from "../../../shared/testing/render";
import { IntegrationsPage } from "./integrations-page";

const C1 = "11111111-1111-4111-8111-111111111111";
const STAMP = "2026-12-10T15:00:00.000Z";
const ROUTE = "/integrations";
const JIRA = "/api/v1/integrations/jira";
const DELIVERIES = `${JIRA}/deliveries`;
const connection = { id: "c0000000-0000-4000-8000-000000000001", customerId: C1, siteUrl: "https://enaex.atlassian.net", apiCredentialRefId: "a", webhookSecretRefId: "b", webhookPath: "/api/v1/integrations/jira/webhook/c0000000-0000-4000-8000-000000000001", createdAt: STAMP };
const rule = { id: "r0000000-0000-4000-8000-000000000001", customerId: C1, jiraProjectKey: "LMS", triggerLabel: "agentlab", productId: "p", repositoryId: "r", defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: false, createdAt: STAMP };
const delivery = { id: "d0000000-0000-4000-8000-000000000001", customerId: C1, deliveryId: "rule-1:exec-1", jiraIssueKey: "LMS-42", status: "unmapped", proposalId: null, jiraCommentId: "10001", errorCode: null, correlationId: null, createdAt: STAMP };
const conflict = { type: "about:blank", title: "Conflict", status: 409, instance: "x", correlationId: "c" };

function routes(extra: readonly StubRoute[] = []): readonly StubRoute[] {
  return [
    ...extra,
    { path: "/api/v1/clients", body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }]) },
    { path: `${JIRA}/connections`, body: page([connection]) },
    { path: `${JIRA}/routing-rules`, body: page([rule]) },
    { path: DELIVERIES, body: page([delivery]) },
    { path: "/api/v1/integrations/vault-status", body: { backend: "aws_ssm", environment: "prod", isProduction: true } },
  ];
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DELETE_RULE = "Eliminar regla";
const NEW_CONNECTION = "Nueva conexión Jira";
const NEW_RULE = "Nueva regla de enrutamiento";

function openMenu(name: string): void {
  fireEvent.pointerDown(screen.getByRole("button", { name }), { button: 0, ctrlKey: false, pointerType: "mouse" });
}

describe("AC-02 AC-03 integraciones page", () => {
  it("AC-02 lists the connection with its webhook path, the rule and the delivery history", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    expect(await screen.findByText(connection.webhookPath)).toBeTruthy();
    expect(await screen.findByText("LMS-42")).toBeTruthy();
    expect(screen.getByText("Sin regla")).toBeTruthy();
    expect(screen.getByRole("cell", { name: "agentlab" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Crear herramienta MCP" })).toBeTruthy();
    expect((await screen.findAllByRole("cell", { name: "Enaex" })).length).toBeGreaterThan(0);
  });

  it("AC-03 shows the secret backend card with the spec copy and the production SSM badge", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    expect(await screen.findByText("AWS SSM activo (producción)")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Almacén de secretos" })).toBeTruthy();
    expect(screen.getByText("AWS SSM Parameter Store")).toBeTruthy();
    expect(screen.getByText("prod (Producción)")).toBeTruthy();
  });

  it.each([
    [{ backend: "aws_secrets_manager", environment: "staging", isProduction: true }, "AWS Secrets Manager activo"],
    [{ backend: "local_dev_encrypted", environment: "dev", isProduction: false }, "Bóveda local cifrada (solo desarrollo)"],
  ])("AC-03 badges the %o backend", async (status, badge) => {
    stubApi([{ path: "/api/v1/integrations/vault-status", body: status }, ...routes()]);
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    expect(await screen.findByText(badge)).toBeTruthy();
  });

  it("AC-02 019 AC-08 022 AC-12 uses the es-CL copy of the spec: titles, the add buttons inside their dialogs, comment texts and delivery columns", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    expect(await screen.findByRole("heading", { level: 1, name: "Integraciones" })).toBeTruthy();
    for (const title of ["Almacén de secretos", "Conexiones Jira", "Reglas de enrutamiento", "Historial de entregas"]) expect(screen.getByRole("heading", { level: 2, name: title })).toBeTruthy();
    const guide = screen.getByText("Cómo responde AgentLab a Jira").closest("details");
    expect(guide?.hasAttribute("open")).toBe(false);
    for (const [trigger, submit] of [[NEW_RULE, "Agregar regla de enrutamiento Jira"], [NEW_CONNECTION, "Agregar conexión"]] as const) {
      const dialog = await openFormDialog(trigger, trigger);
      expect(within(dialog).getByRole("button", { name: submit })).toBeTruthy();
      await expectCleanClose(dialog);
    }
    expect(screen.getByText("Propuesta generada por AgentLab (rama feature desde master → PR a testing)")).toBeTruthy();
    expect(screen.getByText(/^Hola\. AgentLab no encontró una regla de enrutamiento para este ticket/)).toBeTruthy();
    expect(screen.getByText("Jira recibe 202 (Aceptada) por cada entrega nueva y 200 (Duplicada) si la repite.")).toBeTruthy();
    for (const header of ["Ticket", "Estado", "Código de error", "Correlación", "URL del webhook", "Proyecto Jira", "Etiqueta", "Modo"]) {
      expect(screen.getByRole("columnheader", { name: header })).toBeTruthy();
    }
  });

  it("AC-02 keeps both table pages in the URL", async () => {
    const calls = stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, "/integrations?rulesPage=2&deliveriesPage=3");
    await waitFor(() => {
      expect(calls.some((call) => call.path.startsWith(`${JIRA}/routing-rules`) && call.path.includes("page=2"))).toBe(true);
      expect(calls.some((call) => call.path.startsWith(DELIVERIES) && call.path.includes("page=3"))).toBe(true);
    });
  });

  it("AC-02 019 AC-09 deletes a rule after confirming, explains a blocked connection delete and hides configuration from viewers", async () => {
    const calls = stubApi(
      routes([
        { method: "DELETE", path: `${JIRA}/routing-rules/${rule.id}`, body: rule },
        { method: "DELETE", path: `${JIRA}/connections/${connection.id}`, status: 409, body: conflict },
      ]),
    );
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    // Customer names arrive last and re-render the rows; click once they are in place.
    await screen.findAllByRole("cell", { name: "Enaex" });
    openMenu("Acciones para LMS · agentlab");
    fireEvent.click(await screen.findByRole("menuitem", { name: DELETE_RULE }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: DELETE_RULE }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "DELETE" && call.path.endsWith(rule.id))).toBe(true);
    });
    await waitFor(() => { expect(screen.queryByRole("alertdialog")).toBeNull(); });
    openMenu("Acciones para https://enaex.atlassian.net");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Eliminar conexión" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Eliminar conexión" }));
    expect(await screen.findByText("No se puede eliminar: la conexión tiene reglas activas.")).toBeTruthy();
    cleanup();
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, VIEWER_SESSION, ROUTE);
    expect(await screen.findByText("LMS-42")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Acciones para/u })).toBeNull();
    expect(screen.queryByRole("button", { name: "Agregar conexión" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Agregar regla de enrutamiento Jira" })).toBeNull();
  });

  it("021 AC-15 while the vault status loads it shows two 20 px skeleton bars in a busy block with an sr-only label", async () => {
    vi.stubGlobal("fetch", () => new Promise<Response>(() => undefined));
    const { container } = renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    await screen.findAllByText("Cargando");
    const busy = [...container.querySelectorAll("[aria-busy='true']")].find((element) => element.querySelectorAll(".h-5.w-48").length === 2);
    expect(busy).toBeTruthy();
    expect(busy?.querySelector(".sr-only")?.textContent).toBe("Cargando");
    expect(container.textContent).not.toContain("Cargando…");
  });
});

describe("022 F6 Nueva conexión Jira", () => {
  const SITE = "Sitio Jira";

  it("022 AC-12 opens a modal focused on Cliente that closes clean and stays clean after type then erase", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    const dialog = await openFormDialog(NEW_CONNECTION, NEW_CONNECTION);
    await expectFocusOn(dialog, "Cliente");
    await expectTypeEraseClean(dialog, SITE);
    await expectCleanClose(await openFormDialog(NEW_CONNECTION, NEW_CONNECTION));
  });

  it("022 AC-07 a typed site URL makes Escape ask before discarding", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    await expectDirtyCloseAsks(await openFormDialog(NEW_CONNECTION, NEW_CONNECTION), SITE);
  });
});

describe("022 F7 Nueva regla de enrutamiento", () => {
  const PROJECT = "Proyecto Jira";

  it("022 AC-12 opens a modal focused on Cliente; type then erase stays clean", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    const dialog = await openFormDialog(NEW_RULE, NEW_RULE);
    await expectFocusOn(dialog, "Cliente");
    await expectTypeEraseClean(dialog, PROJECT);
  });

  it("022 AC-07 a typed project key makes Escape ask before discarding", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    await expectDirtyCloseAsks(await openFormDialog(NEW_RULE, NEW_RULE), PROJECT);
  });
});
