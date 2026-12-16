// @vitest-environment jsdom
import { Badge } from "@agentlab/ui/components/badge";
import { Card } from "@agentlab/ui/components/card";
import { Table, TableBody, TableHeader, TableRow } from "@agentlab/ui/components/table";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const VARIANTS = ["default", "secondary", "destructive", "outline"] as const;

afterEach(cleanup);

describe("020 AC-01 hairline borders", () => {
  it("020 AC-01 Card and every Badge variant name the border token explicitly", () => {
    const { container } = render(
      <>
        <Card />
        {VARIANTS.map((variant) => <Badge key={variant} variant={variant} />)}
      </>,
    );
    for (const element of Array.from(container.children)) expect(element.className).toContain("border-border");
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
