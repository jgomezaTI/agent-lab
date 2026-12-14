// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../i18n";
import { ThemeSelect } from "./theme-select";

afterEach(() => {
  cleanup();
});

describe("018 AC-06 theme select", () => {
  it("018 AC-06 offers Claro, Oscuro and Sistema and reports valid choices only", () => {
    const onChange = vi.fn();
    render(<ThemeSelect theme="system" onChange={onChange} />);
    const select = screen.getByLabelText("Tema");
    expect([...select.querySelectorAll("option")].map((option) => option.textContent)).toEqual(["Claro", "Oscuro", "Sistema"]);
    fireEvent.change(select, { target: { value: "dark" } });
    expect(onChange).toHaveBeenCalledWith("dark");
  });
});
