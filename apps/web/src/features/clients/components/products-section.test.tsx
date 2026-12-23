// @vitest-environment jsdom
import type { CustomerView, ProductView } from "@agentlab/contracts/clients";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { ProductsSection } from "./products-section";

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const P2 = "22222222-2222-4222-8222-222222222223";
const STAMP = "2026-12-23T00:00:00Z";
const PRODUCTS_PATH = "/api/v1/products";

const CUSTOMER: CustomerView = {
  id: C1,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  createdAt: STAMP,
  deletedAt: null,
};

const PRODUCT_PARTIAL: ProductView = {
  id: P1,
  customerId: C1,
  slug: "sgdhabitat",
  displayName: "SGDHabitat",
  stackType: "cakephp2-mysql",
  ...DEFAULT_PRODUCT_PAIR,
  productRepo: {
    isConnected: true,
    repository: {
      id: "33333333-3333-4333-8333-333333333331",
      gitUrl: "https://github.com/MAS-Consultores/sgdhabitat.git",
      productionBranch: "master",
      integrationBranch: "testing",
    },
  },
  createdAt: STAMP,
  deletedAt: null,
};

const PRODUCT_BOTH_CONNECTED: ProductView = {
  id: P2,
  customerId: C1,
  slug: "lms",
  displayName: "LMS Enaex",
  stackType: "moodle5-portal",
  ...DEFAULT_PRODUCT_PAIR,
  productRepo: PRODUCT_PARTIAL.productRepo,
  mcpRepo: {
    isConnected: true,
    repository: {
      id: "33333333-3333-4333-8333-333333333332",
      gitUrl: "https://github.com/MAS-Consultores/lms-mcp.git",
      productionBranch: "master",
      integrationBranch: "testing",
    },
  },
  createdAt: STAMP,
  deletedAt: null,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("024 ProductsSection repository pairs", () => {
  it("024 AC-06 AC-10 displays connected/pending badges and fires prefilled connect handler for missing slots", async () => {
    const onConnect = vi.fn();
    stubApi([{ path: PRODUCTS_PATH, body: page([PRODUCT_PARTIAL, PRODUCT_BOTH_CONNECTED]) }]);
    renderWithSession(<ProductsSection customers={[CUSTOMER]} onConnectRepository={onConnect} />);

    expect(await screen.findByText("SGDHabitat")).toBeTruthy();
    expect(screen.getByText("LMS Enaex")).toBeTruthy();
    expect(screen.getAllByText("Conectado")).toHaveLength(3);
    expect(screen.getAllByText("Pendiente")).toHaveLength(1);

    const trigger = screen.getByRole("button", { name: "Acciones para SGDHabitat" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    expect(screen.queryByRole("menuitem", { name: "Conectar repo de producto" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Conectar repo MCP" }));

    await waitFor(() => {
      expect(onConnect).toHaveBeenCalledTimes(1);
    });
    expect(onConnect.mock.calls[0]?.[0]).toEqual({ customerId: C1, productId: P1, repoRole: "mcp_server" });
  });

  it("024 AC-06 filters by customer and shows filtered empty state with reset", async () => {
    const calls = stubApi([{ path: PRODUCTS_PATH, body: page([]) }]);
    renderWithSession(<ProductsSection customers={[CUSTOMER]} onConnectRepository={vi.fn()} />);

    expect(await screen.findByText("Aún no hay productos")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filtrar por cliente"), { target: { value: C1 } });

    await waitFor(() => {
      expect(calls.some((call) => call.path.includes(`customerId=${C1}`))).toBe(true);
    });
    const resetButtons = await screen.findAllByRole("button", { name: "Limpiar filtros" });
    fireEvent.click(resetButtons[0] as HTMLElement);
    expect(await screen.findByText("Aún no hay productos")).toBeTruthy();
  });

  it("024 AC-06 hides connect actions when user lacks repositorios:crear", async () => {
    stubApi([{ path: PRODUCTS_PATH, body: page([PRODUCT_PARTIAL]) }]);
    renderWithSession(<ProductsSection customers={[CUSTOMER]} onConnectRepository={vi.fn()} />, VIEWER_SESSION);

    expect(await screen.findByText("SGDHabitat")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Acciones para SGDHabitat" })).toBeNull();
  });
});
