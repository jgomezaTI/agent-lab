import { toolSearchQuery } from "@agentlab/contracts/catalog";
import { describe, expect, it } from "vitest";
import { filtersFromSearch, searchFromFilters } from "./use-tool-search";

const C1 = "11111111-1111-4111-8111-111111111111";

describe("AC-05 tool filters in the URL", () => {
  it("AC-05 drops invalid search values through the contract schema", () => {
    expect(toolSearchQuery.parse({ page: "abc", customerId: "c1", lifecycleStatus: "hacked", compliant: "maybe" })).toEqual({});
    expect(toolSearchQuery.parse({ page: 2, customerId: C1, lifecycleStatus: "testing", compliant: false })).toEqual({
      page: 2,
      customerId: C1,
      lifecycleStatus: "testing",
      compliant: false,
    });
  });

  it("AC-05 maps search state to select values and back", () => {
    expect(filtersFromSearch({})).toEqual({ page: 1, customerId: "", lifecycleStatus: "", compliant: "" });
    const filters = filtersFromSearch({ page: 3, customerId: C1, lifecycleStatus: "approved", compliant: true });
    expect(filters).toEqual({ page: 3, customerId: C1, lifecycleStatus: "approved", compliant: "true" });
    expect(searchFromFilters(filters)).toEqual({ page: 3, customerId: C1, lifecycleStatus: "approved", compliant: true });
    expect(searchFromFilters({ page: 1, customerId: "", lifecycleStatus: "", compliant: "false" })).toEqual({
      page: undefined,
      customerId: undefined,
      lifecycleStatus: undefined,
      compliant: false,
    });
  });
});
