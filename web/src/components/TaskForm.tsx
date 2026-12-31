import { useState } from "react";
import type { Assignees, Status, StoryInput } from "../lib/types";
import { STATUS_LABEL, STORY_STATUSES, assigneeFields, assigneeKey, assigneeOf } from "../lib/types";
import { UNASSIGNED, assigneeSelectOptions } from "./AssigneeLabel";
import { AttachmentTextarea } from "./AttachmentTextarea";
import { ConfirmDialog } from "./ConfirmDialog";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Dialog, FORM_DIALOG_GROW, FORM_DIALOG_GROW_BOX } from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Select } from "./ui/Select";

const fieldLabel = "mb-1.5 block text-xs text-fg-muted";

// Modal form to create or edit a story or task (title / status / dates / description, and the
// assignee when assignees is given). attachTo turns on image attachments in the description; it is
// only given when editing a task, since a new one has no id to attach to yet.
export function TaskForm({
  heading,
  noun = "ストーリー",
  submitLabel,
  initial,
  todoHint,
  statuses = STORY_STATUSES,
  assignees,
  attachTo,
  confirmMessage,
  onSubmit,
  onCancel,
}: {
  heading: string;
  noun?: string; // used in field labels, e.g. "タスク" → "タスク名"
  submitLabel: string;
  initial: StoryInput;
  todoHint?: string; // shown under the status select while 未着手 is picked
  statuses?: Status[]; // status choices; tasks pass TASK_STATUSES (in_review is task-only)
  assignees?: Assignees; // tasks only: shows the 担当者 select with these candidates
  attachTo?: { projectId: string; taskId: string };
  // Asked before submitting: a message opens a confirmation over the form (cancel returns to the form
  // with the input kept); null submits at once.
  confirmMessage?: (values: StoryInput) => string | null;
  onSubmit: (values: StoryInput) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial.title);
  const [status, setStatus] = useState<Status>(initial.status);
  const [start, setStart] = useState(initial.start_date ?? "");
  const [due, setDue] = useState(initial.due_date ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const initialAssignee = assigneeKey(initial) ?? UNASSIGNED;
  const [assignee, setAssignee] = useState(initialAssignee);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<{ message: string; values: StoryInput } | null>(null);
  const trimmedTitle = title.trim();

  const handleSubmit = () => {
    if (!trimmedTitle || uploading) return;
    const d = description.trim();
    const values: StoryInput = {
      title: trimmedTitle,
      status,
      start_date: start || null,
      due_date: due || null,
      description: d ? d : null,
      // Only a changed assignee is sent, so an untouched one (e.g. an AI's) stays as it is.
      ...(assignees && assignee !== initialAssignee ? assigneeFields(assignee || null) : {}),
    };
    const message = confirmMessage?.(values);
    if (message) setPending({ message, values });
    else onSubmit(values);
  };

  return (
    <>
    <Dialog
      title={heading}
      // Escape reaches both dialogs; while the confirmation is open it must close only that one.
      onClose={() => !pending && onCancel()}
      size="form"
      stretch
      footer={
        <>
          <Button onClick={onCancel}>キャンセル</Button>
          <Button variant="primary" onClick={handleSubmit} disabled={!trimmedTitle || uploading}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <label className={fieldLabel}>{noun}名</label>
      <Input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            // The confirmation focuses its button; without this the same key press would also press it.
            e.preventDefault();
            handleSubmit();
          }
        }}
        placeholder="例: 認証基盤の移行"
      />

      <label className={`${fieldLabel} mt-3.5`}>ステータス</label>
      <Select
        value={status}
        onChange={setStatus}
        options={statuses.map((s) => ({ value: s, label: <Badge tone={s}>{STATUS_LABEL[s]}</Badge> }))}
        aria-label="ステータス"
      />
      {todoHint && status === "todo" && <div className="mt-1.5 text-[11px] text-fg-muted">{todoHint}</div>}

      {assignees && (
        <>
          <label className={`${fieldLabel} mt-3.5`}>担当者</label>
          <Select
            value={assignee}
            onChange={setAssignee}
            options={assigneeSelectOptions(assignees.options, assigneeOf(initial, assignees))}
            aria-label="担当者"
          />
        </>
      )}

      <div className="mt-3.5 flex gap-3">
        <div className="min-w-0 flex-1">
          <label className={fieldLabel}>開始日</label>
          <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="min-w-0 flex-1">
          <label className={fieldLabel}>期限</label>
          <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
      </div>

      <label className={`${fieldLabel} mt-3.5`}>詳細（任意）</label>
      <AttachmentTextarea
        value={description}
        onChange={setDescription}
        projectId={attachTo?.projectId}
        taskId={attachTo?.taskId}
        onUploadingChange={setUploading}
        preview
        rows={3}
        wrapperClassName={FORM_DIALOG_GROW_BOX}
        className={FORM_DIALOG_GROW}
        placeholder={`${noun}の説明`}
      />
    </Dialog>
    {pending && (
      <ConfirmDialog
        message={pending.message}
        onConfirm={() => {
          setPending(null);
          onSubmit(pending.values);
        }}
        onCancel={() => setPending(null)}
      />
    )}
    </>
  );
}
