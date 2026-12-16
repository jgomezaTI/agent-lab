import type { ReactElement } from "react";
import { Icon } from "../../icons";
import { avatarBucket, initials, isOpaqueActor } from "./avatar-model";

/** Literal classes per bucket so Tailwind generates them (spec 021 FR-014, tokens --avatar-1 … --avatar-8). */
const BUCKETS = [
  "bg-avatar-1 text-avatar-1-fg",
  "bg-avatar-2 text-avatar-2-fg",
  "bg-avatar-3 text-avatar-3-fg",
  "bg-avatar-4 text-avatar-4-fg",
  "bg-avatar-5 text-avatar-5-fg",
  "bg-avatar-6 text-avatar-6-fg",
  "bg-avatar-7 text-avatar-7-fg",
  "bg-avatar-8 text-avatar-8-fg",
] as const;
const NEUTRAL = "bg-muted text-muted-foreground";
const BASE = "inline-flex shrink-0 items-center justify-center rounded-full text-xs font-semibold";
const SIZES = { 24: "size-6", 32: "size-8" } as const;

export interface AvatarProps {
  readonly name: string;
  readonly size?: keyof typeof SIZES;
}

/** Decorative initials circle; the visible name always sits beside it, so it is hidden from assistive technology. No image. */
export function Avatar({ name, size = 24 }: AvatarProps): ReactElement {
  const isOpaque = isOpaqueActor(name);
  const tone = isOpaque ? NEUTRAL : BUCKETS[avatarBucket(name)] ?? NEUTRAL;
  return (
    <span aria-hidden="true" data-avatar="" className={BASE + " " + SIZES[size] + " " + tone}>
      {isOpaque ? <Icon name="user" /> : initials(name)}
    </span>
  );
}

/** Avatar plus the unchanged visible name (spec 021 FR-015): the avatar never replaces the text. */
export function AvatarName({ name, className = "" }: { readonly name: string; readonly className?: string }): ReactElement {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={name} />
      <span className={className === "" ? "truncate" : className} title={name}>{name}</span>
    </span>
  );
}
