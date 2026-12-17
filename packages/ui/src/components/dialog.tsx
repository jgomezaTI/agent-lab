import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "../icons"

import { cn } from "../lib/utils"

const Dialog = DialogPrimitive.Root

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-overlay data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

/** "default" keeps the classic dialog; "sm"/"md" are the form dialogs of spec 022 (480/560 px, bottom sheet under 640 px). */
type DialogSize = "default" | "sm" | "md" | "confirm"

const DEFAULT_CONTENT =
  "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg bg-popover p-6 text-popover-foreground shadow-dialog duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]"

/** Spec 022 FR-003, FR-008, FR-017: centred card, 150 ms fade + 0.98 scale in, 100 ms fade out; a bottom sheet under 640 px. */
const FORM_CONTENT =
  "fixed left-[50%] top-[50%] z-50 flex w-[calc(100vw-32px)] max-h-[calc(100dvh-64px)] translate-x-[-50%] translate-y-[-50%] flex-col gap-0 overflow-hidden rounded-lg bg-popover p-0 text-popover-foreground shadow-dialog duration-150 ease-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=open]:zoom-in-98 data-[state=closed]:fade-out-0 data-[state=closed]:duration-100 motion-reduce:animate-none max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:w-full max-sm:max-w-none max-sm:max-h-[calc(100dvh-16px)] max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-lg max-sm:rounded-b-none max-sm:data-[state=open]:zoom-in-100 max-sm:data-[state=open]:slide-in-from-bottom-2"

const CONTENT_SIZE: Readonly<Record<DialogSize, string>> = {
  default: DEFAULT_CONTENT,
  sm: `${FORM_CONTENT} max-w-[480px]`,
  md: `${FORM_CONTENT} max-w-[560px]`,
  // A question asked over a 480 px form is never wider than it (spec 022 review B4): 400 px, 16 px margins on a phone.
  confirm: `${DEFAULT_CONTENT} max-w-[400px] max-sm:w-[calc(100vw-32px)]`,
}

/** 32 px close button for every size (spec 022 FR-004, WCAG 2.5.8); always the last child of the content. */
const CLOSE_BUTTON =
  "absolute right-4 inline-flex size-8 items-center justify-center rounded-md opacity-70 ring-offset-background transition-ui hover:opacity-100 group-data-[busy=true]/form-dialog:cursor-not-allowed group-data-[busy=true]/form-dialog:opacity-50 group-data-[busy=true]/form-dialog:hover:opacity-50 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground"

const DialogContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { readonly closeLabel: string; readonly size?: DialogSize }
>(({ className, children, closeLabel, size = "default", ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(CONTENT_SIZE[size], className)}
      {...props}
    >
      {children}
      <DialogPrimitive.Close className={cn(CLOSE_BUTTON, size === "default" || size === "confirm" ? "top-4" : "top-3")}>
        <X className="h-4 w-4" />
        <span className="sr-only">{closeLabel}</span>
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPortal>
))
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 text-center sm:text-left",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-none tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
