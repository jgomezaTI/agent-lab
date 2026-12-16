// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/http";
import { renderWithSession } from "../testing/render";
import { EmptyState } from "./empty-state";
import { isRetryable, ProblemMessage, problemKey } from "./problem-message";

const RETRY = "Reintentar";
const EMPTY_TITLE = "Sin secretos";
const EMPTY_MESSAGE = "Aún no hay secretos.";
const OFFLINE = (): TypeError => new TypeError("Failed to fetch");
const problem = (status: number): ApiError => new ApiError(status, { type: "about:blank", title: "Internal Server Error", status, instance: "/", correlationId: "corr-123" });

afterEach(cleanup);

describe("019 AC-07 problem message and empty state", () => {
  it("019 AC-07 maps statuses to es-CL keys", () => {
    const statuses = [400, 401, 403, 404, 409, 422, 429, 500, 503];
    expect(statuses.map((status) => problemKey(problem(status)))).toEqual(["problem.invalid", "problem.sessionExpired", "problem.forbidden", "problem.notFound", "problem.conflict", "problem.invalid", "problem.rateLimited", "problem.server", "problem.server"]);
    expect(statuses.map((status) => isRetryable(problem(status)))).toEqual([false, false, false, false, false, false, true, true, true]);
    expect(problemKey(OFFLINE())).toBe("problem.network");
    expect(isRetryable(OFFLINE())).toBe(true);
    expect(problemKey(new Error("x"))).toBe("problem.unavailable");
  });

  it("019 AC-07 a 500 shows es-CL copy, the reference code and Reintentar, never the English title", async () => {
    const onRetry = vi.fn();
    renderWithSession(<ProblemMessage error={problem(500)} onRetry={onRetry} />);
    expect(await screen.findByText("Ocurrió un problema en el servidor. Intenta de nuevo.")).toBeTruthy();
    expect(screen.getByText("Código de seguimiento:", { exact: false })).toBeTruthy();
    expect(screen.getByText("corr-123")).toBeTruthy();
    expect(screen.queryByText(/Internal Server Error/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: RETRY }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("019 AC-07 020 AC-07 a 403 explains the missing access without Reintentar; the empty state has a title, a sentence and a decorative glyph only", async () => {
    renderWithSession(<ProblemMessage error={problem(403)} onRetry={vi.fn()} />);
    expect(await screen.findByText("No tienes acceso a esta sección.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: RETRY })).toBeNull();
    cleanup();
    const { container } = renderWithSession(<EmptyState title={EMPTY_TITLE} description={EMPTY_MESSAGE} />);
    expect(await screen.findByText(EMPTY_MESSAGE)).toBeTruthy();
    expect(screen.getByText(EMPTY_TITLE)).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("svg[aria-hidden='true']")).toHaveLength(1);
    expect(container.innerHTML).not.toMatch(/dashed/u);
  });

  it("019 AC-07 Copiar puts the reference code on the clipboard and announces it", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderWithSession(<ProblemMessage error={problem(500)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copiar" }));
    expect(writeText).toHaveBeenCalledWith("corr-123");
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("Código copiado."); });
  });

  it("019 AC-07 404, 409 and 422 never offer Reintentar; a network failure does", async () => {
    for (const status of [404, 409, 422]) {
      renderWithSession(<ProblemMessage error={problem(status)} onRetry={vi.fn()} />);
      expect(await screen.findByRole("alert")).toBeTruthy();
      expect(screen.queryByRole("button", { name: RETRY })).toBeNull();
      cleanup();
    }
    renderWithSession(<ProblemMessage error={OFFLINE()} onRetry={vi.fn()} />);
    expect(await screen.findByText("No hay conexión con el servidor.")).toBeTruthy();
    expect(screen.getByRole("button", { name: RETRY })).toBeTruthy();
  });

  it("019 AC-07 a refused or missing clipboard is announced instead of failing silently", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(() => Promise.reject(new Error("denied"))) }, configurable: true });
    renderWithSession(<ProblemMessage error={problem(500)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copiar" }));
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("No se pudo copiar el código. Selecciónalo y cópialo a mano."); });
    cleanup();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    renderWithSession(<ProblemMessage error={problem(500)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copiar" }));
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("No se pudo copiar el código. Selecciónalo y cópialo a mano."); });
  });
});
