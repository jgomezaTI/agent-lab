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
const SHADOW = "shadow-dialog";
const ROUNDED = "rounded-lg";
const CLOSE = "Cerrar";
const CLOSE_SIZE = "size-8";

afterEach(cleanup);

describe("021 AC-02 overlay elevation", () => {
  it("021 AC-02 DialogContent sits on the popover surface with the level-3 shadow and no border", () => {
    render(
      <Dialog open>
        <DialogContent closeLabel={CLOSE}>
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{DESCRIPTION}</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain(POPOVER);
    expect(dialog.className).toContain(SHADOW);
    expect(dialog.className).toContain(ROUNDED);
    expect(dialog.className).not.toMatch(BORDER_CLASS);
  });

  it("021 AC-02 a dialog can still override its surface (mobile navigation uses bg-sidebar and rounded-none)", () => {
    render(
      <Dialog open>
        <DialogContent closeLabel={CLOSE} className="rounded-none bg-sidebar">
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{DESCRIPTION}</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("bg-sidebar");
    expect(dialog.className).toContain("rounded-none");
    expect(dialog.className).not.toContain(POPOVER);
    expect(dialog.className).not.toContain(ROUNDED);
  });

  it("022 AC-03 the default content keeps its classic classes and gets the 32 px close button as its last child", () => {
    render(
      <Dialog open>
        <DialogContent closeLabel={CLOSE}>
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{DESCRIPTION}</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("max-w-lg");
    expect(dialog.className).toContain("p-6");
    const close = screen.getByRole("button", { name: CLOSE });
    expect(close.className).toContain(CLOSE_SIZE);
    expect(close.className).toContain("rounded-md");
    expect(close.className).toContain("top-4");
    expect(dialog.lastElementChild).toBe(close);
  });

  it.each([
    ["sm", "max-w-[480px]"],
    ["md", "max-w-[560px]"],
  ] as const)("022 AC-03 AC-13 AC-15 the %s form size is a borderless card that becomes a bottom sheet", (size, width) => {
    render(
      <Dialog open>
        <DialogContent closeLabel={CLOSE} size={size}>
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{DESCRIPTION}</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    for (const name of [width, ROUNDED, SHADOW, "p-0", "gap-0", "flex-col", "max-sm:bottom-0", "max-sm:rounded-t-lg", "max-sm:rounded-b-none", "max-sm:max-h-[calc(100dvh-16px)]", "zoom-in-98", "motion-reduce:animate-none"]) {
      expect(dialog.className).toContain(name);
    }
    expect(dialog.className).not.toMatch(BORDER_CLASS);
    expect(dialog.className).not.toContain("slide-in-from-top-[48%]");
    const close = screen.getByRole("button", { name: CLOSE });
    expect(close.className).toContain(CLOSE_SIZE);
    expect(close.className).toContain("top-3");
    expect(dialog.lastElementChild).toBe(close);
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

