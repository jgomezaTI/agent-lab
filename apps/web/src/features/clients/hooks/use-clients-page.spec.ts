import { clientsSearchQuery } from "@agentlab/contracts/clients";
import { describe, expect, it } from "vitest";
import { pageFromSearch, searchFromPage } from "./use-clients-page";

describe("N5 clients page in the URL", () => {
  it("N5 drops invalid page values through the contract schema", () => {
    expect(clientsSearchQuery.parse({ page: "abc" })).toEqual({});
    expect(clientsSearchQuery.parse({ page: 0 })).toEqual({});
    expect(clientsSearchQuery.parse({ page: "3" })).toEqual({ page: 3 });
  });

  it("N5 maps search state to the page number and back", () => {
    expect(pageFromSearch({})).toBe(1);
    expect(pageFromSearch({ page: 4 })).toBe(4);
    expect(searchFromPage(1)).toEqual({ page: undefined });
    expect(searchFromPage(2)).toEqual({ page: 2 });
  });
});
