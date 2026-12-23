import type { Page } from "@playwright/test";

export interface CspViolationRecord {
  readonly effectiveDirective: string;
  readonly violatedDirective: string;
  readonly blockedURI: string;
  readonly sourceFile: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
  readonly sample: string;
  readonly route: string;
}

export interface CspRecorder {
  readonly violations: CspViolationRecord[];
  readonly consoleErrors: string[];
  readonly getStyleAttrViolations: () => CspViolationRecord[];
}

const FIRST_CAPTURE_GROUP = 1;

declare global {
  interface Window {
    __reportCspViolation__?: (record: CspViolationRecord) => void;
  }
}

export async function attachCspRecorder(page: Page): Promise<CspRecorder> {
  const violations: CspViolationRecord[] = [];
  const consoleErrors: string[] = [];

  await page.exposeFunction("__reportCspViolation__", (record: CspViolationRecord) => {
    violations.push(record);
  });

  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("Refused to apply") || text.includes("Content Security Policy")) {
      consoleErrors.push(text);
    }
  });

  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__reportCspViolation__?.({
        effectiveDirective: event.effectiveDirective,
        violatedDirective: event.violatedDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
        columnNumber: event.columnNumber,
        sample: event.sample,
        route: window.location.pathname,
      });
    });
  });

  const getStyleAttrViolations = (): CspViolationRecord[] =>
    violations.filter((v) => v.effectiveDirective === "style-src-attr" || v.violatedDirective === "style-src-attr");

  return { violations, consoleErrors, getStyleAttrViolations };
}

export function extractNonceFromHeader(header: string | null | undefined): string | null {
  if (header === null || header === undefined || header === "") return null;
  const match = /'nonce-([A-Za-z0-9+/=]+)'/.exec(header);
  return match?.[FIRST_CAPTURE_GROUP] ?? null;
}

export async function readMetaNonce(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const meta = document.querySelector('meta[name="csp-nonce"]');
    return meta?.getAttribute("content") ?? null;
  });
}

export interface StyleNonceSummary {
  readonly count: number;
  readonly nonces: readonly string[];
  readonly missingCount: number;
}

export async function readStyleNonces(page: Page): Promise<StyleNonceSummary> {
  return page.evaluate(() => {
    const styles = Array.from(document.querySelectorAll("style"));
    const nonces = styles.map((el) => el.nonce);
    const missingCount = nonces.filter((n) => n === "").length;
    return { count: styles.length, nonces, missingCount };
  });
}
