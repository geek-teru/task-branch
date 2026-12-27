import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { DocumentListItem } from "../lib/types";
import { cn } from "../lib/cn";
import { AddIcon, ChevronDownIcon, DocumentIcon, MoreIcon } from "./Icons";
import { DropdownMenu, DropdownMenuItem } from "./ui/DropdownMenu";

interface TreeNode {
  doc: DocumentListItem;
  children: TreeNode[];
}

// Indentation stops growing past this depth, so titles stay readable on a phone.
const MAX_INDENT_DEPTH = 8;

// Rows → tree, keeping the rows' order among siblings. A row whose parent is not in the list is
// shown at the top level rather than dropped.
function buildTree(documents: DocumentListItem[]): TreeNode[] {
  const nodes = new Map<string, TreeNode>(documents.map((doc) => [doc.id, { doc, children: [] }]));
  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.doc.parent_id ? nodes.get(node.doc.parent_id) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}

// Keeps the nodes whose title contains the query (lowercased) and their ancestors.
function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  return nodes.flatMap((node) => {
    const children = filterTree(node.children, query);
    return children.length > 0 || node.doc.title.toLowerCase().includes(query) ? [{ ...node, children }] : [];
  });
}

// A project's documents as a tree. Everything is open at first; while a query is set, only the
// matching rows and their ancestors are shown, all open.
export function DocumentTree({
  documents,
  query = "",
  currentId,
  compact = false,
  onAddChild,
}: {
  // In display order (listDocuments).
  documents: DocumentListItem[];
  query?: string;
  // The open document, marked in the tree.
  currentId?: string;
  // For the side pane: no dates.
  compact?: boolean;
  onAddChild: (parent: DocumentListItem) => void;
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const q = query.trim().toLowerCase();
  const tree = useMemo(() => buildTree(documents), [documents]);
  const visible = useMemo(() => (q ? filterTree(tree, q) : tree), [tree, q]);

  const toggle = (id: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  if (visible.length === 0) {
    return <div className="text-[13px] text-fg-muted">「{query.trim()}」に一致するドキュメントはありません。</div>;
  }

  const renderNodes = (nodes: TreeNode[], depth: number) => (
    <ul className="m-0 list-none p-0">
      {nodes.map(({ doc, children }) => {
        const open = q !== "" || !closed.has(doc.id);
        return (
          <li key={doc.id}>
            <div
              className={cn(
                "flex min-h-9 items-center gap-1 rounded-md pr-1 transition-colors hover:bg-surface-muted max-md:min-h-11",
                doc.id === currentId && "bg-surface-muted font-medium",
              )}
              style={{ paddingLeft: Math.min(depth, MAX_INDENT_DEPTH) * 16 }}
            >
              {children.length > 0 ? (
                <button
                  type="button"
                  onClick={() => toggle(doc.id)}
                  disabled={q !== ""}
                  aria-expanded={open}
                  aria-label={`${doc.title} の子ページを${open ? "閉じる" : "開く"}`}
                  className="m-0 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-brand/30 disabled:cursor-default"
                >
                  <span className={cn("inline-flex transition-transform", !open && "-rotate-90")}>
                    <ChevronDownIcon size={14} />
                  </span>
                </button>
              ) : (
                <span className="w-7 shrink-0" />
              )}
              <Link
                to={`/documents/${doc.id}`}
                aria-current={doc.id === currentId ? "page" : undefined}
                className="flex min-w-0 flex-1 items-center gap-2 self-stretch text-[13px] text-fg no-underline hover:underline max-md:text-sm"
              >
                <span className="inline-flex shrink-0 text-fg-muted">
                  <DocumentIcon />
                </span>
                <span className="truncate">{doc.title}</span>
              </Link>
              {!compact && (
                <span className="shrink-0 whitespace-nowrap text-xs text-fg-muted max-md:hidden">
                  {new Date(doc.updated_at).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" })}
                </span>
              )}
              <DropdownMenu
                variant="ghost"
                size="sm"
                align="end"
                label={`${doc.title} のメニュー`}
                triggerClassName="w-7 px-0 text-fg-muted! hover:text-fg!"
                trigger={<MoreIcon />}
              >
                <DropdownMenuItem icon={<AddIcon size={14} />} onSelect={() => onAddChild(doc)}>
                  子ページを追加
                </DropdownMenuItem>
              </DropdownMenu>
            </div>
            {children.length > 0 && open && renderNodes(children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  return renderNodes(visible, 0);
}
