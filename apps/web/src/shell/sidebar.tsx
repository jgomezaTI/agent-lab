import { Button } from "@agentlab/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@agentlab/ui/components/dialog";
import { useState, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SidebarNav } from "./sidebar-nav";
import type { NavItem } from "./types";

function Brand(): ReactElement {
  const { t } = useTranslation();
  return <p className="px-3 text-base font-semibold">{t("shell.brand")}</p>;
}

/** Desktop sidebar (>= 1024 px): 240 px, always labelled. */
export function Sidebar({ items, footer }: { readonly items: readonly NavItem[]; readonly footer: ReactNode }): ReactElement {
  return (
    <aside className="sticky top-0 hidden h-screen w-[240px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-sidebar px-3 py-4 lg:flex">
      <Brand />
      <SidebarNav items={items} />
      <div className="mt-auto flex flex-col gap-3 px-3">{footer}</div>
    </aside>
  );
}

/** Below 1024 px (a banner landmark, so axe "region" passes) the same navigation opens from a "Menú" button inside the existing Dialog. */
export function MobileNav({ items, footer }: { readonly items: readonly NavItem[]; readonly footer: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <header className="flex items-center justify-between border-b border-border bg-sidebar px-4 py-2 lg:hidden">
      <Brand />
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline">
            {t("shell.menu")}
          </Button>
        </DialogTrigger>
        <DialogContent closeLabel={t("shell.closeMenu")} className="left-0 top-0 flex h-full max-w-[280px] translate-x-0 translate-y-0 flex-col gap-4 overflow-y-auto rounded-none bg-sidebar p-4">
          <DialogTitle className="px-3 text-base font-semibold">{t("shell.menu")}</DialogTitle>
          <DialogDescription className="sr-only">{t("shell.menuDescription")}</DialogDescription>
          <SidebarNav items={items} onNavigate={() => {
            setIsOpen(false);
          }} />
          <div className="mt-auto flex flex-col gap-3 px-3">{footer}</div>
        </DialogContent>
      </Dialog>
    </header>
  );
}
