import * as React from "react"

import { cn } from "../lib/utils"

/** Native `<select>` styled like `Input`: accessible, form-library friendly and testable without pointer events. */
const NativeSelect = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(
  ({ className, children, ...props }, ref) => {
    return (
      <select
        className={cn(
          "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm transition-ui disabled:cursor-not-allowed disabled:opacity-50 md:text-sm aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:ring-danger",
          className
        )}
        ref={ref}
        {...props}
      >
        {children}
      </select>
    )
  }
)
NativeSelect.displayName = "NativeSelect"

export { NativeSelect }
