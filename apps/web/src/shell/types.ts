import type { ReactNode } from "react";
import type { IconName } from "../icons";

export interface NavItem {
  readonly to: string;
  readonly icon: IconName;
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly group: { readonly labelKey: string } | null;
}

export interface ShellActions {
  readonly onLogout?: () => void;
}

export interface AppShellProps extends ShellActions {
  readonly items: readonly NavItem[];
  readonly children: ReactNode;
}
