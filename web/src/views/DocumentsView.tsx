import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { createDocument, listDocuments } from "../lib/api";
import type { DocumentListItem } from "../lib/types";
import { DocumentTree } from "../components/DocumentTree";
import { AddIcon } from "../components/Icons";
import { Button } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { Input } from "../components/ui/Input";
import { PageHeader } from "../components/ui/PageHeader";
import { SearchInput } from "../components/ui/SearchInput";
import { Toolbar } from "../components/ui/Toolbar";

// documents_title_check (0048_documents.sql)
const TITLE_MAX = 200;

// Documents of one project as a tree (/documents?project=). Loads its own data; the caller gives it
// a key per project, so switching projects starts over.
export function DocumentsView({
  projectId,
  projectSelect,
  onError,
}: {
  projectId: string;
  // The project picker, first in the toolbar.
  projectSelect?: ReactNode;
  onError: (message: string) => void;
}) {
  const navigate = useNavigate();
  const [documents, setDocuments] = useState<DocumentListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  // The dialog's target: null = closed, { parent: null } = top level.
  const [adding, setAdding] = useState<{ parent: DocumentListItem | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    listDocuments(projectId)
      .then((rows) => {
        if (!cancelled) setDocuments(rows);
      })
      .catch((e) => {
        if (cancelled) return;
        setFailed(true);
        onError(String(e.message ?? e));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, onError]);

  const addButton = (
    <Button variant="primary" icon={<AddIcon size={14} />} onClick={() => setAdding({ parent: null })}>
      新規ドキュメント
    </Button>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="ドキュメント" meta={documents && `ドキュメント ${documents.length} 件`} actions={addButton} />
      <Toolbar>
        {projectSelect}
        <SearchInput value={query} onChange={setQuery} placeholder="ドキュメントを検索" />
      </Toolbar>

      <div className="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-6">
        <div className="max-w-[960px]">
          {failed ? (
            <div className="text-[13px] text-fg-muted">ドキュメントを読み込めませんでした。</div>
          ) : !documents ? (
            <div className="text-[13px] text-fg-muted">読み込み中…</div>
          ) : documents.length === 0 ? (
            <div className="flex flex-col items-start gap-3 text-[13px] text-fg-muted">
              <p className="m-0">
                ドキュメントがありません。運用手順や設計資料など、ストーリーをまたいで長く使う資料を Markdown で置けます。
              </p>
              {addButton}
            </div>
          ) : (
            <DocumentTree documents={documents} query={query} onAddChild={(parent) => setAdding({ parent })} />
          )}
        </div>
      </div>

      {adding && (
        <DocumentForm
          parentTitle={adding.parent?.title ?? null}
          onSubmit={async (title) => {
            const id = await createDocument(projectId, adding.parent?.id ?? null, title);
            // edit: the document page opens in edit mode.
            navigate(`/documents/${id}`, { state: { edit: true } });
          }}
          onCancel={() => setAdding(null)}
        />
      )}
    </div>
  );
}

// Title only: the row is created first and the body is written on the document page.
// onSubmit rejects with a readable message (guest limit etc.), which is shown in the dialog.
function DocumentForm({
  parentTitle,
  onSubmit,
  onCancel,
}: {
  parentTitle: string | null;
  onSubmit: (title: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = title.trim();

  const submit = async () => {
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed);
    } catch (e: any) {
      setError(String(e?.message ?? e));
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={parentTitle === null ? "新規ドキュメント" : "子ページを追加"}
      onClose={onCancel}
      className="md:w-[480px]"
      footer={
        <>
          <Button onClick={onCancel} disabled={saving}>
            キャンセル
          </Button>
          <Button variant="primary" onClick={submit} disabled={!trimmed || saving}>
            {saving ? "作成中…" : "作成"}
          </Button>
        </>
      }
    >
      {parentTitle !== null && (
        <p className="m-0 mb-3 text-[13px] text-fg-muted [overflow-wrap:anywhere]">「{parentTitle}」の下に作ります。</p>
      )}
      <label htmlFor="document-title" className="mb-1.5 block text-xs text-fg-muted">
        タイトル
      </label>
      <Input
        id="document-title"
        autoFocus
        maxLength={TITLE_MAX}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) void submit();
        }}
        placeholder="例: リリース手順"
      />
      {error && (
        <p role="alert" className="m-0 mt-2 text-[13px] text-danger-fg">
          {error}
        </p>
      )}
    </Dialog>
  );
}
