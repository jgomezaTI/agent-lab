// @vitest-environment jsdom
import { Badge } from "@agentlab/ui/components/badge";
import { Card } from "@agentlab/ui/components/card";
import { Table, TableBody, TableHeader, TableRow } from "@agentlab/ui/components/table";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const VARIANTS = ["default", "secondary", "destructive", "outline"] as const;

afterEach(cleanup);

describe("020 AC-01 hairline borders", () => {
  it("020 AC-01 021 AC-01 Card is elevated with shadow-card and no border; every Badge variant is a soft pill with a transparent border", () => {
    const { container } = render(
      <>
        <Card />
        {VARIANTS.map((variant) => <Badge key={variant} variant={variant} />)}
      </>,
    );
    const [card, ...badges] = Array.from(container.children);
    expect(card?.className).toContain("shadow-card");
    expect(card?.className).not.toMatch(/(^|\s)border(-border)?(\s|$)/);
    for (const element of badges) {
      expect(element.className).toContain("border-transparent");
      expect(element.className).toContain("rounded-full");
      expect(element.className).not.toContain("bg-primary");
    }
  });

  it("020 AC-01 the table header and body rows use border-border", () => {
    const { container } = render(
      <Table>
        <TableHeader>
          <TableRow />
        </TableHeader>
        <TableBody>
          <TableRow />
        </TableBody>
      </Table>,
    );
    expect(container.querySelector("thead")?.className).toContain("[&_tr]:border-border");
    expect(container.querySelector("tbody tr")?.className).toContain("border-border");
  });

});
