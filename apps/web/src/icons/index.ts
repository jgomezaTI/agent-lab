/**
 * Central icon module (spec 021 FR-010/FR-013). Only this file may import the package named in
 * apps/web/ui.icons.json. Feature code imports icons from here, one icon per import, no CDN.
 * Icons are decorative: 16 px, 1.5 stroke, currentColor, aria-hidden; the label always stays visible
 * except for table row action icon buttons approved under spec 026 DV-1 (label in Tooltip + aria-label).
 */
import { createElement, type ReactElement } from "react";
import House from "lucide-react/icons/house";
import Folder from "lucide-react/icons/folder";
import Lock from "lucide-react/icons/lock";
import Link from "lucide-react/icons/link";
import LayoutGrid from "lucide-react/icons/layout-grid";
import Box from "lucide-react/icons/box";
import GitBranch from "lucide-react/icons/git-branch";
import Activity from "lucide-react/icons/activity";
import Inbox from "lucide-react/icons/inbox";
import Search from "lucide-react/icons/search";
import User from "lucide-react/icons/user";
import Building2 from "lucide-react/icons/building-2";
import Check from "lucide-react/icons/check";
import TriangleAlert from "lucide-react/icons/triangle-alert";
import Info from "lucide-react/icons/info";
import X from "lucide-react/icons/x";
import ChevronRight from "lucide-react/icons/chevron-right";
import Download from "lucide-react/icons/download";
import Plus from "lucide-react/icons/plus";
import Ellipsis from "lucide-react/icons/ellipsis";
import LoaderCircle from "lucide-react/icons/loader-circle";
import RotateCw from "lucide-react/icons/rotate-cw";
import PlugZap from "lucide-react/icons/plug-zap";
import Ban from "lucide-react/icons/ban";
import Trash2 from "lucide-react/icons/trash-2";
import PackagePlus from "lucide-react/icons/package-plus";
import ScanSearch from "lucide-react/icons/scan-search";
import Pencil from "lucide-react/icons/pencil";
import RefreshCw from "lucide-react/icons/refresh-cw";
import Eye from "lucide-react/icons/eye";
import Copy from "lucide-react/icons/copy";

const ICONS = {
  home: House,
  folder: Folder,
  lock: Lock,
  link: Link,
  grid: LayoutGrid,
  box: Box,
  "git-branch": GitBranch,
  pulse: Activity,
  inbox: Inbox,
  search: Search,
  user: User,
  building: Building2,
  check: Check,
  alert: TriangleAlert,
  info: Info,
  x: X,
  "chevron-right": ChevronRight,
  download: Download,
  plus: Plus,
  more: Ellipsis,
  loader: LoaderCircle,
  "rotate-cw": RotateCw,
  "plug-zap": PlugZap,
  ban: Ban,
  "trash-2": Trash2,
  "package-plus": PackagePlus,
  "scan-search": ScanSearch,
  pencil: Pencil,
  "refresh-cw": RefreshCw,
  eye: Eye,
  copy: Copy,
} as const;

export type IconName = keyof typeof ICONS;

export const ICON_NAMES = Object.keys(ICONS) as readonly IconName[];

const DEFAULT_SIZE = 16;
const STROKE_WIDTH = 1.5;

export interface IconProps {
  readonly name: IconName;
  readonly size?: number;
  readonly className?: string;
}

export function Icon({ name, size = DEFAULT_SIZE, className }: IconProps): ReactElement {
  return createElement(ICONS[name], { size, strokeWidth: STROKE_WIDTH, "aria-hidden": "true", focusable: "false", className });
}
