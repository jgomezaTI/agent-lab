// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markScrollEdges } from "../hooks/use-scroll-edges";
import { FormBody, ModalForm } from "./form-body";

const LABEL = "Nombre";
const FORM = "Nuevo cliente";

afterEach(cleanup);

function scroller(metrics: { readonly scrollTop: number; readonly clientHeight: number; readonly scrollHeight: number }): HTMLElement {
  const body = document.createElement("div");
  for (const [key, value] of Object.entries(metrics)) Object.defineProperty(body, key, { value });
  return body;
}

describe("022 FR-005 form body", () => {
  it("022 AC-02 the body keeps the form rhythm, drops the width cap and scrolls inside a flex form", () => {
    render(
      <div role="dialog">
        <ModalForm onSubmit={vi.fn(() => Promise.resolve())} aria-label={FORM}>
          <FormBody>
            <label htmlFor="n">{LABEL}</label>
            <input id="n" />
          </FormBody>
        </ModalForm>
      </div>,
    );
    const form = screen.getByRole("form", { name: FORM });
    expect(form.hasAttribute("novalidate")).toBe(true);
    expect(form.className).toContain("flex-col");
    const body = screen.getByLabelText(LABEL).parentElement;
    for (const name of ["form-stack", "form-dialog-body", "overflow-y-auto", "min-h-0", "flex-1", "px-6", "pb-6"]) {
      expect(body?.className).toContain(name);
    }
    expect(screen.getByText(LABEL).parentElement).toBe(body);
    expect(body?.getAttribute("aria-busy")).toBe("false");
    expect(screen.getByRole("dialog").getAttribute("data-scroll-top")).toBe("true");
  });

  it.each([
    [{ scrollTop: 0, clientHeight: 100, scrollHeight: 100 }, "true", "true"],
    [{ scrollTop: 0, clientHeight: 100, scrollHeight: 300 }, "true", "false"],
    [{ scrollTop: 100, clientHeight: 100, scrollHeight: 300 }, "false", "false"],
    [{ scrollTop: 200, clientHeight: 100, scrollHeight: 300 }, "false", "true"],
  ])("022 AC-02 scroll edges for %o: top %s, bottom %s", (metrics, top, bottom) => {
    const target = document.createElement("div");
    markScrollEdges(scroller(metrics), target);
    expect(target.getAttribute("data-scroll-top")).toBe(top);
    expect(target.getAttribute("data-scroll-bottom")).toBe(bottom);
  });
});
