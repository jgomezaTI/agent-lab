// @vitest-environment jsdom
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@agentlab/ui/components/select";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const WEBPACK_NONCE_KEY = "__webpack_nonce__";
const SELECT_NONCE = "SelectNonce12345678==";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(globalThis, WEBPACK_NONCE_KEY);
});

function renderOpenSelect(): void {
  render(
    <Select defaultOpen>
      <SelectTrigger aria-label="1">
        <SelectValue placeholder="2" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="a">1</SelectItem>
      </SelectContent>
    </Select>,
  );
}

describe("SelectViewport CSP nonce propagation", () => {
  it("023 AC-07 propagates globalThis.__webpack_nonce__ to the SelectViewport style element", () => {
    Reflect.set(globalThis, WEBPACK_NONCE_KEY, SELECT_NONCE);
    renderOpenSelect();

    const styles = Array.from(document.querySelectorAll("style"));
    expect(styles.length).toBeGreaterThan(0);
    for (const style of styles) {
      expect(style.nonce).toBe(SELECT_NONCE);
    }
  });

  it("023 AC-07 omits nonce on the SelectViewport style element when no global nonce is set", () => {
    renderOpenSelect();

    const styles = Array.from(document.querySelectorAll("style"));
    expect(styles.length).toBeGreaterThan(0);
    for (const style of styles) {
      expect(style.nonce).toBe("");
    }
  });
});
