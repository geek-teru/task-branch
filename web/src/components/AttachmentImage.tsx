import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { forgetSignedUrls, signedUrls } from "../lib/attachments";
import { cn } from "../lib/cn";
import { ImageWidthPopover } from "./ImageWidthPopover";

// Requests made in the same tick are fetched with one signedUrls call, so a body with several
// images (or a screen with several bodies) asks for its URLs once.
let queue: { id: string; resolve: (url: string | null) => void }[] = [];
let scheduled = false;

function requestSignedUrl(id: string): Promise<string | null> {
  return new Promise((resolve) => {
    queue.push({ id, resolve });
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      const batch = queue;
      queue = [];
      scheduled = false;
      signedUrls(batch.map((r) => r.id)).then(
        (urls) => batch.forEach((r) => r.resolve(urls.get(r.id) ?? null)),
        () => batch.forEach((r) => r.resolve(null)),
      );
    }, 0);
  });
}

const UNAVAILABLE = "画像を表示できません";

// An attached image (![name](attachment:<id>)) shown through a 10-minute signed URL. If it fails to
// load, the URL is fetched once more; after that (or when the attachment is not readable / deleted)
// the same message is shown either way. With width (px) it is shown that wide (never wider than its
// container) at its own aspect ratio; without it, the height is capped instead. Rendered with
// phrasing elements only, since it sits inside a <p>. A click opens the original in a new tab, or, with
// onChangeWidth, the field to change the width (undefined = remove it).
export function AttachmentImage({
  id,
  alt,
  width,
  onChangeWidth,
}: {
  id: string;
  alt: string;
  width?: number;
  onChangeWidth?: (width: number | undefined) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setFailed(false);
    setRetried(false);
    requestSignedUrl(id).then((u) => {
      if (cancelled) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  function handleError() {
    if (retried) {
      setFailed(true);
      return;
    }
    setRetried(true);
    setUrl(null);
    forgetSignedUrls([id]);
    requestSignedUrl(id).then((u) => {
      if (u) setUrl(u);
      else setFailed(true);
    });
  }

  if (failed) {
    return (
      <span className="my-1 inline-block rounded-md border border-dashed border-border px-2 py-1 text-xs text-fg-muted">
        {UNAVAILABLE}
      </span>
    );
  }
  if (!url) {
    return (
      <span
        className="my-1 inline-block h-24 w-40 animate-pulse rounded-md border border-border bg-surface-muted align-middle"
        aria-label={alt || "画像"}
      />
    );
  }
  const image = (
    <img
      src={url}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={handleError}
      style={width ? { width } : undefined}
      className={cn("block h-auto max-w-full rounded-md border border-border object-contain", !width && "max-h-80")}
    />
  );
  if (onChangeWidth) {
    return (
      <ImageWidthButton alt={alt} width={width} onChange={onChangeWidth}>
        {image}
      </ImageWidthButton>
    );
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="my-1 inline-block max-w-full align-middle" title={alt || undefined}>
      {image}
    </a>
  );
}

// The image as a button that opens the width field next to it.
function ImageWidthButton({
  alt,
  width,
  onChange,
  children,
}: {
  alt: string;
  width?: number;
  onChange: (width: number | undefined) => void;
  children: ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  // The width the field starts with; null while it is closed.
  const [initialWidth, setInitialWidth] = useState<number | null>(null);
  const close = useCallback(() => setInitialWidth(null), []);
  const open = initialWidth !== null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`${alt || "画像"}の幅を変更`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="クリックして幅を変更"
        onClick={(e) => {
          // The image may be inside a link.
          e.preventDefault();
          e.stopPropagation();
          setInitialWidth(open ? null : (width ?? Math.round(e.currentTarget.getBoundingClientRect().width)));
        }}
        className={cn(
          "m-0 my-1 inline-block max-w-full cursor-pointer rounded-md border-0 bg-transparent p-0 align-middle",
          "outline-none hover:ring-2 hover:ring-brand/30 focus-visible:ring-2 focus-visible:ring-brand",
          open && "ring-2 ring-brand",
        )}
      >
        {children}
      </button>
      {open && <ImageWidthPopover anchorRef={buttonRef} initialWidth={initialWidth} onChange={onChange} onClose={close} />}
    </>
  );
}
