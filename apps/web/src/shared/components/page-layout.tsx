import type { ReactElement, ReactNode } from "react";
import { PageHeader, type PageHeaderProps } from "./page-header";

/** The single <main> of every authenticated page (spec 018 FR-006). */
export function PageLayout({ children, ...header }: PageHeaderProps & { readonly children: ReactNode }): ReactElement {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 outline-none md:px-6">
      <PageHeader {...header} />
      {children}
    </main>
  );
}
