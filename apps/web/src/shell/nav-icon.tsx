import type { ReactElement } from "react";

/** Own 16 px monochrome line icons (no icon dependency); decorative, the label always stays visible. */
const PATHS: Readonly<Record<string, readonly string[]>> = {
  "/": ["M2.5 7.5 8 3l5.5 4.5", "M3.5 6.5v7h3v-4h3v4h3v-7"],
  "/clients": ["M2.5 4.5h4l1.5 1.5h5.5v7h-11z"],
  "/vault": ["M3.5 7.5h9v6h-9z", "M5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2"],
  "/integrations": ["M6.5 9.5l3-3", "M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1", "M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1"],
  "/mcp-tools": ["M2.5 2.5h4v4h-4z", "M9.5 2.5h4v4h-4z", "M2.5 9.5h4v4h-4z", "M9.5 9.5h4v4h-4z"],
  "/mcp-factory": ["M8 2.5l5 2.5v6L8 13.5 3 11V5z", "M3 5l5 2.5L13 5", "M8 7.5v6"],
  "/approvals": ["M4.5 5.5v5", "M4.5 2.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z", "M4.5 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z", "M11.5 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z", "M11.5 10.5V7a2 2 0 0 0-2-2h-2", "M9 3.5 7.5 5 9 6.5"],
  "/activity": ["M1.5 8h3l1.5-4 3 8 1.5-4h4"],
};

export function NavIcon({ to }: { readonly to: string }): ReactElement | null {
  const paths = PATHS[to];
  if (paths === undefined) return null;
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="16" height="16" className="shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
