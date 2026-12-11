import { proposalSearchQuery } from "@agentlab/contracts/mcp-factory";
import { describe, expect, it } from "vitest";
import { isInFlight } from "../api/mcp-factory";
import { filtersFromSearch, searchFromFilters } from "./use-proposal-search";

const ID = "44444444-4444-4444-8444-444444444444";

describe("015 proposal search state in the URL", () => {
  it("drops invalid search values through the contract schema", () => {
    expect(proposalSearchQuery.parse({ page: "x", status: "hacked", proposalId: "1; drop" })).toEqual({});
    expect(proposalSearchQuery.parse({ page: 2, status: "approved", proposalId: ID })).toEqual({ page: 2, status: "approved", proposalId: ID });
  });

  it("maps search to filters (with a page fallback status) and back", () => {
    expect(filtersFromSearch({})).toEqual({ page: 1, status: "", proposalId: "" });
    expect(filtersFromSearch({}, "pending_approval")).toEqual({ page: 1, status: "pending_approval", proposalId: "" });
    expect(searchFromFilters({ page: 1, status: "", proposalId: "" })).toEqual({ page: undefined, status: undefined, proposalId: undefined });
    expect(searchFromFilters({ page: 3, status: "pr_open", proposalId: ID })).toEqual({ page: 3, status: "pr_open", proposalId: ID });
  });

  it("polls only while generation or publishing is running", () => {
    expect([isInFlight("queued"), isInFlight("generating"), isInFlight("publishing")]).toEqual([true, true, true]);
    expect([isInFlight("pending_approval"), isInFlight("gate_failed"), isInFlight(undefined)]).toEqual([false, false, false]);
  });
});
