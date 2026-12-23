// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../../i18n";
import { errMsg, fieldAriaProps, FieldError } from "./field-error";

const FIELD_ID = "owner-input";
const HINT_ID = "owner-input-hint";

afterEach(() => {
  cleanup();
});

describe("024 AC-10 FieldError and ARIA helpers", () => {
  it("024 AC-10 computes errMsg and aria-invalid/aria-describedby combinations", () => {
    expect(errMsg({ owner: { message: "clients.mcpConfig.validation.invalidGithubOwner" } }, "owner")).toBe(
      "clients.mcpConfig.validation.invalidGithubOwner",
    );
    expect(errMsg({ owner: { message: 123 } }, "owner")).toBeUndefined();
    expect(fieldAriaProps(FIELD_ID, undefined)).toEqual({ "aria-invalid": false, "aria-describedby": undefined });
    expect(fieldAriaProps(FIELD_ID, "err.key", HINT_ID)).toEqual({
      "aria-invalid": true,
      "aria-describedby": `${HINT_ID} ${FIELD_ID}-err`,
    });
  });

  it("024 AC-10 renders translated i18n message, generic fallback, or null when absent", () => {
    const { rerender, container } = render(<FieldError id="e1" message={undefined} />);
    expect(container.firstChild).toBeNull();
    rerender(<FieldError id="e1" message="repos.validation.sameBranch" />);
    expect(screen.getByRole("alert").textContent).toBe(
      "La rama de producción (master) y la rama de integración (testing) deben ser distintas.",
    );
    rerender(<FieldError id="e1" message="unknown.key" />);
    expect(screen.getByRole("alert").textContent).toBe("Revisa los campos marcados.");
  });
});
