// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/http";
import { useModalSubmit } from "./use-modal-submit";

afterEach(cleanup);

function Harness({ mutate }: { readonly mutate: () => Promise<unknown> }) {
  const form = useForm<{ name: string; allowedHost: string }>({ defaultValues: { name: "a", allowedHost: "bad" } });
  const onSubmit = useModalSubmit(form, mutate, {
    fieldNames: ["name", "allowedHost"],
    conflictField: { field: "name", messageKey: "validation.duplicate" },
  });
  return (
    <form onSubmit={(event) => { void onSubmit(event); }}>
      <input aria-label="#" {...form.register("name")} />
      <p data-testid="name-err">{form.formState.errors.name?.message ?? ""}</p>
      <input aria-label="*" {...form.register("allowedHost")} />
      <p data-testid="host-err">{form.formState.errors.allowedHost?.message ?? ""}</p>
      <p data-testid="root-err">{form.formState.errors.root?.message ?? ""}</p>
      <button type="submit">?</button>
    </form>
  );
}

describe("useModalSubmit (026 AC-08, AC-09)", () => {
  it("026 AC-08 026 AC-09 maps 422 problem.errors[] to field errors and focuses the first invalid field", async () => {
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(422, {
        type: "about:blank",
        title: "Unprocessable Entity",
        status: 422,
        instance: "/api/v1/secrets",
        correlationId: "corr-422",
        errors: [{ path: "allowedHost", code: "invalid", message: "Invalid host" }],
      }),
    );
    render(<Harness mutate={mutate} />);
    fireEvent.click(screen.getByRole("button", { name: "?" }));
    await waitFor(() => {
      expect(screen.getByTestId("host-err").textContent).toBe("Invalid host");
    });
    expect(document.activeElement).toBe(screen.getByLabelText("*"));
    expect(screen.getByTestId("root-err").textContent).toBe("");
  });

  it("026 AC-08 falls back to root error when 422 path does not match any form field", async () => {
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(422, {
        type: "about:blank",
        title: "Unprocessable Entity",
        status: 422,
        instance: "/api/v1/secrets",
        correlationId: "corr-422",
        errors: [{ path: "unknownField", code: "invalid", message: "Error general" }],
      }),
    );
    render(<Harness mutate={mutate} />);
    fireEvent.click(screen.getByRole("button", { name: "?" }));
    await waitFor(() => {
      expect(screen.getByTestId("root-err").textContent).toBe("problem.invalid");
    });
  });
});
