/** Fidelity gate helpers (split from fidelity.ts to respect the 300-line file budget). */

interface Viewport {
  width: number;
  height: number;
}

export function showsIcon(pair: Pair): boolean {
  if (pair.hasIcon === true) return true;
  const raw: unknown = pair;
  return typeof raw === "object" && raw !== null && "icon" in raw && raw.icon === true;
}

export interface Pair {
  prototype: string;
  app: string;
  properties?: string[];
  viewport?: Viewport;
  kind?: "style" | "logo";
  states?: Array<"rest" | "hover" | "active">;
  hasIcon?: boolean;
}

export interface FidelityMap {
  prototype?: string;
  app?: string;
  tolerances?: Partial<Tolerances>;
  fonts?: string[];
  pairs: Pair[];
}

export interface Tolerances {
  lengthPx: number;
  durationMs: number;
  colorChannel: number;
}

export interface Measured {
  isMissing: boolean;
  tag: string;
  isImage: boolean;
  naturalWidth: number;
  naturalHeight: number;
  styles: Record<string, string>;
  fonts: Record<string, boolean>;
  icon: string;
}

export interface StateVisual {
  color: string;
  backgroundColor: string;
  fontFamily: string;
  icon: string;
}

export interface ServeHandle {
  url: string;
  close: () => Promise<void>;
}
