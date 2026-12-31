import type { ExtraProps } from "react-markdown";

type Element = NonNullable<ExtraProps["node"]>;
type Node = Element["children"][number];
type Parent = { children: Node[] };

// document_comments_anchor_quote_check (0051_document_comments.sql)
const QUOTE_MAX = 10000;

// A part of a document that can be commented on: a paragraph, a heading, a list item, a table row or
// a code block.
export type DocumentAnchor = {
  id: string; // unique within one body
  quote: string; // its source Markdown
  line: number; // where it starts, from 1
};

type Anchored = { anchor_quote: string | null; anchor_line: number | null };

// changed: the quoted text is no longer in the body.
export type PlacedComment<T> = { comment: T; changed: boolean };

// What the elements added below carry (node.data). anchor is null for the slot of a body with nothing
// to comment on.
export type AnchorData<T> = { anchor: DocumentAnchor | null; placed: PlacedComment<T>[]; columns?: number };

// Tag names of the added elements. Different from every Markdown tag: siblings are keyed by tag name
// and count, so the images of the body are not mounted again when these come and go.
export const ANCHOR_BUTTON_TAG = "comment-button";
export const ANCHOR_SLOT_TAG = "comment-slot";
export const ANCHOR_ROW_TAG = "comment-row";

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const isElement = (node: Node | undefined): node is Element => node?.type === "element";
const isList = (node: Node) => isElement(node) && (node.tagName === "ul" || node.tagName === "ol");

// Cut by characters as the database counts them, which also keeps surrogate pairs whole.
const clip = (text: string) => (text.length > QUOTE_MAX ? Array.from(text).slice(0, QUOTE_MAX).join("") : text);

function anchorOf(node: Element, markdown: string): DocumentAnchor | null {
  const start = node.position?.start;
  let end = node.position?.end.offset;
  if (start?.offset === undefined || end === undefined) return null; // generated, e.g. the footnotes' heading
  if (node.tagName === "li") {
    // Nested items are parts of their own, so changing one must not change this quote.
    end = node.children.find(isList)?.position?.start.offset ?? end;
  }
  const quote = clip(markdown.slice(start.offset, end).trimEnd());
  return quote ? { id: String(start.offset), quote, line: start.line } : null;
}

// Where each comment goes: the part with the same source, the closest to the original line when there
// are several. When it is gone, the part closest to that line. null = there is no part at all.
export function placeComments<T extends Anchored>(comments: T[], anchors: DocumentAnchor[]): Map<string | null, PlacedComment<T>[]> {
  const byAnchor = new Map<string | null, PlacedComment<T>[]>();
  for (const comment of comments) {
    const line = comment.anchor_line ?? 1;
    const same = anchors.filter((a) => a.quote === comment.anchor_quote);
    let closest: DocumentAnchor | null = null;
    for (const a of same.length > 0 ? same : anchors) {
      if (!closest || Math.abs(a.line - line) < Math.abs(closest.line - line)) closest = a;
    }
    const key = closest?.id ?? null;
    byAnchor.set(key, [...(byAnchor.get(key) ?? []), { comment, changed: same.length === 0 }]);
  }
  return byAnchor;
}

// rehype plugin: gives every part a + button (its first child) and a slot for its comments. The slot
// follows the part; it is a row in a table, and inside a list item it comes before the nested list.
export function rehypeCommentAnchors<T extends Anchored>({ markdown, comments }: { markdown: string; comments: T[] }) {
  return (tree: Parent) => {
    const targets: { data: AnchorData<T>; anchor: DocumentAnchor }[] = [];
    const added = (tagName: string, data: AnchorData<T>) =>
      ({ type: "element", tagName, properties: {}, children: [], data }) as unknown as Element;

    const visit = (parent: Parent, inItem: boolean) => {
      const children: Node[] = [];
      for (const node of parent.children) {
        children.push(node);
        if (!isElement(node)) continue;
        const { tagName } = node;
        const isItem = tagName === "li";
        const isPart =
          isItem || tagName === "tr" || tagName === "pre" || HEADINGS.has(tagName) || (tagName === "p" && !inItem);
        visit(node, inItem || isItem);
        const anchor = isPart ? anchorOf(node, markdown) : null;
        if (!anchor) continue;

        const cells = tagName === "tr" ? node.children.filter(isElement) : [];
        const data: AnchorData<T> = { anchor, placed: [], columns: cells.length || undefined };
        targets.push({ data, anchor });
        node.properties.dataAnchor = anchor.id;
        // A row can only hold cells, so its button goes into the first one.
        (cells[0] ?? node).children.unshift(added(ANCHOR_BUTTON_TAG, data));
        if (isItem) {
          const nested = node.children.findIndex(isList);
          node.children.splice(nested === -1 ? node.children.length : nested, 0, added(ANCHOR_SLOT_TAG, data));
        } else {
          children.push(added(tagName === "tr" ? ANCHOR_ROW_TAG : ANCHOR_SLOT_TAG, data));
        }
      }
      parent.children = children;
    };
    visit(tree, false);

    const byAnchor = placeComments(comments, targets.map((t) => t.anchor));
    for (const { data, anchor } of targets) data.placed = byAnchor.get(anchor.id) ?? [];
    const unplaced = byAnchor.get(null);
    if (unplaced) tree.children.unshift(added(ANCHOR_SLOT_TAG, { anchor: null, placed: unplaced }));
  };
}
