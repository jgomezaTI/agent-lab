// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { complianceOf, lifecycleOf, ToolFilterBar } from "./tool-filters";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-05 tool filters", () => {
  it("AC-05 accepts only known lifecycle and compliance values", () => {
    expect(lifecycleOf("approved")).toBe("approved");
    expect(lifecycleOf("hacked")).toBe("");
    expect(complianceOf("true")).toBe("true");
    expect(complianceOf("maybe")).toBe("");
  });

  it("AC-05 resets to page 1 when a filter changes", async () => {
    stubApi([{ path: "/api/v1/clients", body: page([{ id: "c1", slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: "x", deletedAt: null }]) }]);
    const onChange = vi.fn();
    renderWithSession(<ToolFilterBar filters={{ page: 3, customerId: "", lifecycleStatus: "", compliant: "" }} onChange={onChange} />);
    await screen.findByRole("option", { name: "Enaex" });
    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "c1" } });
    expect(onChange).toHaveBeenCalledWith({ page: 1, customerId: "c1", lifecycleStatus: "", compliant: "" });
  });
});
