// @vitest-environment jsdom
import { createSubmit } from "./create-submit";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../i18n";
import { ApiError } from "../../../shared/api/http";
import { ToastHost } from "../../../shared/components/toast";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { SUBMIT_LABEL as SAVE, SubmitForm } from "../../../shared/testing/submit-form";

const DEFAULTS = { name: "regla" };

function Form({ save }: { readonly save: () => Promise<unknown> }): ReactElement {
  const form = useForm<typeof DEFAULTS>({ defaultValues: DEFAULTS });
  const onSubmit = createSubmit(form, save, { defaults: DEFAULTS, announce: () => undefined, failed: useFailureToast() });
  return <SubmitForm onSubmit={onSubmit} error={form.formState.errors.root?.message} />;
}

afterEach(cleanup);

describe("021 AC-16 createSubmit failures", () => {
  it("021 AC-16 a 409 shows the conflict cause inline (021 review B7) and raises a danger toast with the conflict cause", async () => {
    render(<ToastHost><Form save={() => Promise.reject(new ApiError(409, null))} /></ToastHost>);
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByText("No se pudo guardar")).toBeTruthy();
    expect(screen.getByText("Ya existe un registro con esos datos.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("problem.conflict");
  });
});
