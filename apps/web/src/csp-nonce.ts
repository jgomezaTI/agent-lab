const NONCE_MARKER = "__CSP_NONCE__";
const WEBPACK_NONCE_KEY = "__webpack_nonce__";

/** Reads the per-response CSP nonce from <meta name="csp-nonce"> and publishes it for get-nonce. */
export function applyCspNonce(doc: Document = document): string | undefined {
  const meta = doc.querySelector('meta[name="csp-nonce"]');
  const raw = meta?.getAttribute("content");
  const value = raw === null || raw === undefined ? "" : raw.trim();
  if (value === "" || value === NONCE_MARKER) {
    return undefined;
  }
  Reflect.set(globalThis, WEBPACK_NONCE_KEY, value);
  return value;
}

if (typeof document !== "undefined") {
  applyCspNonce(document);
}
