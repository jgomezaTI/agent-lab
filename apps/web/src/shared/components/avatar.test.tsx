// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Avatar } from "./avatar";
import { avatarBucket } from "./avatar-model";

const ENAEX = "Enaex";

afterEach(cleanup);

describe("021 AC-09 021 AC-10 avatar", () => {
  it("021 AC-09 shows the initials on the bucket colour as a hidden 24 px circle without an image", () => {
    const { container } = render(<Avatar name={ENAEX} />);
    const avatar = container.firstElementChild;
    expect(avatar?.textContent).toBe("EN");
    expect(avatar?.getAttribute("aria-hidden")).toBe("true");
    for (const token of ["size-6", "rounded-full", "text-xs", "font-semibold", "bg-avatar-" + String(avatarBucket(ENAEX) + 1)]) expect(avatar?.className).toContain(token);
    expect(container.querySelector("img")).toBeNull();
  });

  it("021 AC-09 the 32 px size is size-8", () => {
    const { container } = render(<Avatar name="Banco Internacional" size={32} />);
    expect(container.firstElementChild?.className).toContain("size-8");
    expect(container.firstElementChild?.textContent).toBe("BI");
  });

  it.each(["", "5f0c9a52-1111-4111-8111-111111111111", "anonymous"])("021 AC-10 %j gets the neutral avatar with the user icon", (name) => {
    const { container } = render(<Avatar name={name} />);
    const avatar = container.firstElementChild;
    expect(avatar?.className).toContain("bg-muted text-muted-foreground");
    expect(avatar?.querySelector("svg")).not.toBeNull();
    expect(avatar?.textContent).toBe("");
  });
});

