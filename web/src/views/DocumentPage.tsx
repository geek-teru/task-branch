import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getDocument } from "../lib/api";
import type { Document } from "../lib/types";
import { Markdown } from "../components/Markdown";
import { PageHeader } from "../components/ui/PageHeader";

// One document (/documents/<id>), read only for now: the target of the tree's links. The caller
// gives it a key per document. The list opens a new document with location.state = { edit: true }.
export function DocumentPage({
  documentId,
  onError,
  onLoadProject,
}: {
  documentId: string;
  onError: (message: string) => void;
  // Called with the document's project once loaded, so it becomes the app-wide selection.
  onLoadProject: (projectId: string) => void;
}) {
  const [doc, setDoc] = useState<Document | null | undefined>(undefined); // undefined = loading

  useEffect(() => {
    let cancelled = false;
    getDocument(documentId)
      .then((d) => {
        if (cancelled) return;
        setDoc(d);
        if (d) onLoadProject(d.project_id);
      })
      .catch((e) => {
        if (cancelled) return;
        setDoc(null);
        onError(String(e.message ?? e));
      });
    return () => {
      cancelled = true;
    };
  }, [documentId, onError, onLoadProject]);

  if (doc === undefined) return <div className="p-6 text-[13px] text-fg-muted">読み込み中…</div>;
  // Missing and not readable are not told apart.
  if (doc === null) return <div className="p-6 text-[13px] text-fg-muted">ドキュメントが見つかりません。</div>;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={doc.title}
        back={
          <Link to={`/documents?project=${doc.project_id}`} className="text-fg-muted no-underline hover:text-fg hover:underline">
            ← ドキュメント
          </Link>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-6 md:px-6">
        <div className="max-w-[960px] text-sm">
          {doc.body.trim() ? (
            <Markdown>{doc.body}</Markdown>
          ) : (
            <p className="m-0 text-[13px] text-fg-muted">本文はまだありません。</p>
          )}
        </div>
      </div>
    </div>
  );
}
