import { useEffect, useRef } from "react";
import { cn } from "../lib/cn";
import { useDocumentHeadings } from "../lib/useDocumentHeadings";

const INDENT = 12;

// Table of contents on the right of a document (1280px and up). Nothing for fewer than two headings.
// Holds the headings itself, so scrolling does not render the Markdown body again.
export function DocumentToc({ scroller, body }: { scroller: HTMLElement | null; body: HTMLElement | null }) {
  const { headings, activeIndex, moveTo } = useDocumentHeadings(scroller, body);
  const navRef = useRef<HTMLElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  // Keep the current item visible when the list itself scrolls.
  useEffect(() => {
    const nav = navRef.current;
    const item = activeRef.current;
    if (!nav || !item) return;
    const navRect = nav.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (itemRect.top < navRect.top) nav.scrollTop -= navRect.top - itemRect.top;
    else if (itemRect.bottom > navRect.bottom) nav.scrollTop += itemRect.bottom - navRect.bottom;
  }, [activeIndex, headings]);

  if (headings.length < 2) return null;
  const topLevel = Math.min(...headings.map((h) => h.level));

  return (
    <nav ref={navRef} aria-label="目次" className="hidden w-56 shrink-0 overflow-y-auto pb-6 pr-4 xl:block">
      <div aria-hidden className="mb-1.5 pl-3 text-xs font-medium text-fg-muted">
        目次
      </div>
      <ul className="m-0 list-none border-0 border-l border-solid border-border p-0">
        {headings.map((h, i) => {
          const active = i === activeIndex;
          return (
            <li key={i}>
              <button
                ref={active ? activeRef : undefined}
                type="button"
                title={h.text}
                aria-current={active ? "location" : undefined}
                onClick={() => moveTo(h)}
                style={{ paddingLeft: 12 + (h.level - topLevel) * INDENT }}
                className={cn(
                  "-ml-px block w-full cursor-pointer truncate border-0 border-l-2 border-solid bg-transparent py-1 pr-1 text-left text-[13px]",
                  "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/30",
                  active ? "border-brand-fg font-medium text-fg" : "border-transparent text-fg-muted hover:text-fg",
                )}
              >
                {h.text}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
