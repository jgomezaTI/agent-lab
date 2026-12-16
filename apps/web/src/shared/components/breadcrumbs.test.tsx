// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithSession } from "../testing/render";
import { Breadcrumbs } from "./breadcrumbs";

const PAGE = "Clientes";
const DETAIL = "Acme";
const HOME = "Inicio";
const CURRENT = "aria-current";

afterEach(cleanup);

describe("018 AC-04 breadcrumbs", () => {
  it("018 AC-04 marks Inicio as current on the home page", async () => {
    renderWithSession(<Breadcrumbs current={null} />);
    const current = await screen.findByText(HOME);
    expect(current.getAttribute(CURRENT)).toBe("page");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("018 AC-04 links Inicio and marks the page as current", async () => {
    renderWithSession(<Breadcrumbs current={PAGE} />);
    expect((await screen.findByRole("link", { name: HOME })).getAttribute("href")).toBe("/");
    // 021 review N1: the link eases its hover color like every other control.
    expect(screen.getByRole("link", { name: HOME }).className).toContain("transition-ui");
    expect(screen.getByText(PAGE).getAttribute(CURRENT)).toBe("page");
  });

  it("018 AC-04 a detail crumb becomes the current item", async () => {
    renderWithSession(<Breadcrumbs current={PAGE} detail={DETAIL} />);
    expect((await screen.findByText(DETAIL)).getAttribute(CURRENT)).toBe("page");
    expect(screen.getByText(PAGE).getAttribute(CURRENT)).toBeNull();
  });
});
