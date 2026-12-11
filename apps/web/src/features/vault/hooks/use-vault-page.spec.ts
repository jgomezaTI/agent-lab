import { vaultSearchQuery } from "@agentlab/contracts/vault";
import { describe, expect, it } from "vitest";
import { pageFromSearch, searchFromPage } from "./use-vault-page";

describe("N5 vault page in the URL", () => {
  it("N5 drops invalid page values through the contract schema", () => {
    expect(vaultSearchQuery.parse({ page: "abc" })).toEqual({});
    expect(vaultSearchQuery.parse({ page: 0 })).toEqual({});
    expect(vaultSearchQuery.parse({ page: "3" })).toEqual({ page: 3 });
  });

  it("N5 maps search state to the page number and back", () => {
    expect(pageFromSearch({})).toBe(1);
    expect(pageFromSearch({ page: 4 })).toBe(4);
    expect(searchFromPage(1)).toEqual({ page: undefined });
    expect(searchFromPage(2)).toEqual({ page: 2 });
  });
});
