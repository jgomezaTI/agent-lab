// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PageNote, PageSection } from "./page-section";

const TITLE = "Clientes";
const ACTION = "Nuevo producto";
const NESTED = "Reglas";
const NOTE = "Los valores se guardan cifrados.";

afterEach(cleanup);

describe("020 AC-02 page section", () => {
  it("020 AC-02 a titled section is a region named by its h2, with the actions beside it", () => {
    render(
      <PageSection title={TITLE} actions={<button type="button">{ACTION}</button>}>
        <p>{TITLE}</p>
      </PageSection>,
    );
    expect(screen.getByRole("region", { name: TITLE })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: TITLE })).toBeTruthy();
    expect(screen.getByRole("button", { name: ACTION })).toBeTruthy();
  });

  it("020 AC-02 level 3 renders an h3 and a section without title has no heading or region", () => {
    render(
      <>
        <PageSection title={NESTED} level={3}>
          <p>{NESTED}</p>
        </PageSection>
        <PageSection>
          <p>{TITLE}</p>
        </PageSection>
      </>,
    );
    expect(screen.getByRole("heading", { level: 3, name: NESTED })).toBeTruthy();
    expect(screen.getAllByRole("region")).toHaveLength(1);
  });

  it("020 AC-02 notes keep the reading measure and low emphasis", () => {
    render(<PageNote>{NOTE}</PageNote>);
    const note = screen.getByText(NOTE);
    expect(note.className).toContain("max-w-prose");
    expect(note.className).toContain("text-muted-foreground");
  });
});
