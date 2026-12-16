// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ListBlock, PageNote, PageSection } from "./page-section";

const TITLE = "Clientes";
const ACTION = "Nuevo producto";
const NESTED = "Reglas";
const NOTE = "Los valores se guardan cifrados.";
const HIDDEN = "Propuestas";

afterEach(cleanup);

describe("020 AC-04 page section", () => {
  it("020 AC-04 a titled section is a region named by its h2 (16 px semibold), with the actions beside it", () => {
    render(
      <PageSection title={TITLE} actions={<button type="button">{ACTION}</button>}>
        <p>{TITLE}</p>
      </PageSection>,
    );
    expect(screen.getByRole("region", { name: TITLE })).toBeTruthy();
    const heading = screen.getByRole("heading", { level: 2, name: TITLE });
    expect(heading.className).toContain("text-base font-semibold");
    expect(screen.getByRole("button", { name: ACTION })).toBeTruthy();
    expect(screen.getByRole("region", { name: TITLE }).className).toContain("gap-3");
  });

  it("020 AC-04 level 3 renders a 14 px h3 and a section without title has no heading or region", () => {
    render(
      <>
        <PageSection title={NESTED} level="h3">
          <p>{NESTED}</p>
        </PageSection>
        <PageSection>
          <p>{TITLE}</p>
        </PageSection>
      </>,
    );
    expect(screen.getByRole("heading", { level: 3, name: NESTED }).className).toContain("text-sm");
    expect(screen.getAllByRole("region")).toHaveLength(1);
  });

  it("020 AC-04 a hidden title stays in the accessibility tree as an sr-only heading", () => {
    render(
      <PageSection title={HIDDEN} isTitleHidden>
        <p>{TITLE}</p>
      </PageSection>,
    );
    expect(screen.getByRole("heading", { level: 2, name: HIDDEN }).parentElement?.className).toBe("sr-only");
  });

  it("020 AC-04 a page note keeps the 65 character measure and low emphasis", () => {
    render(<PageNote>{NOTE}</PageNote>);
    const note = screen.getByText(NOTE);
    expect(note.className).toContain("max-w-[65ch]");
    expect(note.className).toContain("text-muted-foreground");
  });

  it("020 AC-05 a list block puts 16 px between the toolbar and the list and 12 px inside the list", () => {
    const { container } = render(
      <ListBlock toolbar={<p>{NOTE}</p>}>
        <p>{TITLE}</p>
      </ListBlock>,
    );
    expect(container.firstElementChild?.className).toContain("gap-4");
    expect(screen.getByText(TITLE).parentElement?.className).toContain("gap-3");
  });
});
