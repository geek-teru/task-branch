import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { ExtraProps } from "react-markdown";
import { cn } from "../lib/cn";
import type { AnchorData, DocumentAnchor, PlacedComment } from "../lib/documentAnchors";
import type { Assignees, DocumentComment } from "../lib/types";
import { commentAuthorOf } from "../lib/types";
import { AssigneeIcon } from "./AssigneeLabel";
import { Avatar } from "./Avatar";
import { AddIcon } from "./Icons";
import { Markdown } from "./Markdown";
import { Button } from "./ui/Button";
import { Textarea } from "./ui/Textarea";

type Comments = {
  assignees: Assignees;
  openIds: ReadonlySet<string>; // the parts whose input field is open
  hoveredId: string | null;
  open: (anchorId: string) => void;
  close: (anchorId: string) => void;
  setDirty: (anchorId: string, dirty: boolean) => void;
  onAdd: (anchor: DocumentAnchor, body: string) => Promise<void>;
};

// The elements inside the Markdown read everything from here, since its components are module constants.
const CommentsContext = createContext<Comments | null>(null);

// Around the body of a document while its comments are shown. The body itself is
// <Markdown variant="document" comments={…}>, whose buttons and slots use this.
export function DocumentComments({
  assignees,
  onAdd,
  onDirtyChange,
  children,
}: {
  assignees: Assignees;
  // Rejects when the comment could not be posted; the input is kept then.
  onAdd: (anchor: DocumentAnchor, body: string) => Promise<void>;
  // Whether any open field holds text.
  onDirtyChange: (dirty: boolean) => void;
  children: ReactNode;
}) {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const dirtyIds = useRef(new Set<string>());

  const open = useCallback((id: string) => setOpenIds((ids) => new Set(ids).add(id)), []);
  const close = useCallback(
    (id: string) =>
      setOpenIds((ids) => {
        const next = new Set(ids);
        next.delete(id);
        return next;
      }),
    [],
  );
  const setDirty = useCallback(
    (id: string, dirty: boolean) => {
      if (dirty) dirtyIds.current.add(id);
      else dirtyIds.current.delete(id);
      onDirtyChange(dirtyIds.current.size > 0);
    },
    [onDirtyChange],
  );

  // The button is in the left margin, away from the part. The last part stays hovered over the margin and
  // the indent of a list, so the pointer can reach it.
  const onPointerOver = (e: PointerEvent<HTMLDivElement>) => {
    const over = (e.target as Element).closest("[data-anchor], [data-comment], ul, ol");
    const id = over?.getAttribute("data-anchor");
    if (id) setHoveredId(id);
  };

  const value = useMemo(
    () => ({ assignees, openIds, hoveredId, open, close, setDirty, onAdd }),
    [assignees, openIds, hoveredId, open, close, setDirty, onAdd],
  );
  return (
    // relative: the buttons are placed from this left edge, whatever the indent of their part.
    // @container: the width of a comment inside a table wider than the body.
    <div className="@container relative pl-8" onPointerOver={onPointerOver} onPointerLeave={() => setHoveredId(null)}>
      <CommentsContext.Provider value={value}>{children}</CommentsContext.Provider>
    </div>
  );
}

const anchorData = (node: ExtraProps["node"]) => node?.data as unknown as AnchorData<DocumentComment> | undefined;

// + in the left margin of a part. No top: it stays at the height of the part's first line.
export function CommentButton({ node }: ExtraProps) {
  const comments = useContext(CommentsContext);
  const anchor = anchorData(node)?.anchor;
  if (!comments || !anchor) return null;
  return (
    <button
      type="button"
      aria-label="この箇所にコメントする"
      data-tooltip="コメントする"
      onClick={() => comments.open(anchor.id)}
      className={cn(
        "absolute left-0 m-0 inline-flex size-6 cursor-pointer items-center justify-center rounded-md border border-border-strong bg-surface p-0 text-fg-muted hover:text-fg",
        "outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-brand/30 [@media(hover:none)]:opacity-100",
        comments.hoveredId === anchor.id ? "opacity-100" : "opacity-0",
      )}
    >
      <AddIcon size={12} />
    </button>
  );
}

// The comments of a part and the field for a new one. Nothing when there are none and it is closed.
export function CommentSlot({ node }: ExtraProps) {
  return <Thread data={anchorData(node)} />;
}

export function CommentRow({ node }: ExtraProps) {
  const data = anchorData(node);
  return (
    <Thread
      data={data}
      frame={(thread) => (
        <tr>
          <td colSpan={data?.columns} className="border border-border p-2 text-left font-normal">
            {/* Stays in view while the table is scrolled sideways. */}
            <div className="sticky left-2 w-[calc(100cqw-1.25rem)] max-w-lg">{thread}</div>
          </td>
        </tr>
      )}
    />
  );
}

function Thread({ data, frame }: { data: AnchorData<DocumentComment> | undefined; frame?: (thread: ReactNode) => ReactNode }) {
  const comments = useContext(CommentsContext);
  if (!comments || !data) return null;
  const { anchor, placed } = data;
  const open = !!anchor && comments.openIds.has(anchor.id);
  if (placed.length === 0 && !open) return null;
  const thread = (
    // data-comment: headings in here are not the document's (useDocumentHeadings).
    <div
      data-comment
      className={cn(
        "whitespace-normal rounded-md border border-border bg-surface-muted px-3 text-[13px] font-normal leading-relaxed text-fg",
        !frame && "mb-3 mt-1",
      )}
    >
      <div className="divide-y divide-border">
        {placed.map((p) => (
          <Comment key={p.comment.id} placed={p} assignees={comments.assignees} />
        ))}
        {open && <Composer key="new" anchor={anchor} comments={comments} />}
      </div>
    </div>
  );
  return frame ? frame(thread) : thread;
}

function Comment({ placed: { comment, changed }, assignees }: { placed: PlacedComment<DocumentComment>; assignees: Assignees }) {
  const author = commentAuthorOf(comment, assignees);
  return (
    <div className="py-2.5">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-fg-muted">
        <span className="flex min-w-0 items-center gap-1.5 text-fg">
          {author ? <AssigneeIcon assignee={author} /> : <Avatar url={null} name="" className="size-5 text-[10px]" />}
          <span className="max-w-40 truncate">{author?.name ?? "ユーザー"}</span>
        </span>
        <span>{new Date(comment.created_at).toLocaleString("ja-JP")}</span>
      </div>
      {changed && (
        <div className="mb-1.5 text-xs text-fg-muted">
          元の文章は変更されています
          <blockquote className="m-0 mt-1 max-h-32 overflow-auto whitespace-pre-wrap border-0 border-l-[3px] border-solid border-border-strong px-2.5">
            {comment.anchor_quote}
          </blockquote>
        </div>
      )}
      <Markdown>{comment.body}</Markdown>
    </div>
  );
}

function Composer({ anchor, comments: { onAdd, close, setDirty } }: { anchor: DocumentAnchor; comments: Comments }) {
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = text.trim();
  const dirty = body.length > 0;

  useEffect(() => {
    setDirty(anchor.id, dirty);
    return () => setDirty(anchor.id, false);
  }, [anchor.id, dirty, setDirty]);

  const post = async () => {
    if (!dirty || posting) return;
    setPosting(true);
    setError(null);
    try {
      await onAdd(anchor, body);
      close(anchor.id);
    } catch (e) {
      setError(`投稿できませんでした: ${(e as Error).message ?? e}`);
      setPosting(false);
    }
  };

  return (
    <div className="py-2.5">
      <Textarea
        autoFocus
        aria-label="コメント"
        rows={3}
        value={text}
        disabled={posting}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            post();
          }
        }}
        placeholder="コメントを書く（Ctrl+Enter で投稿）"
        className="w-full"
      />
      {error && (
        <div role="alert" className="mt-1.5 text-xs text-danger-fg">
          {error}
        </div>
      )}
      <div className="mt-1.5 flex justify-end gap-1.5">
        <Button size="sm" onClick={() => close(anchor.id)} disabled={posting} className="max-md:h-10 max-md:px-4">
          キャンセル
        </Button>
        <Button size="sm" variant="primary" onClick={post} disabled={!dirty || posting} className="max-md:h-10 max-md:px-4">
          {posting ? "投稿中…" : "コメント"}
        </Button>
      </div>
    </div>
  );
}
