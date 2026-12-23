// @vitest-environment jsdom
import type { CustomerView } from "@agentlab/contracts/clients";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, renderWithSession, stubApi } from "../../../shared/testing/render";
import { ProductForm } from "./product-form";

const CUSTOMERS: readonly CustomerView[] = [
  { id: "c1", displayName: "Acme", slug: "acme", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: "2026-12-23T00:00:00Z", deletedAt: null },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProductForm (026 AC-05, AC-07)", () => {
  it("026 AC-05 026 AC-07 validates required product name and slug in Spanish without generic banner", async () => {
    stubApi([]);
    renderWithSession(<ProductForm customers={CUSTOMERS} />);
    const submit = await screen.findByRole("button", { name: "Crear producto" });
    fireEvent.click(submit);
    const nameInput = screen.getByLabelText("Nombre");
    await waitFor(() => {
      expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    });
    expect((await screen.findAllByText("Completa este campo.")).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("Revisa los campos marcados.")).toBeNull();
  });
});
