// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../i18n";
import { ThemeSelect } from "./theme-select";

afterEach(() => {
  cleanup();
});

describe("018 AC-06 theme segmented control", () => {
  it("018 AC-06 offers Claro, Oscuro and Sistema as one radio group and reports the choice", () => {
    const onChange = vi.fn();
    render(<ThemeSelect theme="system" onChange={onChange} />);
    const group = screen.getByRole("group", { name: "Tema" });
    const radios = screen.getAllByRole<HTMLInputElement>("radio");
    expect(radios.map((radio) => radio.labels?.[0]?.textContent)).toEqual(["Claro", "Oscuro", "Sistema"]);
    expect(group.contains(radios[0] ?? null)).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Sistema" }).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Oscuro" }));
    expect(onChange).toHaveBeenCalledWith("dark");
  });
});
