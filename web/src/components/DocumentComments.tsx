import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { ExtraProps } from "react-markdown";
import { cn } from "../lib/cn";
import type { AnchorData, DocumentAnchor, PlacedComment } from "../lib/documentAnchors";
import type { Assignees, DocumentComment } from "../lib/types";
import { commentAuthorOf } from "../lib/types";
import { useSession } from "../lib/useSession";
import { AssigneeIcon } from "./AssigneeLabel";
import { Avatar } from "./Avatar";
import { ConfirmDialog } from "./ConfirmDialog";
import { AddIcon, CheckIcon, ChevronDownIcon, DeleteIcon, EditIcon } from "./Icons";
import { Markdown } from "./Markdown";
import { Button, IconButton } from "./ui/Button";
import { Textarea } from "./ui/Textarea";

// Each rejects when it could not be saved; what is shown and typed is kept then.
export type CommentActions = {
  add: (anchor: DocumentAnchor, body: string) => Promise<void>;
  reply: (parentId: string, body: string) => Promise<void>;
  edit: (id: string, body: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  setResolved: (id: string, resolved: boolean) => Promise<void>;
};

type Comments = {
  assignees: Assignees;
  myId: string | null;
  replies: ReadonlyMap<string, DocumentComment[]>; // by the comment replied to, oldest first
  actions: CommentActions;
  openIds: ReadonlySet<string>; // the parts whose input field is open
  open: (anchorId: string) => void;
  close: (anchorId: string) => void;
  setDirty: (fieldId: string, dirty: boolean) => void;
  confirmDelete: (request: DeleteRequest) => void;
};

type DeleteRequest = { message: string; run: () => void };

// The elements inside the Markdown read everything from here, since its components are module constants.
const CommentsContext = createContext<Comments | null>(null);
// Apart from the rest: it changes with every move of the pointer, which must not draw all comments again.
const HoveredContext = createContext<string | null>(null);

// Around the body of a document while its comments are shown. The body itself is
// <Markdown variant="document" comments={…}>, whose buttons and slots use this.
export function DocumentComments({
  comments,
  assignees,
  actions,
  onDirtyChange,
  children,
}: {
  comments: DocumentComment[]; // replies included, oldest first
  assignees: Assignees;
  actions: CommentActions;
  // Whether any open field holds text.
  onDirtyChange: (dirty: boolean) => void;
  children: ReactNode;
}) {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeleteRequest | null>(null);
  const myId = useSession()?.user.id ?? null;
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

  const replies = useMemo(() => {
    const byParent = new Map<string, DocumentComment[]>();
    for (const c of comments) {
      if (c.parent_id) byParent.set(c.parent_id, [...(byParent.get(c.parent_id) ?? []), c]);
    }
    return byParent;
  }, [comments]);

  const value = useMemo(
    () => ({ assignees, myId, replies, actions, openIds, open, close, setDirty, confirmDelete: setDeleting }),
    [assignees, myId, replies, actions, openIds, open, close, setDirty],
  );
  return (
    <>
      {/* relative: the buttons are placed from this left edge, whatever the indent of their part.
          @container: the width of a comment inside a table wider than the body. */}
      <div className="@container relative pl-8" onPointerOver={onPointerOver} onPointerLeave={() => setHoveredId(null)}>
        <CommentsContext.Provider value={value}>
          <HoveredContext.Provider value={hoveredId}>{children}</HoveredContext.Provider>
        </CommentsContext.Provider>
      </div>
      {/* Outside the @container, which a fixed element would be placed in. */}
      {deleting && (
        <ConfirmDialog
          message={deleting.message}
          confirmLabel="削除する"
          danger
          onConfirm={() => {
            setDeleting(null);
            deleting.run();
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </>
  );
}

const anchorData = (node: ExtraProps["node"]) => node?.data as unknown as AnchorData<DocumentComment> | undefined;

// + in the left margin of a part. No top: it stays at the height of the part's first line.
export function CommentButton({ node }: ExtraProps) {
  const comments = useContext(CommentsContext);
  const hoveredId = useContext(HoveredContext);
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
        hoveredId === anchor.id ? "opacity-100" : "opacity-0",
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
          <CommentThread key={p.comment.id} placed={p} comments={comments} />
        ))}
        {open && (
          <div key="new" className="py-2.5">
            <CommentField
              id={`new:${anchor.id}`}
              label="コメント"
              submitLabel="コメント"
              onSubmit={(body) => comments.actions.add(anchor, body)}
              onClose={() => comments.close(anchor.id)}
              setDirty={comments.setDirty}
            />
          </div>
        )}
      </div>
    </div>
  );
  return frame ? frame(thread) : thread;
}

const fmtDateTime = (s: string) => new Date(s).toLocaleString("ja-JP");
const errorText = (e: unknown) => (e as Error).message ?? String(e);

// A comment on a part with its replies. Resolved, it is one line that opens them.
function CommentThread({ placed: { comment, changed }, comments }: { placed: PlacedComment<DocumentComment>; comments: Comments }) {
  const { actions, assignees, setDirty } = comments;
  const [expanded, setExpanded] = useState(false); // only while resolved
  const [replying, setReplying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const replies = comments.replies.get(comment.id) ?? [];
  const resolved = comment.resolved_at !== null;

  const setResolved = async (next: boolean) => {
    setSaving(true);
    setError(null);
    try {
      await actions.setResolved(comment.id, next);
      setExpanded(false);
    } catch (e) {
      setError(`${next ? "解決済みにできませんでした" : "再開できませんでした"}: ${errorText(e)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="py-2.5">
      {resolved && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="m-0 flex w-full cursor-pointer items-center gap-1.5 rounded border-0 bg-transparent p-0 text-left font-sans text-xs text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-brand/30 max-md:min-h-10"
        >
          <CheckIcon size={12} />
          <span className="min-w-0 flex-1 truncate">
            解決済み・{resolverName(comment, assignees)}・{fmtDateTime(comment.resolved_at!)}
          </span>
          <span className={cn("flex", expanded && "rotate-180")}>
            <ChevronDownIcon size={12} />
          </span>
        </button>
      )}
      {/* Only hidden: someone else may resolve it while a reply or an edit is being typed here. */}
      <div className={cn(resolved && (expanded ? "mt-2" : "hidden"))}>
        <Comment comment={comment} quote={changed ? comment.anchor_quote : null} replyCount={replies.length} comments={comments} />
        {replies.length > 0 && (
          <div className="ml-2.5 mt-2 space-y-2.5 border-0 border-l-2 border-solid border-border pl-3">
            {replies.map((r) => (
              <Comment key={r.id} comment={r} comments={comments} />
            ))}
          </div>
        )}
        {replying && (
          <div className={cn("ml-2.5 mt-2 pl-3", resolved && "hidden")}>
            <CommentField
              id={`reply:${comment.id}`}
              label="返信"
              submitLabel="返信"
              onSubmit={(body) => actions.reply(comment.id, body)}
              onClose={() => setReplying(false)}
              setDirty={setDirty}
            />
          </div>
        )}
        {resolved ? (
          <div className="mt-1.5 flex">
            <Button size="sm" onClick={() => setResolved(false)} disabled={saving} className="max-md:h-10 max-md:px-4">
              再開
            </Button>
          </div>
        ) : (
          !replying && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => setReplying(true)} disabled={saving} className="max-md:h-10 max-md:px-4">
                返信
              </Button>
              <Button size="sm" onClick={() => setResolved(true)} disabled={saving} className="max-md:h-10 max-md:px-4">
                解決済みにする
              </Button>
            </div>
          )
        )}
        {error && <FieldError>{error}</FieldError>}
      </div>
    </div>
  );
}

// Which agent resolved it is not recorded.
function resolverName(c: DocumentComment, assignees: Assignees): string {
  if (c.resolved_by_type === "ai") return "AI";
  return assignees.options.find((a) => a.id === c.resolved_by)?.name ?? "ユーザー";
}

// One comment or reply. quote: the commented text, when it is no longer in the body.
function Comment({
  comment,
  quote,
  replyCount = 0,
  comments: { assignees, myId, actions, setDirty, confirmDelete },
}: {
  comment: DocumentComment;
  quote?: string | null;
  replyCount?: number;
  comments: Comments;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const author = commentAuthorOf(comment, assignees);
  // Mirrors the RLS, which has the final say. The web app always acts as a human.
  const mine = !!myId && comment.author_id === myId && comment.author_type === "human";

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await actions.remove(comment.id);
    } catch (e) {
      setError(`削除できませんでした: ${errorText(e)}`);
      setDeleting(false);
    }
  };

  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-[11px] text-fg-muted">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="flex min-w-0 items-center gap-1.5 text-fg">
            {author ? <AssigneeIcon assignee={author} /> : <Avatar url={null} name="" className="size-5 text-[10px]" />}
            <span className="max-w-40 truncate">{author?.name ?? "ユーザー"}</span>
          </span>
          <span>
            {fmtDateTime(comment.created_at)}
            {comment.updated_at !== comment.created_at && "（編集済み）"}
          </span>
        </div>
        {mine && !editing && (
          <span className="flex shrink-0 gap-0.5">
            <IconButton label="変更" onClick={() => setEditing(true)} disabled={deleting} className="size-6! max-md:size-10!">
              <EditIcon size={12} />
            </IconButton>
            <IconButton
              label="削除"
              danger
              disabled={deleting}
              onClick={() =>
                confirmDelete({
                  message: `この${comment.parent_id ? "返信" : "コメント"}を削除しますか？${
                    replyCount > 0 ? `\n返信 ${replyCount} 件も削除されます。` : ""
                  }`,
                  run: remove,
                })
              }
              className="size-6! max-md:size-10!"
            >
              <DeleteIcon size={12} />
            </IconButton>
          </span>
        )}
      </div>
      {typeof quote === "string" && (
        <div className="mb-1.5 text-xs text-fg-muted">
          元の文章は変更されています
          <blockquote className="m-0 mt-1 max-h-32 overflow-auto whitespace-pre-wrap border-0 border-l-[3px] border-solid border-border-strong px-2.5">
            {quote}
          </blockquote>
        </div>
      )}
      {editing ? (
        <CommentField
          id={`edit:${comment.id}`}
          initial={comment.body}
          label={comment.parent_id ? "返信を変更" : "コメントを変更"}
          submitLabel="保存"
          onSubmit={(body) => actions.edit(comment.id, body)}
          onClose={() => setEditing(false)}
          setDirty={setDirty}
        />
      ) : (
        <Markdown>{comment.body}</Markdown>
      )}
      {error && <FieldError>{error}</FieldError>}
    </div>
  );
}

function FieldError({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="mt-1.5 text-xs text-danger-fg">
      {children}
    </div>
  );
}

// The field for a new comment, a reply, or an edit (initial = the saved text). Closes once it is saved.
function CommentField({
  id,
  initial = "",
  label,
  submitLabel,
  onSubmit,
  onClose,
  setDirty,
}: {
  id: string;
  initial?: string;
  label: string;
  submitLabel: string;
  onSubmit: (body: string) => Promise<void>;
  onClose: () => void;
  setDirty: Comments["setDirty"];
}) {
  const [text, setText] = useState(initial);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = text.trim();
  const dirty = body !== initial.trim();
  const editing = initial !== "";
  const canSubmit = dirty && body.length > 0 && !sending;

  useEffect(() => {
    setDirty(id, dirty);
    return () => setDirty(id, false);
  }, [id, dirty, setDirty]);

  const submit = async () => {
    if (!canSubmit) return;
    setSending(true);
    setError(null);
    try {
      await onSubmit(body);
      onClose();
    } catch (e) {
      setError(`${editing ? "保存" : "投稿"}できませんでした: ${errorText(e)}`);
      setSending(false);
    }
  };

  return (
    <div>
      <Textarea
        autoFocus
        aria-label={label}
        rows={3}
        value={text}
        disabled={sending}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={editing ? undefined : `${label}を書く（Ctrl+Enter で投稿）`}
        className="w-full"
      />
      {error && <FieldError>{error}</FieldError>}
      <div className="mt-1.5 flex justify-end gap-1.5">
        <Button size="sm" onClick={onClose} disabled={sending} className="max-md:h-10 max-md:px-4">
          キャンセル
        </Button>
        <Button size="sm" variant="primary" onClick={submit} disabled={!canSubmit} className="max-md:h-10 max-md:px-4">
          {sending ? "送信中…" : submitLabel}
        </Button>
      </div>
    </div>
  );
}
