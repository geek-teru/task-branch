import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ATTACHMENT_MAX_WIDTH, ATTACHMENT_MIN_WIDTH, parseAttachmentWidth } from "../lib/attachments";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";

const EDGE = 8;

// The field for an attached image's width, next to the image (anchor). Applying closes it, so the
// result is not covered. Drawn in <body>: the image sits inside a <p>, which cannot hold a form, and
// the scrolling body would clip it.
export function ImageWidthPopover({
  anchorRef,
  initialWidth,
  onChange,
  onClose,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  initialWidth: number;
  // undefined removes the width.
  onChange: (width: number | undefined) => void;
  onClose: () => void;
}) {
  const inputId = useId();
  const errorId = useId();
  const panelRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(String(initialWidth));
  const [invalid, setInvalid] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({ top: 0, left: 0 });

  // Below the image, or above it when there is no room, always inside the window (an image can be
  // taller than the window). Follows the image while the page scrolls.
  useLayoutEffect(() => {
    const place = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!anchor || !panel) return;
      const maxTop = window.innerHeight - panel.offsetHeight - EDGE;
      const maxLeft = window.innerWidth - panel.offsetWidth - EDGE;
      const below = anchor.bottom + 4;
      const top = below <= maxTop ? below : anchor.top - panel.offsetHeight - 4;
      setStyle({ top: Math.max(Math.min(top, maxTop), EDGE), left: Math.max(Math.min(anchor.left, maxLeft), EDGE) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
    // The message changes the height.
  }, [anchorRef, invalid]);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      // The image itself toggles the field.
      if (!panelRef.current?.contains(target) && !anchorRef.current?.contains(target)) onClose();
    };
    // Captured and stopped, so Escape closes only this field and not a dialog around the image.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation();
      onClose();
      anchorRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchorRef, onClose]);

  const change = (width: number | undefined) => {
    onChange(width);
    onClose();
    anchorRef.current?.focus({ preventScroll: true });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // React events pass through the portal: do not submit a form around the image.
    e.stopPropagation();
    const width = parseAttachmentWidth(value.trim());
    if (width === undefined) {
      setInvalid(true);
      inputRef.current?.focus();
    } else {
      change(width);
    }
  };

  return createPortal(
    <form
      ref={panelRef}
      role="dialog"
      aria-label="画像の幅"
      noValidate
      onSubmit={submit}
      onClick={(e) => e.stopPropagation()}
      style={style}
      // Above dialogs (z-50).
      className="fixed z-60 m-0 w-64 max-w-[calc(100vw-16px)] rounded-md border border-border bg-surface p-3 font-sans text-[13px] text-fg shadow-md"
    >
      <label htmlFor={inputId} className="mb-1.5 block text-xs text-fg-muted">
        幅（px）
      </label>
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          id={inputId}
          inputMode="numeric"
          autoComplete="off"
          value={value}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="primary">
          適用
        </Button>
      </div>
      {invalid && (
        <p id={errorId} role="alert" className="m-0 mt-1.5 text-xs text-danger-fg">
          {ATTACHMENT_MIN_WIDTH}〜{ATTACHMENT_MAX_WIDTH} の整数で入力してください
        </p>
      )}
      <Button size="sm" className="mt-2 w-full" onClick={() => change(undefined)}>
        元のサイズに戻す
      </Button>
    </form>,
    document.body,
  );
}
