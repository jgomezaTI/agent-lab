// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FieldShell, fieldControlProps } from "./field-shell";

afterEach(cleanup);

describe("FieldShell (026 AC-05, AC-06)", () => {
  it("026 AC-05 026 AC-06 links permanent hint and field error via aria-describedby and sets aria-invalid", () => {
    render(
      <FieldShell id="secret-name" label="Nombre" hint="Solo minúsculas y guiones." error="Formato inválido.">
        <input {...fieldControlProps("secret-name", { hasHint: true, hasError: true })} />
      </FieldShell>,
    );
    const input = screen.getByLabelText("Nombre");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("secret-name-hint secret-name-error");
    expect(screen.getByText("Solo minúsculas y guiones.")).toBeTruthy();
    expect(screen.getByText("Formato inválido.")).toBeTruthy();
  });
});
