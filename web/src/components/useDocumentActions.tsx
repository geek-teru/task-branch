import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { deleteDocument, listDocuments, moveDocument, setDocumentOrders } from "../lib/api";
import { reorderChanges, siblingsOf, subtreeIds } from "../lib/documentTree";
import type { DocumentListItem } from "../lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { AddIcon, ArrowDownIcon, ArrowUpIcon, DeleteIcon, ProjectIcon } from "./Icons";
import { MoveDocumentDialog } from "./MoveDocumentDialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "./ui/DropdownMenu";

// The ⋮ menu of a document (子ページを追加 / 移動 / 上へ / 下へ / 削除), shared by the tree and the
// document page. Returns the menu's items for a document, and the dialogs for the caller to render.
export function useDocumentActions({
  projectId,
  documents,
  setDocuments,
  canReorder = true,
  onAddChild,
  onDeleted,
  onError,
}: {
  projectId: string | null;
  // In display order (listDocuments).
  documents: DocumentListItem[];
  setDocuments: Dispatch<SetStateAction<DocumentListItem[]>>;
  // false while the list is filtered: the neighbour to swap with may be hidden.
  canReorder?: boolean;
  onAddChild: (parent: DocumentListItem) => void;
  // Called with the ids of the deleted document and everything below it.
  onDeleted?: (ids: Set<string>) => void;
  onError: (message: string) => void;
}): { menuItems: (doc: DocumentListItem) => ReactNode; dialogs: ReactNode } {
  const [moving, setMoving] = useState<DocumentListItem | null>(null);
  const [deleting, setDeleting] = useState<DocumentListItem | null>(null);
  // One change at a time, so a late answer cannot overwrite a newer order.
  const [busy, setBusy] = useState(false);

  // Answers for a project that is no longer shown are dropped.
  const shownProject = useRef(projectId);
  useEffect(() => {
    shownProject.current = projectId;
  }, [projectId]);

  const reload = async () => {
    if (!projectId) return;
    const rows = await listDocuments(projectId);
    if (shownProject.current === projectId) setDocuments(rows);
  };
  const report = (e: any) => onError(String(e?.message ?? e));

  const reorder = async (doc: DocumentListItem, step: -1 | 1) => {
    const changes = reorderChanges(documents, doc, step);
    if (busy || changes.length === 0) return;
    const orders = new Map(changes.map((c) => [c.id, c.sort_order]));
    setBusy(true);
    setDocuments((rows) =>
      rows
        .map((d) => ({ ...d, sort_order: orders.get(d.id) ?? d.sort_order }))
        .sort((a, b) => a.sort_order - b.sort_order),
    );
    try {
      await setDocumentOrders(changes);
    } catch (e) {
      if (shownProject.current === projectId) setDocuments(documents);
      report(e);
    }
    // Also after a failure: one of the rows may have been written.
    await reload().catch(report);
    setBusy(false);
  };

  const move = async (doc: DocumentListItem, parentId: string | null) => {
    if (!projectId) return;
    await moveDocument(projectId, doc.id, parentId);
    setMoving(null);
    await reload().catch(report);
  };

  // Reads the list again first, so the number of pages that go with it is current.
  const askDelete = async (doc: DocumentListItem) => {
    if (busy) return;
    setBusy(true);
    try {
      await reload();
      if (shownProject.current === projectId) setDeleting(doc);
    } catch (e) {
      report(e);
    }
    setBusy(false);
  };

  const remove = async (doc: DocumentListItem) => {
    const ids = subtreeIds(documents, doc.id);
    setDeleting(null);
    setBusy(true);
    try {
      await deleteDocument(doc.id);
      setDocuments((rows) => rows.filter((d) => !ids.has(d.id)));
      onDeleted?.(ids);
    } catch (e) {
      report(e);
      await reload().catch(report);
    }
    setBusy(false);
  };

  const menuItems = (doc: DocumentListItem) => {
    const siblings = siblingsOf(documents, doc);
    const index = siblings.findIndex((d) => d.id === doc.id);
    return (
      <>
        <DropdownMenuItem icon={<AddIcon size={14} />} onSelect={() => onAddChild(doc)}>
          子ページを追加
        </DropdownMenuItem>
        <DropdownMenuItem icon={<ProjectIcon size={14} />} disabled={busy} onSelect={() => setMoving(doc)}>
          移動
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<ArrowUpIcon size={14} />}
          disabled={busy || !canReorder || index <= 0}
          onSelect={() => reorder(doc, -1)}
        >
          上へ
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<ArrowDownIcon size={14} />}
          disabled={busy || !canReorder || index === siblings.length - 1}
          onSelect={() => reorder(doc, 1)}
        >
          下へ
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={<DeleteIcon size={14} />} danger disabled={busy} onSelect={() => askDelete(doc)}>
          削除
        </DropdownMenuItem>
      </>
    );
  };

  const childCount = deleting ? subtreeIds(documents, deleting.id).size - 1 : 0;
  const dialogs = (
    <>
      {moving && (
        <MoveDocumentDialog
          doc={moving}
          documents={documents}
          onSubmit={(parentId) => move(moving, parentId)}
          onCancel={() => setMoving(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          message={`「${deleting.title}」を削除します。\n${childCount > 0 ? `配下の ${childCount} 件も削除されます。` : ""}元に戻せません。`}
          confirmLabel="削除"
          danger
          onConfirm={() => remove(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </>
  );

  return { menuItems, dialogs };
}
