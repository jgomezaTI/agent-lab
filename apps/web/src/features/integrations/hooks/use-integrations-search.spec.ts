import { integrationsSearchQuery } from "@agentlab/contracts/integrations";
import { describe, expect, it } from "vitest";
import { pagesFromSearch, searchFromPages } from "./use-integrations-search";

describe("AC-02 integrations pages in the URL", () => {
  it("AC-02 drops invalid page values through the contract schema", () => {
    expect(integrationsSearchQuery.parse({ rulesPage: "abc", deliveriesPage: 0 })).toEqual({});
    expect(integrationsSearchQuery.parse({ rulesPage: "2", deliveriesPage: "5" })).toEqual({ rulesPage: 2, deliveriesPage: 5 });
  });

  it("AC-02 maps search state to both page numbers and back", () => {
    expect(pagesFromSearch({})).toEqual({ rulesPage: 1, deliveriesPage: 1 });
    expect(pagesFromSearch({ rulesPage: 3 })).toEqual({ rulesPage: 3, deliveriesPage: 1 });
    expect(searchFromPages({ rulesPage: 1, deliveriesPage: 1 })).toEqual({ rulesPage: undefined, deliveriesPage: undefined });
    expect(searchFromPages({ rulesPage: 2, deliveriesPage: 4 })).toEqual({ rulesPage: 2, deliveriesPage: 4 });
  });
});
