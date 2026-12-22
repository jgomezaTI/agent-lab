// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { applyCspNonce } from "./csp-nonce";

const WEBPACK_NONCE_KEY = "__webpack_nonce__";
const SAMPLE_NONCE = "AbCdEf1234567890+/==";

afterEach(() => {
  document.head.innerHTML = "";
  Reflect.deleteProperty(globalThis, WEBPACK_NONCE_KEY);
});

describe("csp-nonce bootstrap", () => {
  it("023 AC-06 assigns globalThis.__webpack_nonce__ from meta[name='csp-nonce']", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "csp-nonce");
    meta.setAttribute("content", SAMPLE_NONCE);
    document.head.appendChild(meta);

    const result = applyCspNonce(document);
    expect(result).toBe(SAMPLE_NONCE);
    expect(Reflect.get(globalThis, WEBPACK_NONCE_KEY)).toBe(SAMPLE_NONCE);
  });

  it("023 AC-11 leaves globalThis.__webpack_nonce__ untouched when meta is missing, empty, or holds the placeholder", () => {
    expect(applyCspNonce(document)).toBeUndefined();
    expect(Reflect.get(globalThis, WEBPACK_NONCE_KEY)).toBeUndefined();

    const emptyMeta = document.createElement("meta");
    emptyMeta.setAttribute("name", "csp-nonce");
    emptyMeta.setAttribute("content", "   ");
    document.head.appendChild(emptyMeta);
    expect(applyCspNonce(document)).toBeUndefined();
    expect(Reflect.get(globalThis, WEBPACK_NONCE_KEY)).toBeUndefined();

    emptyMeta.setAttribute("content", "__CSP_NONCE__");
    expect(applyCspNonce(document)).toBeUndefined();
    expect(Reflect.get(globalThis, WEBPACK_NONCE_KEY)).toBeUndefined();
  });
});
