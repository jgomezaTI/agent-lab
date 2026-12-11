import { activitySearchQuery } from "@agentlab/contracts/audit";
import { describe, expect, it } from "vitest";
import { filtersFromSearch, searchFromFilters } from "./use-activity-search";

const C1 = "11111111-1111-4111-8111-111111111111";
const CREATED = "vault.secret_created";

describe("AC-06 activity filters in the URL", () => {
  it("AC-06 drops unknown event keys and malformed ids", () => {
    expect(activitySearchQuery.parse({ page: 0, eventKey: "nope", customerId: "c1" })).toEqual({});
    expect(activitySearchQuery.parse({ eventKey: CREATED, customerId: C1 })).toEqual({ eventKey: CREATED, customerId: C1 });
  });

  it("AC-06 maps search state to filters and back", () => {
    expect(filtersFromSearch({})).toEqual({ page: 1, eventKey: "", customerId: "" });
    expect(searchFromFilters({ page: 2, eventKey: CREATED, customerId: C1 })).toEqual({ page: 2, eventKey: CREATED, customerId: C1 });
    expect(searchFromFilters({ page: 1, eventKey: "bogus", customerId: "" })).toEqual({ page: undefined, eventKey: undefined, customerId: undefined });
  });
});
