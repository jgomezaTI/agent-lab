// @vitest-environment jsdom
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@agentlab/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@agentlab/ui/components/dropdown-menu";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const BORDER_CLASS = /(^|\s)border(\s|$)/u;
const TITLE = "Título";
const DESCRIPTION = "Descripción";
const ACTIONS = "Acciones";
const ITEM = "Editar";
const POPOVER = "bg-popover";

afterEach(cleanup);

describe("021 AC-02 overlay elevation", () => {
  it("021 AC-02 DialogContent sits on the popover surface with the level-3 shadow and no border", () => {
    render(
      <Dialog open>
        <DialogContent closeLabel="Cerrar">
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{DESCRIPTION}</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain(POPOVER);
    expect(dialog.className).toContain("shadow-dialog");
    expect(dialog.className).toContain("rounded-lg");
    expect(dialog.className).not.toMatch(BORDER_CLASS);
  });

  it("021 AC-02 a dialog can still override its surface (mobile navigation uses bg-sidebar and rounded-none)", () => {
    render(
      <Dialog open>
        <DialogContent closeLabel="Cerrar" className="rounded-none bg-sidebar">
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{DESCRIPTION}</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("bg-sidebar");
    expect(dialog.className).toContain("rounded-none");
    expect(dialog.className).not.toContain(POPOVER);
    expect(dialog.className).not.toContain("rounded-lg");
  });

  it("021 AC-02 DropdownMenuContent uses the level-2 shadow on the popover surface and no border", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>{ACTIONS}</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>{ITEM}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const menu = screen.getByRole("menu");
    expect(menu.className).toContain(POPOVER);
    expect(menu.className).toContain("shadow-popover");
    expect(menu.className).not.toMatch(BORDER_CLASS);
  });
});

