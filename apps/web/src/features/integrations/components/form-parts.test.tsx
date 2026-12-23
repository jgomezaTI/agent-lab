// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { FieldErrors } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../i18n";
import { DEFAULT_CUSTOMER_MCP } from "../../../shared/testing/render";
import { Choices, CustomerField, FormAlerts } from "./form-parts";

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

  it("AC-02 shows the field alert and the save alert independently", () => {
    const view = render(<FormAlerts errors={{}} />);
    expect(screen.queryByRole("alert")).toBeNull();
    view.rerender(<FormAlerts errors={{ siteUrl: { type: "invalid_format" } }} />);
    expect(screen.getByRole("alert").textContent).toBe("Revisa los campos marcados.");
    const saveFailed = { root: { type: "server", message: "problem.conflict" } } as FieldErrors;
    view.rerender(<FormAlerts errors={saveFailed} />);
    expect(screen.getByRole("alert").textContent).toBe("Ya existe un registro con esos datos.");
  });

  it("AC-02 lists the customers under the Cliente label", () => {
    const field = { name: "customerId", onChange: () => Promise.resolve(), onBlur: () => Promise.resolve(), ref: () => undefined };
    render(<CustomerField customers={[{ id: "c1", slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: "x", deletedAt: null }]} field={field} />);
    expect(screen.getByLabelText("Cliente")).toBeTruthy();
    expect(screen.getByRole("option", { name: "Enaex" })).toBeTruthy();
  });
});
