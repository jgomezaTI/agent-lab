// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/http";
import { renderWithSession } from "../testing/render";
import { EmptyState } from "./empty-state";
import { ProblemMessage, problemKey } from "./problem-message";

const RETRY = "Reintentar";
const problem = (status: number): ApiError => new ApiError(status, { type: "about:blank", title: "Internal Server Error", status, instance: "/", correlationId: "corr-123" });

afterEach(cleanup);

describe("019 AC-07 problem message and empty state", () => {
  it("019 AC-07 maps statuses to es-CL keys", () => {
    expect([403, 404, 409, 500].map((status) => problemKey(problem(status)))).toEqual(["problem.forbidden", "problem.notFound", "problem.conflict", "problem.unavailable"]);
    expect(problemKey(new Error("x"))).toBe("problem.unavailable");
  });

  it("019 AC-07 a 500 shows es-CL copy, the reference code and Reintentar, never the English title", async () => {
    const onRetry = vi.fn();
    renderWithSession(<ProblemMessage error={problem(500)} onRetry={onRetry} />);
    expect(await screen.findByText("No pudimos cargar la información. Intenta de nuevo.")).toBeTruthy();
    expect(screen.getByText("corr-123")).toBeTruthy();
    expect(screen.queryByText(/Internal Server Error/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: RETRY }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("019 AC-07 a 403 explains the missing access without Reintentar; empty state has no icon", async () => {
    renderWithSession(<ProblemMessage error={problem(403)} onRetry={vi.fn()} />);
    expect(await screen.findByText("No tienes permiso para ver esta información.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: RETRY })).toBeNull();
    cleanup();
    const { container } = renderWithSession(<EmptyState message="Aún no hay secretos." />);
    expect(await screen.findByText("Aún no hay secretos.")).toBeTruthy();
    expect(container.querySelector("svg, img")).toBeNull();
  });

  it("019 AC-07 Copiar puts the reference code on the clipboard and announces it", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderWithSession(<ProblemMessage error={problem(500)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copiar" }));
    expect(writeText).toHaveBeenCalledWith("corr-123");
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("Código copiado."); });
  });
});
