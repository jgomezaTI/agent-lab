// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAnnounceCreated, useCreateSection } from "../hooks/use-create-section";
import { renderWithSession } from "../testing/render";
import { CreateSection, CreateTrigger } from "./create-section";
import { FormActions } from "./form-actions";
import { ToastHost } from "./toast";

const OPEN = "Nuevo secreto";
const OTHER = "Crear desde la lista";
const HIDE = "Ocultar";
const FIELD = "Nombre";
const SECTION_ID = "create-test";
const SAVE = "Guardar";
const CREATED = "Secreto creado";

function SaveButton(): ReactElement {
  const announce = useAnnounceCreated();
  return <button type="button" onClick={announce}>{SAVE}</button>;
}

function Harness(): ReactElement {
  const section = useCreateSection(SECTION_ID);
  return (
    <ToastHost>
      <CreateTrigger section={section} label={OPEN} />
      <CreateTrigger section={section} label={OTHER} variant="outline" />
      <CreateSection section={section} title={OPEN} entity="secret">
        <label htmlFor="name">{FIELD}</label>
        <input id="name" />
        <FormActions>
          <SaveButton />
        </FormActions>
      </CreateSection>
    </ToastHost>
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = (): void => undefined;
});
afterEach(cleanup);

describe("019 AC-08 creation section", () => {
  it("019 AC-08 starts collapsed and hidden, with a disclosure trigger", async () => {
    renderWithSession(<Harness />);
    const trigger = await screen.findByRole("button", { name: OPEN });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-controls")).toBe(SECTION_ID);
    expect(document.getElementById(SECTION_ID)?.hidden).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("019 AC-08 opening expands and focuses the first field", async () => {
    renderWithSession(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: OPEN }));
    expect(document.getElementById(SECTION_ID)?.hidden).toBe(false);
    expect(screen.getByRole("button", { name: OPEN }).getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(screen.getByLabelText(FIELD));
  });

  it("019 AC-08 Ocultar keeps values and returns focus to the trigger that opened it", async () => {
    renderWithSession(<Harness />);
    const other = await screen.findByRole("button", { name: OTHER });
    fireEvent.click(other);
    const input = screen.getByLabelText<HTMLInputElement>(FIELD);
    fireEvent.change(input, { target: { value: "enaex" } });
    fireEvent.click(screen.getByRole("button", { name: HIDE }));
    expect(document.getElementById(SECTION_ID)?.hidden).toBe(true);
    expect(document.activeElement).toBe(other);
    expect(input.value).toBe("enaex");
  });

  it("019 AC-08 021 AC-16 Cancelar clears the values, closes and returns focus; a save raises the entity toast", async () => {
    renderWithSession(<Harness />);
    const trigger = await screen.findByRole("button", { name: OPEN });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByText(CREATED)).toBeTruthy();
    expect(document.getElementById(SECTION_ID)?.querySelector("[role='status']")).toBeNull();
    fireEvent.change(screen.getByLabelText(FIELD), { target: { value: "enaex" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(document.getElementById(SECTION_ID)?.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(screen.getByLabelText<HTMLInputElement>(FIELD).value).toBe("");
  });

  it("019 AC-08 020 AC-04 the submit button and a default-size outline Cancelar share one row 8 px apart, with no saved status line (021 AC-16)", async () => {
    renderWithSession(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: OPEN }));
    const save = screen.getByRole("button", { name: SAVE });
    const cancel = screen.getByRole("button", { name: "Cancelar" });
    const row = save.parentElement;
    expect(cancel.parentElement).toBe(row);
    expect(row?.className).toContain("flex");
    expect(row?.className).toContain("gap-2");
    expect(row?.className).toContain("mt-4");
    expect(cancel.className).toContain("h-9");
    expect(row?.querySelector("[role='status']")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Cancelar" })).toHaveLength(1);
  });
});
