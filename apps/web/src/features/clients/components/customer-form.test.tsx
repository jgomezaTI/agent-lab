// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession, stubApi } from "../../../shared/testing/render";
import { CustomerForm } from "./customer-form";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CustomerForm (026 FR-011)", () => {
  it("026 FR-011 shows Completa este campo on empty submit instead of format errors", async () => {
    stubApi([]);
    renderWithSession(<CustomerForm />);
    fireEvent.click(await screen.findByRole("button", { name: "Crear cliente" }));
    const requiredMessages = await screen.findAllByText("Completa este campo.");
    expect(requiredMessages.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/Usa solo minúsculas, números/)).toBeNull();
  });
});
