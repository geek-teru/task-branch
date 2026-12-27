import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Organization, Project, ProjectInput } from "../lib/types";
import { projectOwnerName } from "../lib/projectOwner";
import { ProjectForm } from "../components/ProjectForm";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { IdBadge } from "../components/IdBadge";
import { Markdown } from "../components/Markdown";
import { UsageSummary } from "../components/UsageSummary";
import { Badge } from "../components/ui/Badge";
import { IconButton } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from "../components/ui/DropdownMenu";
import { BacklogIcon, DeleteIcon, EditIcon, GanttIcon, KanbanIcon, MoreIcon } from "../components/Icons";

type Confirming = "archive" | "delete" | null;

// Project detail: view / edit the project itself. Everything except 変更 lives in
// the ⋮ menu next to it (jump to a view, export, archive, delete).
export function ProjectDetailPage({
  project,
  orgs = [],
  onUpdate,
  onDelete,
  onSetActive,
  onExport,
  onShowBacklog,
  onShowGantt,
  onShowKanban,
}: {
  project: Project;
  // Organizations the user belongs to (owner name, and whether the user may delete the project).
  orgs?: Organization[];
  onUpdate: (id: string, input: ProjectInput) => void;
  onDelete: (id: string) => void;
  onSetActive: (id: string, isActive: boolean) => void;
  onExport: (project: Project) => void;
  onShowBacklog: (projectId: string) => void;
  onShowGantt: (projectId: string) => void;
  onShowKanban: (projectId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState<Confirming>(null);
  // An organization's project can be deleted by its owners only (RLS projects_delete enforces it too).
  const canDelete = !project.org_id || orgs.some((o) => o.id === project.org_id && o.role === "owner");

  return (
    <div className="h-full overflow-auto">
      <PageHeader
        back={
          <Link to="/projects" className="text-fg-muted no-underline hover:text-fg">
            ← プロジェクト
          </Link>
        }
        title={project.name}
        meta={
          <>
            <Badge tone={project.is_active ? "brand" : "neutral"}>
              {project.is_active ? "Active" : "InActive"}
            </Badge>
            <IdBadge id={project.id} />
          </>
        }
        actions={
          <>
            <IconButton label="変更" size="md" onClick={() => setEditing(true)}>
              <EditIcon size={14} />
            </IconButton>
            <DropdownMenu trigger={<MoreIcon size={14} />} label="そのほかの操作" align="end">
              <DropdownMenuItem onSelect={() => onShowBacklog(project.id)} icon={<BacklogIcon size={14} />}>
                バックログ
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onShowGantt(project.id)} icon={<GanttIcon size={14} />}>
                ガントチャート
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onShowKanban(project.id)} icon={<KanbanIcon size={14} />}>
                カンバン
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onExport(project)}>JSONエクスポート</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setConfirming("archive")}>
                {project.is_active ? "アーカイブする" : "アクティブに戻す"}
              </DropdownMenuItem>
              {canDelete && (
                <DropdownMenuItem onSelect={() => setConfirming("delete")} danger icon={<DeleteIcon size={14} />}>
                  削除
                </DropdownMenuItem>
              )}
            </DropdownMenu>
          </>
        }
      />
      <div className="max-w-[960px] px-4 pb-6 md:px-6">
        <div className="text-sm">
          {project.description ? (
            <Markdown>{project.description}</Markdown>
          ) : (
            <p className="m-0 text-fg-muted">説明なし</p>
          )}
        </div>

        <Card className="mt-6 max-w-[720px]">
          <div className="border-b border-border px-4 py-3 text-sm font-medium text-fg md:px-5">基本情報</div>
          <dl className="m-0 px-4 py-2 md:px-5">
            <Field label="所有者">{projectOwnerName(project, orgs)}</Field>
            <Field label="URL">
              {project.url ? <ExternalLink href={project.url} /> : DASH}
            </Field>
            <Field label="リポジトリ">
              {project.repository_url ? <ExternalLink href={project.repository_url} /> : DASH}
            </Field>
            <Field label="作成日時">{fmt(project.created_at)}</Field>
            <Field label="更新日時">{fmt(project.updated_at)}</Field>
          </dl>
        </Card>

        <UsageSummary projectId={project.id} className="mt-6 max-w-[720px]" />
      </div>

      {editing && (
        <ProjectForm
          initial={project}
          orgs={orgs}
          onSubmit={(input) => {
            onUpdate(project.id, input);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}

      {confirming === "archive" && (
        <ConfirmDialog
          message={
            project.is_active
              ? `プロジェクト「${project.name}」をアーカイブします。\nガントチャート・カンバン・バックログの選択肢から外れます。よろしいですか？`
              : `プロジェクト「${project.name}」をアクティブに戻します。よろしいですか？`
          }
          confirmLabel={project.is_active ? "アーカイブする" : "アクティブに戻す"}
          onConfirm={() => {
            setConfirming(null);
            onSetActive(project.id, !project.is_active);
          }}
          onCancel={() => setConfirming(null)}
        />
      )}

      {confirming === "delete" && canDelete && (
        <ConfirmDialog
          message={`プロジェクト「${project.name}」を削除します。\n配下のエピック・ストーリー・タスク・依存関係もすべて削除されます。よろしいですか？`}
          confirmLabel="削除する"
          danger
          onConfirm={() => {
            setConfirming(null);
            onDelete(project.id);
          }}
          onCancel={() => setConfirming(null)}
        />
      )}
    </div>
  );
}

const DASH = <span className="text-fg-muted">—</span>;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border py-2.5 text-[13px] last:border-b-0 md:flex-row md:gap-4">
      <dt className="shrink-0 text-xs leading-5 text-fg-muted md:w-24">{label}</dt>
      <dd className="m-0 min-w-0 break-all leading-5 text-fg">{children}</dd>
    </div>
  );
}

function ExternalLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-brand-fg no-underline hover:underline">
      {href}
    </a>
  );
}

function fmt(iso: string): string {
  return new Date(iso).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" });
}
