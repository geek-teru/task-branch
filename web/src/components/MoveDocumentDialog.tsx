import { useState } from "react";
import type { DocumentListItem } from "../lib/types";
import { subtreeIds } from "../lib/documentTree";
import { cn } from "../lib/cn";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

const MAX_INDENT_DEPTH = 8;

// Picks the new parent of a document: another document of the project, or the top level. The document
// itself and what is below it are left out. onSubmit rejects with a message, shown in the dialog.
export function MoveDocumentDialog({
  doc,
  documents,
  onSubmit,
  onCancel,
}: {
  doc: DocumentListItem;
  // In display order (listDocuments).
  documents: DocumentListItem[];
  onSubmit: (parentId: string | null) => Promise<void>;
  onCancel: () => void;
}) {
  const [parentId, setParentId] = useState(doc.parent_id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const excluded = subtreeIds(documents, doc.id);
  const choices: { id: string | null; title: string; depth: number }[] = [{ id: null, title: "最上位", depth: 0 }];
  const collect = (parent: string | null, depth: number) => {
    for (const d of documents) {
      if (d.parent_id !== parent || excluded.has(d.id)) continue;
      choices.push({ id: d.id, title: d.title, depth });
      collect(d.id, depth + 1);
    }
  };
  collect(null, 1);

  const submit = async () => {
    if (saving || parentId === doc.parent_id) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(parentId);
    } catch (e: any) {
      setError(String(e?.message ?? e));
      setSaving(false);
    }
  };

  // Once sent, the move happens whether or not the dialog is closed, so it stays until the answer.
  const close = () => {
    if (!saving) onCancel();
  };

  return (
    <Dialog
      title="ドキュメントを移動"
      onClose={close}
      className="md:max-h-[80vh] md:w-[480px]"
      footer={
        <>
          <Button onClick={close} disabled={saving}>
            キャンセル
          </Button>
          <Button variant="primary" onClick={submit} disabled={saving || parentId === doc.parent_id}>
            {saving ? "移動中…" : "移動する"}
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" className="m-0 mb-3 text-[13px] text-danger-fg">
          {error}
        </p>
      )}
      <fieldset disabled={saving} className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-2 p-0 text-[13px] text-fg-muted [overflow-wrap:anywhere]">
          「{doc.title}」の移動先を選んでください。配下のドキュメントも一緒に移ります。
        </legend>
        {choices.map((c) => (
          <label
            key={c.id ?? "top"}
            className={cn(
              "flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] text-fg hover:bg-surface-muted max-md:min-h-11",
              c.id === parentId && "bg-surface-muted font-medium",
            )}
            style={{ paddingLeft: 8 + Math.min(c.depth, MAX_INDENT_DEPTH) * 16 }}
          >
            <input
              type="radio"
              name="document-parent"
              className="m-0 shrink-0 accent-brand"
              checked={c.id === parentId}
              onChange={() => setParentId(c.id)}
            />
            <span className="truncate">{c.title}</span>
            {c.id === doc.parent_id && <span className="shrink-0 text-xs font-normal text-fg-muted">今の場所</span>}
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}
