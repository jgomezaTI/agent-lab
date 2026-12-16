// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { FormActions } from "./form-actions";

const SAVE = "Guardar";

afterEach(cleanup);

describe("019 AC-08 form actions row", () => {
  it("020 AC-04 the row keeps 8 px between buttons and 16 px above it", async () => {
    renderWithSession(<FormActions><button type="submit">{SAVE}</button></FormActions>);
    const row = (await screen.findByRole("button", { name: SAVE })).parentElement;
    expect(row?.className).toContain("gap-2");
    expect(row?.className).toContain("mt-4");
  });

  it("019 AC-08 outside a creation section the row has no Cancelar or status of its own", async () => {
    renderWithSession(<FormActions><button type="submit">{SAVE}</button></FormActions>);
    expect(await screen.findByRole("button", { name: SAVE })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("019 AC-08 a form outside a creation section gets Cancelar by passing onCancel", async () => {
    const onCancel = vi.fn();
    renderWithSession(<FormActions onCancel={onCancel}><button type="submit">{SAVE}</button></FormActions>);
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
