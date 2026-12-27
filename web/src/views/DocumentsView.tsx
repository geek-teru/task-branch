import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { createDocument, listDocuments } from "../lib/api";
import type { DocumentListItem } from "../lib/types";
import { DocumentForm } from "../components/DocumentForm";
import { DocumentTree } from "../components/DocumentTree";
import { useDocumentActions } from "../components/useDocumentActions";
import { AddIcon } from "../components/Icons";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/PageHeader";
import { SearchInput } from "../components/ui/SearchInput";
import { Toolbar } from "../components/ui/Toolbar";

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
  const [documents, setDocuments] = useState<DocumentListItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  // The dialog's target: null = closed, { parent: null } = top level.
  const [adding, setAdding] = useState<{ parent: DocumentListItem | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    listDocuments(projectId)
      .then((rows) => {
        if (cancelled) return;
        setDocuments(rows);
        setLoaded(true);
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

  const { menuItems, dialogs } = useDocumentActions({
    projectId,
    documents,
    setDocuments,
    canReorder: query.trim() === "",
    onAddChild: (parent) => setAdding({ parent }),
    onError,
  });

  const addButton = (
    <Button variant="primary" icon={<AddIcon size={14} />} onClick={() => setAdding({ parent: null })}>
      新規ドキュメント
    </Button>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="ドキュメント" meta={loaded && `ドキュメント ${documents.length} 件`} actions={addButton} />
      <Toolbar>
        {projectSelect}
        <SearchInput value={query} onChange={setQuery} placeholder="ドキュメントを検索" />
      </Toolbar>

      <div className="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-6">
        <div className="max-w-[960px]">
          {failed ? (
            <div className="text-[13px] text-fg-muted">ドキュメントを読み込めませんでした。</div>
          ) : !loaded ? (
            <div className="text-[13px] text-fg-muted">読み込み中…</div>
          ) : documents.length === 0 ? (
            <div className="flex flex-col items-start gap-3 text-[13px] text-fg-muted">
              <p className="m-0">
                ドキュメントがありません。運用手順や設計資料など、ストーリーをまたいで長く使う資料を Markdown で置けます。
              </p>
              {addButton}
            </div>
          ) : (
            <DocumentTree documents={documents} query={query} menuItems={menuItems} />
          )}
        </div>
      </div>

      {dialogs}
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
