import { buttonVariants } from "@agentlab/ui/components/button";
import { describe, expect, it } from "vitest";

describe("018 AC-07 button sizes", () => {
  it("018 AC-07 sm, default and lg map to 32, 36 and 40 px heights without shadows", () => {
    expect(buttonVariants({ size: "sm" })).toContain("h-8");
    expect(buttonVariants({})).toContain("h-9");
    expect(buttonVariants({ size: "lg" })).toContain("h-10");
    for (const variant of ["default", "destructive", "outline", "secondary", "ghost", "link"] as const) {
      expect(buttonVariants({ variant })).not.toMatch(/(^|\s)shadow(-|\s|$)/);
    }
  });
});
