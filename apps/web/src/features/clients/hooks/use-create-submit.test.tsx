// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../i18n";
import { ApiError } from "../../../shared/api/http";
import { ToastHost } from "../../../shared/components/toast";
import { useCreateSubmit } from "./use-create-submit";

const SAVE = "Guardar";
const TOAST_TITLE = "No se pudo guardar";

interface Values { readonly name: string }

function Form({ save }: { readonly save: (values: Values) => Promise<unknown> }): ReactElement {
  const form = useForm<Values>({ defaultValues: { name: "Enaex" } });
  const onSubmit = useCreateSubmit(form, save);
  const message = form.formState.errors.root?.message;
  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <button type="submit">{SAVE}</button>
      {message === undefined ? null : <p role="alert">{message}</p>}
    </form>
  );
}

afterEach(cleanup);

describe("021 AC-16 useCreateSubmit failures", () => {
  it("021 AC-16 a 500 keeps the inline save error and raises a danger toast with the server cause", async () => {
    render(<ToastHost><Form save={() => Promise.reject(new ApiError(500, null))} /></ToastHost>);
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByText(TOAST_TITLE)).toBeTruthy();
    expect(screen.getByText("Ocurrió un problema en el servidor. Intenta de nuevo.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("form.saveFailed");
  });

  it("021 AC-16 a successful save raises no danger toast", async () => {
    render(<ToastHost><Form save={() => Promise.resolve({})} /></ToastHost>);
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    await screen.findByRole("button", { name: SAVE });
    expect(screen.queryByText(TOAST_TITLE)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
