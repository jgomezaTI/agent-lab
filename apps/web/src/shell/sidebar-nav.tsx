import { Link } from "@tanstack/react-router";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../icons";
import type { NavItem } from "./types";

interface NavGroup {
  readonly key: string | null;
  readonly items: readonly NavItem[];
}

export function groupItems(items: readonly NavItem[]): readonly NavGroup[] {
  const groups: { key: string | null; items: NavItem[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    const key = item.group?.labelKey ?? null;
    if (last !== undefined && last.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }
  return groups;
}

/**
 * 36 px rows; inactive items are secondary text and hover to the neutral accent; the current page gets the brand
 * selected tint, a stronger weight and the selected ink (spec 020 FR-011, spec 021 FR-006/FR-020).
 */
const LINK_CLASS =
  "group flex h-9 items-center gap-2 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-sidebar-foreground aria-[current=page]:bg-selected aria-[current=page]:font-medium aria-[current=page]:text-selected-foreground";

/** The current item's icon is the brand step that passes 3:1 on the selected tint: 600 in light, 400 in dark (spec 021 FR-011). */
const ICON_CLASS = "inline-flex shrink-0 group-aria-[current=page]:text-brand-600 dark:group-aria-[current=page]:text-brand-400";

function GroupList({ group, onNavigate }: { readonly group: NavGroup; readonly onNavigate: (() => void) | undefined }): ReactElement {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <div className="flex flex-col gap-1">
      {group.key === null ? null : (
        <p id={headingId} className="flex h-6 items-center px-3 text-xs font-medium text-muted-foreground">
          {t(group.key)}
        </p>
      )}
      <ul className="flex flex-col gap-1" aria-labelledby={group.key === null ? undefined : headingId}>
        {group.items.map((item) => (
          <li key={item.to}>
            <Link to={item.to} className={LINK_CLASS} activeOptions={{ exact: item.to === "/" }} onClick={onNavigate}>
              <span className={ICON_CLASS} data-nav-icon="">
                <Icon name={item.icon} className="shrink-0" />
              </span>
              {t(item.labelKey)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Labels are always visible (spec 018 FR-005): no collapse, no icon-only rail; icons only accompany them. */
export function SidebarNav({ items, onNavigate }: { readonly items: readonly NavItem[]; readonly onNavigate?: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("nav.main")} className="flex flex-col gap-4">
      {groupItems(items).map((group) => (
        <GroupList key={group.key ?? "top"} group={group} onNavigate={onNavigate} />
      ))}
    </nav>
  );
}
