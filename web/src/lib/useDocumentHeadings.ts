import { useCallback, useLayoutEffect, useState } from "react";

export type DocumentHeading = { element: HTMLElement; text: string; level: number };

// Space left above a heading after moving to it.
const SCROLL_MARGIN = 12;

// h1–h3 of the rendered body, in order. Read from the DOM, so a # in a code block is not taken.
function readHeadings(body: HTMLElement): DocumentHeading[] {
  return Array.from(body.querySelectorAll<HTMLElement>("h1, h2, h3"))
    .filter((element) => !element.classList.contains("sr-only")) // the hidden label remark-gfm adds to footnotes
    .filter((element) => !element.closest("[data-comment]")) // written in a comment on the document
    .map((element) => ({
      element,
      text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
      level: Number(element.tagName[1]),
    }))
    .filter((h) => h.text !== "");
}

const sameHeadings = (a: DocumentHeading[], b: DocumentHeading[]) =>
  a.length === b.length && a.every((h, i) => h.element === b[i].element && h.text === b[i].text && h.level === b[i].level);

// The index of the heading being read: the last one that has reached the top of the scroll area.
// -1 above the first heading.
function findActive(scroller: HTMLElement, headings: DocumentHeading[]): number {
  const scrollable = scroller.scrollHeight - scroller.clientHeight;
  // The last sections may be too short to reach the top.
  if (scrollable > 1 && scroller.scrollTop >= scrollable - 1) return headings.length - 1;
  // +1: the scroll position is rounded.
  const line = scroller.getBoundingClientRect().top + SCROLL_MARGIN + 1;
  let active = -1;
  headings.forEach((h, i) => {
    if (h.element.getBoundingClientRect().top <= line) active = i;
  });
  return active;
}

// The headings of a rendered document body, the one being read, and a way to move to one.
// scroller is the element that scrolls the body. body is null while the body is not shown.
export function useDocumentHeadings(scroller: HTMLElement | null, body: HTMLElement | null) {
  const [headings, setHeadings] = useState<DocumentHeading[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);

  useLayoutEffect(() => {
    if (!body) {
      setHeadings([]);
      return;
    }
    const update = () => {
      const next = readHeadings(body);
      setHeadings((prev) => (sameHeadings(prev, next) ? prev : next));
    };
    update();
    // Also catches the titles of document links, which arrive after the body is rendered.
    const observer = new MutationObserver(update);
    observer.observe(body, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [body]);

  useLayoutEffect(() => {
    if (!scroller || !body) return;
    const update = () => setActiveIndex(findActive(scroller, headings));
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    // Images that finish loading and a resized window move the headings without a scroll.
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    observer.observe(body);
    // The content around the body too: the collapsible table of contents above it, the attachments below.
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [scroller, body, headings]);

  const moveTo = useCallback(
    ({ element }: DocumentHeading) => {
      if (!scroller) return;
      const top = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - SCROLL_MARGIN;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      element.tabIndex = -1; // focusable by script only
      element.focus({ preventScroll: true });
      scroller.scrollTo({ top, behavior: reduceMotion ? "auto" : "smooth" });
    },
    [scroller],
  );

  return { headings, activeIndex, moveTo };
}
