import { useState } from "react";
import { DOCUMENT_TITLE_MAX } from "../lib/types";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Input } from "./ui/Input";

// Title only: the row is created first and the body is written on the document page.
// onSubmit rejects with a readable message (guest limit etc.), which is shown in the dialog.
export function DocumentForm({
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

  // Once sent, the row is created whether or not the dialog is closed, so it stays until the answer.
  const close = () => {
    if (!saving) onCancel();
  };

  return (
    <Dialog
      title={parentTitle === null ? "新規ドキュメント" : "子ページを追加"}
      onClose={close}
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
        maxLength={DOCUMENT_TITLE_MAX}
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
