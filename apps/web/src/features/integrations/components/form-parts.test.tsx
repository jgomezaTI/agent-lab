// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../../i18n";
import { DEFAULT_CUSTOMER_MCP } from "../../../shared/testing/render";
import { Choices, CustomerField } from "./form-parts";

afterEach(() => {
  cleanup();
});

describe("AC-02 integration form parts", () => {
  it("AC-02 renders a placeholder and one option per choice", () => {
    render(
      <select>
        <Choices choices={[{ id: "a", label: "Uno" }, { id: "b", label: "Dos" }]} />
      </select>,
    );
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Selecciona una opción", "Uno", "Dos"]);
  });

  it("AC-02 026 AC-05 lists the customers under the Cliente label and binds aria-invalid when error is set", () => {
    const field = { name: "customerId", onChange: () => Promise.resolve(), onBlur: () => Promise.resolve(), ref: () => undefined };
    render(
      <CustomerField
        customers={[{ id: "c1", slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: "x", deletedAt: null }]}
        field={field}
        error="Selecciona una opción."
      />,
    );
    const select = screen.getByLabelText("Cliente");
    expect(select.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Selecciona una opción.")).toBeTruthy();
    expect(screen.getByRole("option", { name: "Enaex" })).toBeTruthy();
  });
});
