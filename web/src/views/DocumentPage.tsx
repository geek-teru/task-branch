import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useBlocker, useLocation, useNavigate } from "react-router-dom";
import {
  addDocumentComment,
  addDocumentCommentReply,
  createDocument,
  deleteDocumentComment,
  getDocument,
  listDocumentComments,
  listDocuments,
  setDocumentCommentResolved,
  updateDocument,
  updateDocumentComment,
} from "../lib/api";
import { ancestorsOf } from "../lib/documentTree";
import type { Assignees, Document, DocumentComment, DocumentListItem } from "../lib/types";
import { DOCUMENT_TITLE_MAX } from "../lib/types";
import { useIsMobile } from "../lib/useIsMobile";
import { useMediaQuery } from "../lib/useMediaQuery";
import { AttachmentList } from "../components/AttachmentList";
import { AttachmentTextarea } from "../components/AttachmentTextarea";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DocumentComments, type CommentActions } from "../components/DocumentComments";
import { DocumentForm } from "../components/DocumentForm";
import { CollapsibleDocumentToc, DocumentToc } from "../components/DocumentToc";
import { DocumentTree } from "../components/DocumentTree";
import { useDocumentActions } from "../components/useDocumentActions";
import { AttachIcon, EditIcon, MoreIcon } from "../components/Icons";
import { Markdown } from "../components/Markdown";
import { Button } from "../components/ui/Button";
import { DropdownMenu } from "../components/ui/DropdownMenu";
import { Input } from "../components/ui/Input";
import { PageHeader } from "../components/ui/PageHeader";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { Switch } from "../components/ui/Switch";

// Wide enough for the table of contents beside the body: Tailwind's `xl` (1280px).
const TOC_BESIDE_QUERY = "(min-width: 80rem)";

const backLink = "text-fg-muted no-underline hover:text-fg hover:underline";

// One document (/documents/<id>): the project's tree on the left (768px and up) and the document on
// the right. The tree outlives a switch between documents, so its open rows and scroll are kept.
export function DocumentPage({
  documentId,
  assignees,
  onError,
  onLoadProject,
}: {
  documentId: string;
  assignees: Assignees; // the names of the comments' authors
  onError: (message: string) => void;
  // Called with the document's project once loaded, so it becomes the app-wide selection.
  onLoadProject: (projectId: string) => void;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentListItem[]>([]);
  const [treeVersion, setTreeVersion] = useState(0);
  const [adding, setAdding] = useState<DocumentListItem | null>(null);

  const selectProject = useCallback(
    (id: string) => {
      setProjectId(id);
      onLoadProject(id);
    },
    [onLoadProject],
  );
  const reloadTree = useCallback(() => setTreeVersion((v) => v + 1), []);

  const { menuItems, dialogs } = useDocumentActions({
    projectId,
    documents,
    setDocuments,
    onAddChild: setAdding,
    onDeleted: (ids) => {
      if (!ids.has(documentId)) return;
      // deleted: leave without asking about unsaved changes, which have nowhere to go.
      navigate(`/documents?project=${projectId}`, { replace: true, state: { deleted: true } });
    },
    onError,
  });

  // Also read for the breadcrumb, so it is loaded on phones too.
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    listDocuments(projectId)
      .then((rows) => {
        if (!cancelled) setDocuments(rows);
      })
      .catch((e) => {
        if (!cancelled) onError(String(e.message ?? e));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, treeVersion, onError]);

  return (
    <div className="flex h-full">
      {!isMobile && documents.length > 0 && (
        <nav aria-label="ドキュメントの一覧" className="w-64 shrink-0 overflow-auto border-0 border-r border-solid border-border p-2 lg:w-72">
          <DocumentTree documents={documents} currentId={documentId} compact menuItems={menuItems} />
        </nav>
      )}
      <div className="min-w-0 flex-1">
        <DocumentPane
          key={documentId}
          documentId={documentId}
          documents={documents}
          assignees={assignees}
          menuItems={menuItems}
          onError={onError}
          onSelectProject={selectProject}
          onSaved={reloadTree}
        />
      </div>

      {dialogs}
      {adding && projectId && (
        <DocumentForm
          parentTitle={adding.title}
          onSubmit={async (title) => {
            const id = await createDocument(projectId, adding.id, title);
            // Close first: with unsaved changes the navigation asks, and may be cancelled.
            setAdding(null);
            reloadTree();
            navigate(`/documents/${id}`, { state: { edit: true } });
          }}
          onCancel={() => setAdding(null)}
        />
      )}
    </div>
  );
}

type Draft = { title: string; body: string };

// The document itself, to read or edit. The caller gives it a key per document.
function DocumentPane({
  documentId,
  documents,
  assignees,
  menuItems,
  onError,
  onSelectProject,
  onSaved,
}: {
  documentId: string;
  documents: DocumentListItem[];
  assignees: Assignees;
  menuItems: (doc: DocumentListItem) => ReactNode;
  onError: (message: string) => void;
  onSelectProject: (projectId: string) => void;
  onSaved: () => void;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const tocBeside = useMediaQuery(TOC_BESIDE_QUERY);
  const location = useLocation();
  // A new document is opened with location.state = { edit: true }.
  const [startEditing] = useState(() => (location.state as { edit?: boolean } | null)?.edit === true);
  const [doc, setDoc] = useState<Document | null | undefined>(undefined); // undefined = loading
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null); // non-null while editing
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [comments, setComments] = useState<DocumentComment[]>([]); // replies included
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [showComments, setShowComments] = useState(false);
  const [commentDirty, setCommentDirty] = useState(false); // text in a comment field, not posted
  // What to do once the text in the comment fields is given up.
  const [leavingComments, setLeavingComments] = useState<(() => void) | null>(null);
  // Elements the table of contents reads. bodyElement is null while the Markdown is being typed.
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [bodyElement, setBodyElement] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    getDocument(documentId)
      .then((d) => {
        if (cancelled) return;
        setDoc(d);
        if (!d) return;
        onSelectProject(d.project_id);
        if (startEditing) {
          setDraft({ title: d.title, body: d.body });
          // Drop the flag from the history entry, so a reload or 戻る does not open the editor again.
          navigate(`/documents/${d.id}`, { replace: true, state: null });
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setFailed(true);
        onError(String(e.message ?? e));
      });
    return () => {
      cancelled = true;
    };
    // navigate changes with the location, which must not load the document again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, startEditing, onError, onSelectProject]);

  // Only the latest read counts: one started before a post must not take the new comment away.
  const commentsRead = useRef(0);
  const loadComments = useCallback(async () => {
    const read = ++commentsRead.current;
    try {
      const rows = await listDocumentComments(documentId);
      if (read !== commentsRead.current) return;
      setComments(rows);
      setCommentsError(null);
    } catch (e: any) {
      if (read === commentsRead.current) setCommentsError(`コメントを取得できませんでした: ${e?.message ?? e}`);
    }
  }, [documentId]);
  // For the count beside the switch.
  useEffect(() => {
    loadComments();
  }, [loadComments]);
  const commentActions = useMemo<CommentActions>(() => {
    // Shown even if the read fails: it is saved, and must not be sent again.
    const apply = (change: (rows: DocumentComment[]) => DocumentComment[]) => {
      setComments(change);
      loadComments();
    };
    const replace = (saved: DocumentComment) => apply((rows) => rows.map((c) => (c.id === saved.id ? saved : c)));
    return {
      add: async (anchor, text) => {
        const added = await addDocumentComment(documentId, text, anchor.quote, anchor.line);
        apply((rows) => [...rows, added]);
      },
      reply: async (parentId, text) => {
        const added = await addDocumentCommentReply(documentId, parentId, text);
        apply((rows) => [...rows, added]);
      },
      edit: async (id, text) => replace(await updateDocumentComment(id, text)),
      remove: async (id) => {
        await deleteDocumentComment(id);
        apply((rows) => rows.filter((c) => c.id !== id && c.parent_id !== id));
      },
      setResolved: async (id, resolved) => replace(await setDocumentCommentResolved(id, resolved)),
    };
  }, [documentId, loadComments]);
  const threads = useMemo(() => comments.filter((c) => !c.parent_id), [comments]);
  const unresolvedCount = threads.filter((c) => !c.resolved_at).length;

  const dirty = !!doc && !!draft && (draft.title !== doc.title || draft.body !== doc.body);
  const unsaved = dirty || commentDirty;

  // Unsaved changes (or a comment not posted): ask before moving inside the app, and let the browser ask on reload / close.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      unsaved &&
      currentLocation.pathname !== nextLocation.pathname &&
      (nextLocation.state as { deleted?: boolean } | null)?.deleted !== true,
  );
  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsaved]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  // The list is read again after a move, so its parent is newer than the loaded document's.
  const row = documents.find((d) => d.id === documentId);
  const parentId = (row ?? doc)?.parent_id ?? null;
  const breadcrumb = useMemo(() => ancestorsOf(documents, parentId), [documents, parentId]);

  if (failed) return <div className="p-6 text-[13px] text-fg-muted">ドキュメントを読み込めませんでした。</div>;
  if (doc === undefined) return <div className="p-6 text-[13px] text-fg-muted">読み込み中…</div>;
  // Missing and not readable are not told apart.
  if (doc === null) return <div className="p-6 text-[13px] text-fg-muted">ドキュメントが見つかりません。</div>;

  // Editing and turning the comments off take the comment fields away.
  const leaveComments = (then: () => void) => (commentDirty ? setLeavingComments(() => then) : then());
  const toggleComments = (on: boolean) => {
    if (!on) return leaveComments(() => setShowComments(false));
    setShowComments(true);
    loadComments();
  };

  const startEdit = () => {
    setMode("edit");
    setDraft({ title: doc.title, body: doc.body });
  };
  const stopEdit = () => {
    setDraft(null);
    setConflict(false);
    setSaveError(null);
    setDiscarding(false);
  };

  // Merges into the latest draft: an upload finishes long after the render that started it, and must not
  // bring back an older title.
  const editDraft = (patch: Partial<Draft>) => setDraft((d) => d && { ...d, ...patch });

  const title = draft?.title.trim() ?? "";
  const save = async () => {
    if (!draft || !title || saving || uploading) return;
    setSaving(true);
    setSaveError(null);
    try {
      const values = { title, body: draft.body };
      let saved = await updateDocument(doc.id, values, doc.updated_at);
      if (!saved) {
        // Moving or reordering also changes updated_at. Only a new title or body is a conflict.
        const latest = await getDocument(doc.id);
        if (latest && latest.title === doc.title && latest.body === doc.body) {
          saved = await updateDocument(doc.id, values, latest.updated_at);
        }
      }
      if (saved) {
        setDoc(saved);
        stopEdit();
        onSaved();
      } else {
        setConflict(true);
      }
    } catch (e: any) {
      setSaveError(String(e?.message ?? e));
    } finally {
      setSaving(false);
    }
  };

  // After a conflict: replace the input with the latest version. The input stays if it cannot be read.
  const loadLatest = async () => {
    setSaveError(null);
    try {
      const latest = await getDocument(doc.id);
      if (!latest) {
        setSaveError("ドキュメントが見つかりません。入力した内容は残しています。");
        return;
      }
      setDoc(latest);
      setDraft({ title: latest.title, body: latest.body });
      setConflict(false);
      onSaved();
    } catch (e: any) {
      setSaveError(String(e?.message ?? e));
    }
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/documents/${doc.id}`);
      setCopied(true);
    } catch {
      onError("URL をコピーできませんでした。");
    }
  };

  const listUrl = `/documents?project=${doc.project_id}`;
  const body = draft ? draft.body : doc.body;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        back={
          <nav aria-label="パンくず" className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-fg-muted">
            <Link to={listUrl} className={backLink}>
              ドキュメント
            </Link>
            {breadcrumb.map((d) => (
              <span key={d.id} className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden>/</span>
                <Link to={`/documents/${d.id}`} className={`${backLink} max-w-60 truncate`}>
                  {d.title}
                </Link>
              </span>
            ))}
          </nav>
        }
        title={title || doc.title}
        meta={`${new Date(doc.updated_at).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" })}・${doc.updated_by_type === "ai" ? "AI" : "人"}が更新`}
        actions={
          <>
            {!draft && (
              <Switch
                checked={showComments}
                onChange={toggleComments}
                label={unresolvedCount > 0 ? `コメント（${unresolvedCount}）` : "コメント"}
              />
            )}
            <Button onClick={copyUrl}>{copied ? "コピーしました" : "URL をコピー"}</Button>
            {!draft && (
              <Button variant="primary" icon={<EditIcon size={14} />} onClick={() => leaveComments(startEdit)}>
                編集
              </Button>
            )}
            {row && (
              <DropdownMenu align="end" label="ドキュメントのメニュー" triggerClassName="w-8 px-0" trigger={<MoreIcon />}>
                {menuItems(row)}
              </DropdownMenu>
            )}
          </>
        }
      />

      {isMobile && !draft && (
        <div className="shrink-0 px-4 pb-2 text-[13px]">
          <Link to={listUrl} className={backLink}>
            ← ドキュメント一覧
          </Link>
        </div>
      )}

      {draft && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-0 border-b border-solid border-border px-4 pb-3 md:px-6">
          <SegmentedControl
            label="表示"
            value={mode}
            onChange={setMode}
            options={[
              { value: "edit", label: "編集" },
              { value: "preview", label: "プレビュー" },
            ]}
          />
          <div className="ml-auto flex gap-2">
            <Button onClick={() => (dirty ? setDiscarding(true) : stopEdit())} disabled={saving}>
              キャンセル
            </Button>
            <Button variant="primary" onClick={save} disabled={!dirty || !title || saving || uploading || conflict}>
              {saving ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      )}

      {draft && conflict && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-0 border-b border-solid border-danger/30 bg-danger/10 px-4 py-2 text-[13px] text-danger-fg md:px-6">
          <span className="min-w-0 flex-1 basis-60">
            ほかの人か AI が更新しています。最新を読み込むと、入力した内容は消えます。必要なら先にコピーしてください。
          </span>
          <Button size="sm" onClick={loadLatest}>
            最新を読み込む
          </Button>
        </div>
      )}
      {draft && saveError && (
        <div role="alert" className="shrink-0 border-0 border-b border-solid border-danger/30 bg-danger/10 px-4 py-2 text-[13px] text-danger-fg md:px-6">
          {saveError}
        </div>
      )}

      {!draft && commentsError && (
        <div role="alert" className="shrink-0 px-4 pb-2 text-[13px] text-danger-fg md:px-6">
          {commentsError}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div ref={setScroller} className="min-w-0 flex-1 overflow-auto px-4 pb-6 md:px-6">
          <div className="flex min-h-full max-w-[960px] flex-col">
            {/* Only hidden in the preview: unmounting would drop the uploads still running in the field. */}
            {draft && (
              <div className={mode === "edit" ? "flex flex-1 flex-col pt-4" : "hidden"}>
                <label htmlFor="document-edit-title" className="mb-1.5 text-xs text-fg-muted">
                  タイトル
                </label>
                <Input
                  id="document-edit-title"
                  maxLength={DOCUMENT_TITLE_MAX}
                  value={draft.title}
                  disabled={saving}
                  onChange={(e) => editDraft({ title: e.target.value })}
                />
                <label htmlFor="document-edit-body" className="mb-1.5 mt-4 text-xs text-fg-muted">
                  本文（Markdown）
                </label>
                <AttachmentTextarea
                  id="document-edit-body"
                  autoFocus
                  value={draft.body}
                  disabled={saving}
                  onChange={(text) => editDraft({ body: text })}
                  projectId={doc.project_id}
                  documentId={doc.id}
                  onUploadingChange={setUploading}
                  wrapperClassName="flex flex-1 flex-col"
                  // ! beats fieldClass's font-sans and Textarea's resize-y (cn does not resolve conflicting utilities).
                  className="min-h-80 flex-1 resize-none! font-mono!"
                />
              </div>
            )}
            {/* Not rendered while typing, so it is closed again when the preview opens. */}
            {!tocBeside && (!draft || mode === "preview") && (
              <CollapsibleDocumentToc scroller={scroller} body={bodyElement} className={draft ? "pt-4" : "pb-4"} />
            )}
            {(!draft || mode === "preview") && (
              <div ref={setBodyElement} className={`text-sm ${draft ? "pt-4" : ""}`}>
                {!draft && showComments ? (
                  <DocumentComments
                    comments={comments}
                    assignees={assignees}
                    actions={commentActions}
                    onDirtyChange={setCommentDirty}
                  >
                    <Markdown variant="document" comments={threads}>
                      {body}
                    </Markdown>
                    {!body.trim() && <p className="m-0 text-[13px] text-fg-muted">本文はまだありません。</p>}
                  </DocumentComments>
                ) : body.trim() ? (
                  // In the preview, clicking an attached image changes its width in the body.
                  <Markdown variant="document" onChange={draft && !saving ? (text) => editDraft({ body: text }) : undefined}>
                    {body}
                  </Markdown>
                ) : (
                  <p className="m-0 text-[13px] text-fg-muted">本文はまだありません。</p>
                )}
              </div>
            )}
            {/* Shown only when the document has attachments. */}
            <AttachmentList
              documentId={doc.id}
              frame={(count, list) => (
                <section aria-label="添付" className="mt-6 border-0 border-t border-solid border-border pt-3">
                  <div className="mb-1 flex items-center gap-1.5 text-sm font-medium text-fg">
                    <AttachIcon size={14} />
                    添付（{count}）
                  </div>
                  {list}
                </section>
              )}
            />
          </div>
        </div>
        {tocBeside && <DocumentToc scroller={scroller} body={bodyElement} />}
      </div>

      {discarding && (
        <ConfirmDialog
          message="編集中の内容を破棄します。よろしいですか？"
          confirmLabel="破棄する"
          danger
          onConfirm={stopEdit}
          onCancel={() => setDiscarding(false)}
        />
      )}
      {leavingComments && (
        <ConfirmDialog
          message="入力中のコメントを破棄します。よろしいですか？"
          confirmLabel="破棄する"
          danger
          onConfirm={() => {
            setLeavingComments(null);
            leavingComments();
          }}
          onCancel={() => setLeavingComments(null)}
        />
      )}
      {blocker.state === "blocked" && (
        <ConfirmDialog
          message={"保存していない変更があります。\n変更を破棄して移動しますか？"}
          confirmLabel="破棄して移動"
          danger
          onConfirm={() => blocker.proceed()}
          onCancel={() => {
            blocker.reset();
            // The header's project switcher has already changed the selection: put it back.
            onSelectProject(doc.project_id);
          }}
        />
      )}
    </div>
  );
}
