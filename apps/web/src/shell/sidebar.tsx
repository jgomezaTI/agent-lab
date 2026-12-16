import { Button } from "@agentlab/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@agentlab/ui/components/dialog";
import { useState, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SidebarNav } from "./sidebar-nav";
import type { NavItem } from "./types";

/** The product name; `className` sets its horizontal inset (12 px in the sidebar, none in the mobile bar, spec 020 FR-011). */
function Brand({ className }: { readonly className?: string }): ReactElement {
  const { t } = useTranslation();
  return <p className={className === undefined ? "text-base font-semibold" : `text-base font-semibold ${className}`}>{t("shell.brand")}</p>;
}

/**
 * Desktop sidebar (>= 1024 px): 240 px, always labelled, three regions on a 12 px gutter (spec 020 FR-011): brand row (56 px), scrolling navigation
 * and a footer set off by a hairline. Controls span the same 12 px gutter as the nav items, so every left edge lines up.
 */
export function Sidebar({ items, footer }: { readonly items: readonly NavItem[]; readonly footer: ReactNode }): ReactElement {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-sidebar lg:flex">
      <div className="flex h-14 shrink-0 items-center">
        <Brand className="px-6" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <SidebarNav items={items} />
      </div>
      <div className="flex shrink-0 flex-col gap-3 border-t border-border p-3">{footer}</div>
    </aside>
  );
}

/** Below 1024 px (a banner landmark, so axe "region" passes) the same navigation opens from a "Menú" button inside the existing Dialog. */
export function MobileNav({ items, footer }: { readonly items: readonly NavItem[]; readonly footer: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <header className="flex h-14 items-center justify-between border-b border-border bg-sidebar px-4 lg:hidden">
      <Brand />
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm">
            {t("shell.menu")}
          </Button>
        </DialogTrigger>
        <DialogContent closeLabel={t("shell.closeMenu")} className="left-0 top-0 flex h-full max-w-[280px] translate-x-0 translate-y-0 flex-col gap-6 overflow-y-auto rounded-none bg-sidebar p-3">
          <DialogTitle className="px-3 pt-3 text-base font-semibold">{t("shell.menu")}</DialogTitle>
          <DialogDescription className="sr-only">{t("shell.menuDescription")}</DialogDescription>
          <SidebarNav items={items} onNavigate={() => {
            setIsOpen(false);
          }} />
          <div className="mt-auto flex flex-col gap-3 border-t border-border pt-3">{footer}</div>
        </DialogContent>
      </Dialog>
    </header>
  );
}
