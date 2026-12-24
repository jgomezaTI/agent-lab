// @vitest-environment jsdom
import type { CustomerView, ProductView } from "@agentlab/contracts/clients";
import type { SecretView } from "@agentlab/contracts/vault";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { McpProvisioningForm } from "./mcp-provisioning-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const S1 = "33333333-3333-4333-8333-333333333333";
const STAMP = "2026-12-23T00:00:00Z";
const OWNER = "MAS-Consultores";
const REPO_NAME = "mcp-enaex-sgdhabitat";
const REPO_URL = "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git";
const SUBMIT_LABEL = "Crear e inicializar repositorio";
const ARIA_INVALID = "aria-invalid";
const OWNER_LABEL = "Organización o dueño en GitHub";
const CONNECT_LABEL = "Conectar repositorio existente";
const PROVISION_PATH = `/api/v1/products/${P1}/mcp-repository/provision`;
const SECRETS_PATH = "/api/v1/secrets";

const CUSTOMER: CustomerView = {
  id: C1,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  mcpGithubOwner: OWNER,
  mcpSecretRefId: S1,
  hasMcpSecretRef: true,
  createdAt: STAMP,
  deletedAt: null,
};

const PRODUCT: ProductView = {
  id: P1,
  customerId: C1,
  slug: "sgdhabitat",
  displayName: "SGDHabitat",
  stackType: "cakephp2-mysql",
  ...DEFAULT_PRODUCT_PAIR,
  createdAt: STAMP,
  deletedAt: null,
};

const SECRET: SecretView = {
  id: S1,
  customerId: C1,
  name: "github-mas-pat",
  providerType: "github_pat",
  secretKeyPath: `/agentlab/dev/enaex/github-mas-pat/${S1}`,
  allowedHost: "github.com",
  version: 1,
  status: "active",
  lastRotatedAt: null,
  createdAt: STAMP,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("025 McpProvisioningForm", () => {
  it("025 AC-01 AC-03 AC-08 prefills org defaults, enforces read-only private visibility, and submits builtin payload", async () => {
    const calls = stubApi([
      { path: SECRETS_PATH, body: page([SECRET]) },
      {
        method: "POST",
        path: PROVISION_PATH,
        status: 201,
        body: {
          job: {
            id: "66666666-6666-4666-8666-666666666666",
            customerId: C1,
            productId: P1,
            requestedBy: "u1",
            githubOwner: OWNER,
            repoName: REPO_NAME,
            templateMode: "builtin",
            templateRepo: null,
            productionBranch: "master",
            integrationBranch: "testing",
            secretRefId: S1,
            hasGitCredential: true,
            status: "succeeded",
            repositoryId: "55555555-5555-4555-8555-555555555555",
            remoteRepoUrl: REPO_URL,
            errorCode: null,
            correlationId: "req-1",
            createdAt: STAMP,
            completedAt: STAMP,
          },
          repository: {
            id: "55555555-5555-4555-8555-555555555555",
            customerId: C1,
            productId: P1,
            repoRole: "mcp_server",
            gitUrl: REPO_URL,
            productionBranch: "master",
            integrationBranch: "testing",
            allowedPaths: [],
            forbiddenPaths: [".env"],
            secretRefId: S1,
            hasGitCredential: true,
            lastScannedAt: null,
            createdAt: STAMP,
          },
        },
      },
    ]);
    renderWithSession(<McpProvisioningForm product={PRODUCT} customer={CUSTOMER} />);

    expect((await screen.findByLabelText<HTMLInputElement>(OWNER_LABEL)).value).toBe(OWNER);
    expect(screen.getByLabelText<HTMLInputElement>("Nombre del repositorio").value).toBe(REPO_NAME);
    expect(screen.getByRole("group", { name: "Visibilidad" }).textContent).toContain("Privado (obligatorio por política de seguridad)");

    fireEvent.change(screen.getByLabelText("Origen de la plantilla"), { target: { value: "github_template" } });
    fireEvent.change(screen.getByLabelText("Repositorio plantilla (owner/repo)"), { target: { value: "MAS-Consultores/mcp-template" } });
    fireEvent.change(screen.getByLabelText("Origen de la plantilla"), { target: { value: "builtin" } });
    expect(screen.queryByLabelText("Repositorio plantilla (owner/repo)")).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: SUBMIT_LABEL }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.path === PROVISION_PATH)).toBe(true);
    });
    const post = calls.find((call) => call.method === "POST" && call.path === PROVISION_PATH);
    expect(JSON.parse(post?.body ?? "{}")).toMatchObject({
      githubOwner: OWNER,
      repoName: REPO_NAME,
      templateMode: "builtin",
      templateRepo: null,
      visibility: "private",
    });
  });

  it("025 AC-04 AC-07 shows conflict handoff button only for safe git URLs and passes existingGitUrl", async () => {
    const onConnectExisting = vi.fn();
    stubApi([
      { path: SECRETS_PATH, body: page([SECRET]) },
      {
        method: "POST",
        path: PROVISION_PATH,
        status: 409,
        body: {
          type: "https://agentlab.grupomasconsultores.cl/problems/409",
          title: "Conflict",
          status: 409,
          instance: PROVISION_PATH,
          correlationId: "req-409",
          errors: [{ path: "repoName", code: "github_repo_already_exists", message: "mcpProvisioning.errors.repoExists" }],
          meta: { jobId: "j1", existingGitUrl: REPO_URL },
        },
      },
    ]);
    renderWithSession(<McpProvisioningForm product={PRODUCT} customer={CUSTOMER} onConnectExisting={onConnectExisting} />);
    fireEvent.click(await screen.findByRole("button", { name: SUBMIT_LABEL }));

    const connectBtn = await screen.findByRole("button", { name: CONNECT_LABEL });
    fireEvent.click(connectBtn);
    expect(onConnectExisting).toHaveBeenCalledWith(REPO_URL);

    cleanup();
    stubApi([
      { path: SECRETS_PATH, body: page([SECRET]) },
      {
        method: "POST",
        path: PROVISION_PATH,
        status: 409,
        body: {
          type: "https://agentlab.grupomasconsultores.cl/problems/409",
          title: "Conflict",
          status: 409,
          instance: PROVISION_PATH,
          correlationId: "req-409-bad",
          errors: [{ path: "repoName", code: "github_repo_already_exists", message: "mcpProvisioning.errors.repoExists" }],
          meta: { jobId: "j2", existingGitUrl: "http://evil.invalid/repo.git" },
        },
      },
    ]);
    renderWithSession(<McpProvisioningForm product={PRODUCT} customer={CUSTOMER} onConnectExisting={onConnectExisting} />);
    fireEvent.click(await screen.findByRole("button", { name: SUBMIT_LABEL }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: CONNECT_LABEL })).toBeNull();
  });

  it("025 AC-06 AC-09 AC-10 shows org-default & missingOwner hints, renders 422 missing_org_credential without secretos:ver, and validates empty fields", async () => {
    stubApi([
      {
        method: "POST",
        path: PROVISION_PATH,
        status: 422,
        body: {
          type: "https://agentlab.grupomasconsultores.cl/problems/422",
          title: "Unprocessable Entity",
          status: 422,
          instance: PROVISION_PATH,
          correlationId: "req-422",
          errors: [{ path: "secretRefId", code: "missing_org_credential", message: "mcpProvisioning.hints.secretPermissionRequired" }],
        },
      },
    ]);
    renderWithSession(
      <McpProvisioningForm product={PRODUCT} customer={{ ...CUSTOMER, mcpGithubOwner: null, hasMcpSecretRef: false, mcpSecretRefId: null }} />,
      { sub: "u2", isGlobal: false, customerIds: [C1], permissions: ["repositorios:provisionar"] },
    );

    const ownerInput = await screen.findByLabelText(OWNER_LABEL);
    const repoInput = screen.getByLabelText("Nombre del repositorio");
    expect(ownerInput.getAttribute("aria-describedby")).toContain("-hint");
    expect(screen.getByText(/Esta organización no tiene un dueño de GitHub por defecto/)).toBeTruthy();
    expect(screen.getByText(/No tienes permiso para ver secretos de la Bóveda/)).toBeTruthy();

    fireEvent.change(repoInput, { target: { value: "" } });
    fireEvent.click(await screen.findByRole("button", { name: SUBMIT_LABEL }));

    await waitFor(() => {
      expect(ownerInput.getAttribute(ARIA_INVALID)).toBe("true");
      expect(repoInput.getAttribute(ARIA_INVALID)).toBe("true");
    });
    expect(screen.getByText("Ingresa un nombre válido de organización o usuario de GitHub.")).toBeTruthy();
    expect(screen.getByText("Usa solo letras minúsculas, números, guiones o puntos (máximo 100 caracteres).")).toBeTruthy();
    expect(document.activeElement).toBe(ownerInput);

    // Now fill valid values and submit to trigger 422 missing_org_credential when user lacks secretos:ver
    fireEvent.change(ownerInput, { target: { value: OWNER } });
    fireEvent.change(repoInput, { target: { value: REPO_NAME } });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));

    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((node) => node.textContent.includes("No tienes permiso para ver secretos de la Bóveda"))).toBe(true);
  });

  it("025 B9 shows the audit-failure message and no connect button when the start audit fails", async () => {
    const onConnectExisting = vi.fn();
    stubApi([
      { path: SECRETS_PATH, body: page([SECRET]) },
      {
        method: "POST",
        path: PROVISION_PATH,
        status: 500,
        body: {
          type: "about:blank",
          title: "Internal Server Error",
          status: 500,
          instance: PROVISION_PATH,
          correlationId: "req-audit",
          errors: [{ path: "", code: "audit_log_failed", message: "mcpProvisioning.errors.auditFailed" }],
          meta: { jobId: "j-audit" },
        },
      },
    ]);
    renderWithSession(<McpProvisioningForm product={PRODUCT} customer={CUSTOMER} onConnectExisting={onConnectExisting} />);
    fireEvent.click(await screen.findByRole("button", { name: SUBMIT_LABEL }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No se pudo registrar la auditoría de la creación del repositorio MCP, por lo que la creación se marcó como fallida.");
    expect(screen.queryByText("Ocurrió un problema en el servidor. Intenta de nuevo.")).toBeNull();
    expect(screen.queryByRole("button", { name: CONNECT_LABEL })).toBeNull();
    expect(onConnectExisting).not.toHaveBeenCalled();
  });
});
