/**
 * Icons used by the shadcn primitives. Paths come from Lucide (ISC license); they are inlined
 * so packages/ui does not depend on the icon package that apps/web/ui.icons.json reserves for
 * the web central module.
 */
import type { ReactElement, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Icon({ children, ...props }: IconProps): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function Check(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M20 6 9 17l-5-5" /></Icon>;
}

export function ChevronDown(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m6 9 6 6 6-6" /></Icon>;
}

export function ChevronUp(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m18 15-6-6-6 6" /></Icon>;
}

export function ChevronRight(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m9 18 6-6-6-6" /></Icon>;
}

export function Circle(props: IconProps): ReactElement {
  return <Icon {...props}><circle cx="12" cy="12" r="10" /></Icon>;
}

export function X(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>;
}
