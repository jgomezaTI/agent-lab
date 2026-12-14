import type { ReactElement, ReactNode } from "react";
import { PageHeader, type PageHeaderProps } from "./page-header";

/**
 * The single <main> of every authenticated page (spec 018 FR-006, spec 020 FR-002).
 * Gutters 16/32 px, 24 px between the header and the body, 32 px between the body's blocks, content capped at 1280 px.
 */
export function PageLayout({ children, ...header }: PageHeaderProps & { readonly children: ReactNode }): ReactElement {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 outline-none md:px-8 md:py-8">
      <PageHeader {...header} />
      <div className="flex flex-col gap-8">{children}</div>
    </main>
  );
}
