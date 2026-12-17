// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ModalFormHarness } from "./modal-form-harness";
import { renderWithSession } from "./render";

const OPEN = "Nuevo secreto";
const FIELD = "Valor";

afterEach(cleanup);

async function openWith(isSecret: boolean): Promise<HTMLInputElement> {
  renderWithSession(<ModalFormHarness entity="secret" openLabel={OPEN} fieldLabel={FIELD} submitLabel="Guardar" isSecret={isSecret} save={() => Promise.resolve("s1")} />);
  fireEvent.click(await screen.findByRole("button", { name: OPEN }));
  await screen.findByRole("dialog", { name: OPEN });
  return screen.getByLabelText<HTMLInputElement>(FIELD);
}

describe("022 test harness ModalFormHarness", () => {
  it("022 AC-01 opens a labelled form dialog with one text field and the submit button", async () => {
    const field = await openWith(false);
    expect(field.type).toBe("text");
    expect(screen.getByRole("button", { name: "Guardar" })).toBeTruthy();
  });

  it("022 AC-01 a secret harness renders the field as a password", async () => {
    expect((await openWith(true)).type).toBe("password");
  });
});
