import { useEffect, useId, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { cn } from "../lib/cn";
import { useDocumentHeadings, type DocumentHeading } from "../lib/useDocumentHeadings";
import { ChevronDownIcon } from "./Icons";

// Left padding of the items: the shallowest heading, and what each level below it adds.
const PADDING = 12;
const INDENT = 12;

type TocProps = { scroller: HTMLElement | null; body: HTMLElement | null };

// Table of contents on the right of a document (1280px and up). Nothing for fewer than two headings.
// Holds the headings itself, so scrolling does not render the Markdown body again.
export function DocumentToc({ scroller, body }: TocProps) {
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

  return (
    <nav ref={navRef} aria-label="目次" className="w-56 shrink-0 overflow-y-auto pb-6 pr-4">
      <div aria-hidden className="mb-1.5 pl-3 text-xs font-medium text-fg-muted">
        目次
      </div>
      <TocList headings={headings} activeIndex={activeIndex} activeRef={activeRef} onSelect={moveTo} />
    </nav>
  );
}

// The same table of contents above the body, for narrower screens. Closed until pressed.
export function CollapsibleDocumentToc({ scroller, body, className }: TocProps & { className?: string }) {
  const { headings, activeIndex, moveTo } = useDocumentHeadings(scroller, body);
  const [open, setOpen] = useState(false);
  const listId = useId();

  if (headings.length < 2) return null;

  const select = (heading: DocumentHeading) => {
    // Closing moves the body up, so it has to be done before moveTo measures the heading.
    flushSync(() => setOpen(false));
    moveTo(heading);
  };

  return (
    <nav aria-label="目次" className={className}>
      <div className="rounded-md border border-solid border-border">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onClick={() => setOpen(!open)}
          className="flex min-h-10 w-full cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-3 text-left text-[13px] font-medium text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/30"
        >
          <span className={cn("flex shrink-0", !open && "-rotate-90")}>
            <ChevronDownIcon size={14} />
          </span>
          目次
        </button>
        {open && (
          <div id={listId} className="px-3 pb-3">
            <TocList headings={headings} activeIndex={activeIndex} onSelect={select} />
          </div>
        )}
      </div>
    </nav>
  );
}

function TocList({
  headings,
  activeIndex,
  activeRef,
  onSelect,
}: {
  headings: DocumentHeading[];
  activeIndex: number;
  activeRef?: Ref<HTMLButtonElement>;
  onSelect: (heading: DocumentHeading) => void;
}) {
  const topLevel = Math.min(...headings.map((h) => h.level));
  return (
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
              onClick={() => onSelect(h)}
              style={{ paddingLeft: PADDING + (h.level - topLevel) * INDENT }}
              className={cn(
                // 40px high on phones, to be easy to tap.
                "-ml-px flex min-h-10 w-full cursor-pointer items-center border-0 border-l-2 border-solid bg-transparent py-1 pr-1 text-left text-[13px] md:min-h-0",
                "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/30",
                active ? "border-brand-fg font-medium text-fg" : "border-transparent text-fg-muted hover:text-fg",
              )}
            >
              <span className="min-w-0 truncate">{h.text}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
