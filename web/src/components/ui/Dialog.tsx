import { useEffect, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { CloseIcon } from "../Icons";
import { IconButton } from "./Button";

// Centered modal. Render it conditionally; Escape or a click on the backdrop calls onClose.
// Below 768px it fills the screen (no rounded corners) with the title and a close button on top
// and the body scrolling between them. Widths passed in className should be `md:` ones
// (e.g. `md:w-[440px]`) so they apply only to the centered modal.
//
// size="form" is the shared size of the create / edit forms (project, story, task, organization):
// min(960px, 90vw) wide and at most 90vh tall. With stretch, the modal is always 90vh tall and the
// body is a flex column, so a child with FORM_DIALOG_GROW (the description field) takes the rest of
// the height. Neither changes the full-screen layout below 768px.
// Classes for the field (and its wrappers) that should take the free height of a stretched form dialog:
// at least about 16 lines, growing with the dialog. Below 768px the field keeps its rows.
export const FORM_DIALOG_GROW = "md:flex-1 md:min-h-[22rem]";
// For a wrapper between the dialog body and the growing field: takes the free height and passes it on.
export const FORM_DIALOG_GROW_BOX = "md:flex md:flex-1 md:flex-col";

export function Dialog({
  title,
  children,
  footer,
  onClose,
  className,
  size = "default",
  stretch = false,
}: {
  title?: ReactNode;
  children: ReactNode;
  // The button row at the bottom, right-aligned.
  footer?: ReactNode;
  onClose: () => void;
  className?: string;
  size?: "default" | "form";
  // Only with size="form": fill 90vh and let FORM_DIALOG_GROW children take the free height.
  stretch?: boolean;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 dark:bg-black/60">
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex flex-col bg-surface",
          "max-md:h-dvh max-md:w-full",
          "md:max-w-[90vw] md:rounded-md md:border md:border-border md:shadow-lg",
          size === "form" ? "md:max-h-[90vh] md:w-[min(960px,90vw)]" : "md:w-[400px]",
          size === "form" && stretch && "md:h-[90vh]",
          className,
        )}
      >
        <div
          className={cn(
            "flex shrink-0 items-center gap-2 border-b border-border px-5 text-sm font-medium text-fg",
            "max-md:min-h-12 max-md:pr-2 max-md:pt-[env(safe-area-inset-top)] md:py-3",
            !title && "md:hidden",
          )}
        >
          <span className="min-w-0 flex-1">{title}</span>
          <IconButton label="閉じる" onClick={onClose} className="size-10! md:hidden">
            <CloseIcon size={18} />
          </IconButton>
        </div>
        <div
          className={cn(
            "min-h-0 flex-1 overflow-auto px-5 py-4 text-sm leading-relaxed text-fg",
            // Other children keep their height; only FORM_DIALOG_GROW ones grow.
            size === "form" && stretch && "md:flex md:flex-col md:[&>*]:shrink-0",
          )}
        >
          {children}
        </div>
        {footer && (
          <div className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
