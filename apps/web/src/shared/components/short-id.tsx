import type { ReactElement } from "react";

const SHORT_ID_LENGTH = 12;

export function shortId(id: string): string {
  return id.length > SHORT_ID_LENGTH ? `${id.slice(0, SHORT_ID_LENGTH)}…` : id;
}

/** A long identifier (UUID, correlation id) shown as its first 12 characters in monospace, with the full value as title (spec 020 FR-018, review B1). */
export function ShortId({ value }: { readonly value: string }): ReactElement {
  return <code className="font-mono text-[13px]" title={value}>{shortId(value)}</code>;
}
