import { badgeVariants } from "@agentlab/ui/components/badge";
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

describe("021 AC-05 accent hover and soft badges", () => {
  it("021 AC-05 the primary button hovers to the primary-hover token, not an opacity step", () => {
    expect(buttonVariants({})).toContain("hover:bg-primary-hover");
    expect(buttonVariants({})).not.toContain("bg-primary/90");
  });

  it("021 AC-05 badges carry no accent fill: neutral soft for default, outline and secondary, danger soft for destructive", () => {
    for (const variant of ["default", "outline", "secondary"] as const) {
      expect(badgeVariants({ variant })).toContain("bg-neutral-soft text-neutral-ink");
    }
    expect(badgeVariants({ variant: "destructive" })).toContain("bg-danger-soft text-danger-ink");
    for (const variant of ["default", "outline", "secondary", "destructive"] as const) {
      expect(badgeVariants({ variant })).not.toMatch(/bg-primary|bg-destructive/u);
    }
  });
});
