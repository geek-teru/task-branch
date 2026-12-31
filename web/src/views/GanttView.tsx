// Gantt view: a project's stories and their tasks on a shared timeline.
// Built from start_date/due_date on the story and task nodes.
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { Assignees, GraphNode, Project, ProjectGraph, Status, StoryInput } from "../lib/types";
import { LEVEL_LABEL, STATUS_LABEL, STORY_STATUSES, TASK_STATUSES, assigneeFields, assigneesForProject } from "../lib/types";
import { closeStoryConfirm, closeStoryMessage, countOpenTasks } from "../lib/closeStory";
import { cn } from "../lib/cn";
import { TaskForm } from "../components/TaskForm";
import { GroupForm } from "../components/GroupForm";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DetailPanel } from "../components/DetailPanel";
import { useResizableWidth } from "../lib/useResizableWidth";
import { useIsMobile } from "../lib/useIsMobile";
import { AddIcon, DeleteIcon, EditIcon } from "../components/Icons";
import { Button, IconButton } from "../components/ui/Button";
import { Switch } from "../components/ui/Switch";
import { PageHeader } from "../components/ui/PageHeader";
import { Toolbar } from "../components/ui/Toolbar";

// 「クローズしたストーリーも表示」の状態。ブラウザごとに覚える（カンバンの kanban.showClosed と同じ扱い）。
const SHOW_CLOSED_STORIES_KEY = "gantt.showClosedStories";

const PX_PER_DAY = 8;
const ROW_H = 26;
const HEADER_H = 34;
const MS_DAY = 86_400_000;
// スマホ（768px 未満）の名前の列。狭めの固定幅で、幅は変えられない。
const MOBILE_LABEL_W = 140;

// バーの塗り。STATUS_CLASS の bg は淡い色なので、枠線の色で塗る。
const BAR_BG: Record<Status, string> = {
  planning: "bg-status-planning-border",
  todo: "bg-status-todo-border",
  in_progress: "bg-status-in_progress-border",
  in_review: "bg-status-in_review-border",
  done: "bg-status-done-border",
  closed: "bg-status-closed-border",
};

// 行の中の小さなボタン。Button の sm（h-7）は行の高さ 26px に入らないので詰める。
// アイコンだけのボタンは IconButton が文字色を付ける。テキストのボタンは呼び出し側で付ける。
const rowBtn = "h-5 rounded px-1.5 text-[11px]";
const rowBtnMuted = "text-fg-muted hover:text-fg";

function parseDate(s: string): Date {
  return new Date(`${s}T00:00:00`);
}
function diffDays(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / MS_DAY);
}
function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}
function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Prefill a new story form: starts the day after the project's current last due
// date (or today if the project has no dated stories) and spans one week.
function storyInitial(prevEnd: Date | null): StoryInput {
  const start = prevEnd ? addDays(prevEnd, 1) : new Date();
  const due = addDays(start, 6);
  return { title: "", status: "todo", start_date: isoDate(start), due_date: isoDate(due), description: null };
}

// タスクは期間を持たないことが多いので、空のまま出して必要なら入れてもらう。
function taskInitial(): StoryInput {
  return { title: "", status: "todo", start_date: null, due_date: null, description: null };
}

function editInitial(node: GraphNode): StoryInput {
  return {
    title: node.title,
    status: node.status,
    start_date: node.start_date,
    due_date: node.due_date,
    description: node.description,
    assignee_id: node.assignee_id,
    assignee_type: node.assignee_type,
    assignee_client_id: node.assignee_client_id,
  };
}

interface Row {
  key: string;
  kind: "project" | "group" | "story" | "task";
  label: string;
  start: Date | null;
  end: Date | null;
  status: GraphNode["status"] | null;
  node: GraphNode | null;
  // The story group this row sits in (the group row itself, or a story / task inside it). null = no group.
  groupId: string | null;
}

// Sort ascending by start date; rows without a start date go last. Ties fall
// back to sort_order to keep a stable order.
function byStart(aStart: Date | null, aOrder: number, bStart: Date | null, bOrder: number): number {
  if (aStart && bStart) {
    const d = aStart.getTime() - bStart.getTime();
    return d !== 0 ? d : aOrder - bOrder;
  }
  if (aStart) return -1;
  if (bStart) return 1;
  return aOrder - bOrder;
}

function buildRows(data: { project: Project; graph: ProjectGraph }[]): Row[] {
  const rows: Row[] = [];
  for (const { project, graph } of data) {
    const sortedByStart = (filter: (n: GraphNode) => boolean) =>
      graph.nodes
        .filter(filter)
        .map((t) => ({
          node: t,
          start: t.start_date ? parseDate(t.start_date) : null,
          end: t.due_date ? parseDate(t.due_date) : null,
        }))
        .sort((a, b) => byStart(a.start, a.node.sort_order, b.start, b.node.sort_order));

    rows.push({ key: `p:${project.id}`, kind: "project", label: project.name, start: null, end: null, status: null, node: null, groupId: null });

    const pushStory = (t: { node: GraphNode; start: Date | null; end: Date | null }, groupId: string | null) => {
      rows.push({
        key: `t:${t.node.id}`,
        kind: "story",
        label: t.node.title,
        start: t.start,
        end: t.end,
        status: t.node.status,
        node: t.node,
        groupId,
      });

      for (const k of sortedByStart((n) => n.level === "task" && n.parent_id === t.node.id)) {
        rows.push({
          key: `k:${k.node.id}`,
          kind: "task",
          label: k.node.title,
          start: k.start,
          end: k.end,
          status: k.node.status,
          node: k.node,
          groupId,
        });
      }
    };

    // A group sits at the same level as the ungrouped stories. Its period is its stories'
    // earliest start to latest due, so it sorts by that start (an empty group goes last).
    const stories = sortedByStart((n) => n.level === "story");
    const groupIds = new Set(graph.groups.map((g) => g.id));
    const items = [
      ...graph.groups.map((g) => {
        const inner = stories.filter((s) => s.node.group_id === g.id);
        const starts = inner.flatMap((s) => (s.start ? [s.start.getTime()] : []));
        const ends = inner.flatMap((s) => (s.end ? [s.end.getTime()] : []));
        const start = starts.length ? new Date(Math.min(...starts)) : null;
        return {
          start,
          order: g.sort_order,
          push: () => {
            rows.push({
              key: `g:${g.id}`,
              kind: "group",
              label: g.name,
              start,
              end: ends.length ? new Date(Math.max(...ends)) : null,
              status: null,
              node: null,
              groupId: g.id,
            });
            for (const s of inner) pushStory(s, g.id);
          },
        };
      }),
      // A group_id pointing at a group we did not get back is shown as no group.
      ...stories
        .filter((s) => !(s.node.group_id && groupIds.has(s.node.group_id)))
        .map((s) => ({ start: s.start, order: s.node.sort_order, push: () => pushStory(s, null) })),
    ];
    for (const it of items.sort((a, b) => byStart(a.start, a.order, b.start, b.order))) it.push();
  }
  return rows;
}

export function GanttView({
  project,
  graph,
  projectSelect,
  onAddStory: onAddStoryProp,
  onAddTask: onAddTaskProp,
  onUpdateTask,
  onDeleteTask,
  onStartStory,
  onCompleteStory,
  onChangeStatus,
  onResizeStory: onResizeStoryProp,
  onShiftStory: onShiftStoryProp,
  onMoveTask: onMoveTaskProp,
  onAddGroup: onAddGroupProp,
  onRenameGroup: onRenameGroupProp,
  onDeleteGroup: onDeleteGroupProp,
  onMoveStoryToGroup: onMoveStoryToGroupProp,
  onMoveTaskToStory: onMoveTaskToStoryProp,
  assignees,
}: {
  project: Project;
  graph: ProjectGraph;
  // The project picker, first in the toolbar.
  projectSelect?: ReactNode;
  onAddStory?: (values: StoryInput) => void;
  onAddTask?: (story: GraphNode, values: StoryInput) => void;
  onUpdateTask?: (id: string, values: StoryInput) => void;
  onDeleteTask?: (id: string) => void;
  onStartStory?: (id: string) => void;
  onCompleteStory?: (id: string) => void;
  onChangeStatus?: (id: string, status: Status) => void;
  onResizeStory?: (id: string, startDate: string, dueDate: string) => void;
  // Move a story and its tasks by the same number of days.
  onShiftStory?: (id: string, days: number) => void;
  // Move one task's start and due dates (its bar is dragged by the middle).
  onMoveTask?: (id: string, startDate: string, dueDate: string) => void;
  onAddGroup?: (name: string) => void;
  onRenameGroup?: (id: string, name: string) => void;
  // The stories in the group go back to no group; they are not deleted.
  onDeleteGroup?: (id: string) => void;
  // Put a story into a group, or take it out of its group (null).
  onMoveStoryToGroup?: (storyId: string, groupId: string | null) => void;
  // Move a task under another story (its dates and status stay the same).
  onMoveTaskToStory?: (taskId: string, storyId: string) => void;
  // Candidates for a task's 担当者 (the form and the detail panel).
  assignees?: Assignees;
}) {
  // スマホでは閲覧だけにする。タッチでの誤操作を防ぐため、バーの移動・伸縮、ストーリー行のドラッグ、
  // グループの追加・改名・削除のハンドラを渡さない（ボタンとドラッグが出なくなる）。狭い名前の列を
  // 名前に使うため、行の「＋」（ストーリー・タスクの追加）も出さない。
  // ステータス変更・コメントは、バーのタップで開く詳細パネルで行える。
  const isMobile = useIsMobile();
  const onAddStory = isMobile ? undefined : onAddStoryProp;
  const onAddTask = isMobile ? undefined : onAddTaskProp;
  const onResizeStory = isMobile ? undefined : onResizeStoryProp;
  const onShiftStory = isMobile ? undefined : onShiftStoryProp;
  const onMoveTask = isMobile ? undefined : onMoveTaskProp;
  const onAddGroup = isMobile ? undefined : onAddGroupProp;
  const onRenameGroup = isMobile ? undefined : onRenameGroupProp;
  const onDeleteGroup = isMobile ? undefined : onDeleteGroupProp;
  const onMoveStoryToGroup = isMobile ? undefined : onMoveStoryToGroupProp;
  const onMoveTaskToStory = isMobile ? undefined : onMoveTaskToStoryProp;
  const { width: savedLabelW, startResize } = useResizableWidth("gantt.labelWidth", 320, 160, 720);
  const LABEL_W = isMobile ? MOBILE_LABEL_W : savedLabelW;
  // タイムラインの横スクロールの入れ物。スマホでは最初に今日の位置までスクロールする。
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [form, setForm] = useState<
    | { mode: "create"; prevEnd: Date | null }
    | { mode: "create-task"; story: GraphNode }
    | { mode: "edit"; node: GraphNode }
    | null
  >(null);
  // グループの追加（id なし）／名前の変更（id あり）のフォーム。
  const [groupForm, setGroupForm] = useState<{ id: string | null; name: string } | null>(null);
  // Pending change awaiting confirmation via the custom modal.
  const [confirm, setConfirm] = useState<{ message: string; label?: string; onConfirm: () => void } | null>(null);
  // 畳んでいるストーリーの id。全部畳んだ状態で始めるので、タスクは既定で隠れている。
  // 張り直すのはプロジェクトを変えたときだけ。ステータス変更のたびに走る refreshGraph で
  // 作り直すと、ユーザーが開いた行が勝手に閉じてしまう。
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // 畳んでいるグループの id。グループは開いた状態で始める。
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  // ドラッグ中のストーリーと今いるグループ、ドラッグが重なっているドロップ先の行の key。
  const [dragStory, setDragStory] = useState<{ id: string; groupId: string | null } | null>(null);
  // ドラッグ中のタスクと今の親ストーリー。ストーリー行（今の親以外）にドロップすると、そのストーリーへ移る。
  const [dragTask, setDragTask] = useState<{ id: string; storyId: string } | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  useEffect(() => {
    setCollapsed(new Set(graph.nodes.filter((n) => n.level === "story").map((n) => n.id)));
    setCollapsedGroups(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);
  const [showClosedStories, setShowClosedStories] = useState(() => {
    try {
      return localStorage.getItem(SHOW_CLOSED_STORIES_KEY) === "1";
    } catch {
      // Storage can be unavailable (private mode); fall back to hidden.
      return false;
    }
  });
  const toggleShowClosedStories = (on: boolean) => {
    setShowClosedStories(on);
    try {
      localStorage.setItem(SHOW_CLOSED_STORIES_KEY, on ? "1" : "0");
    } catch {
      // Ignore: the toggle still applies for this session.
    }
  };
  // クローズしたストーリーは、配下のタスクごと既定で隠す。開いているストーリーのクローズしたタスクは出す。
  // 隠した行は期間の計算にも入れない（古いストーリーでタイムラインが伸びないように）。
  // 中のストーリーがすべてクローズしたグループも行ごと隠す（名前だけのグループ行が下にたまらないように）。
  // ストーリーが0件のグループ（作りたて）はドロップ先として残す。
  const filtered = useMemo(() => {
    if (showClosedStories) return [{ project, graph }];
    const stories = graph.nodes.filter((n) => n.level === "story");
    const closedStoryIds = new Set(stories.filter((n) => n.status === "closed").map((n) => n.id));
    const nodes = graph.nodes.filter((n) => !closedStoryIds.has(n.id) && !closedStoryIds.has(n.parent_id ?? ""));
    const groupHasOpenStory = new Map<string, boolean>();
    for (const s of stories) {
      if (!s.group_id) continue;
      groupHasOpenStory.set(s.group_id, (groupHasOpenStory.get(s.group_id) ?? false) || s.status !== "closed");
    }
    const groups = graph.groups.filter((g) => groupHasOpenStory.get(g.id) !== false);
    return [{ project, graph: { ...graph, nodes, groups } }];
  }, [project, graph, showClosedStories]);

  const model = useMemo(() => {
    const rows = buildRows(filtered);
    const dates = rows.flatMap((r) => [r.start, r.end]).filter(Boolean) as Date[];
    if (dates.length === 0) return null;

    const min = new Date(Math.min(...dates.map((d) => d.getTime())));
    const max = new Date(Math.max(...dates.map((d) => d.getTime())));
    const timelineStart = startOfMonth(min);
    const timelineEnd = addMonths(startOfMonth(max), 1); // exclusive end
    const totalDays = diffDays(timelineStart, timelineEnd);
    const timelineW = totalDays * PX_PER_DAY;

    const months: { x: number; w: number; label: string }[] = [];
    for (let m = startOfMonth(timelineStart); m < timelineEnd; m = addMonths(m, 1)) {
      const next = addMonths(m, 1);
      months.push({
        x: diffDays(timelineStart, m) * PX_PER_DAY,
        w: diffDays(m, next) * PX_PER_DAY,
        label: `${m.getFullYear()}/${String(m.getMonth() + 1).padStart(2, "0")}`,
      });
    }

    // 下段の目盛りは週の頭（月曜）。1日 8px では毎日の数字が入らない。
    // 土日はタイムラインの背景を1日ずつ塗る。
    const weeks: { x: number; label: string }[] = [];
    const weekends: number[] = [];
    for (let d = timelineStart; d < timelineEnd; d = addDays(d, 1)) {
      const x = diffDays(timelineStart, d) * PX_PER_DAY;
      if (d.getDay() === 1) weeks.push({ x, label: String(d.getDate()) });
      if (d.getDay() === 0 || d.getDay() === 6) weekends.push(x);
    }

    const today = new Date();
    const todayX =
      today >= timelineStart && today < timelineEnd ? diffDays(timelineStart, today) * PX_PER_DAY : null;

    return { rows, timelineStart, timelineW, months, weeks, weekends, todayX };
  }, [filtered]);

  // プロジェクトはヘッダーの切替かツールバーの選択欄で選ぶ。プロジェクトが変わったら詳細パネルを閉じる。
  useEffect(() => setSelectedKey(null), [project.id]);

  // スマホの初期表示: 今日の線がタイムラインの見えている幅の左から 1/4 に来るように横スクロールする。
  // プロジェクトごとに1回だけ（ステータス変更などで描き直しても、ユーザーのスクロールを戻さない）。
  const todayX = model?.todayX ?? null;
  useEffect(() => {
    const el = scrollRef.current;
    if (!isMobile || !el || todayX == null || scrolledFor.current === project.id) return;
    scrolledFor.current = project.id;
    el.scrollLeft = Math.max(0, todayX - (el.clientWidth - LABEL_W) / 4);
  }, [isMobile, project.id, todayX, LABEL_W]);

  const storyCount = filtered[0].graph.nodes.filter((n) => n.level === "story").length;
  const toolbar = (
    <>
    <PageHeader title="ガントチャート" meta={`ストーリー ${storyCount} 件`} />
    <Toolbar>
      {projectSelect}
      <Switch checked={showClosedStories} onChange={toggleShowClosedStories} label="クローズしたストーリーも表示" />
    </Toolbar>
    </>
  );

  if (!model) {
    return (
      <div className="flex h-full flex-col">
        {toolbar}
        <div className="p-6 text-[13px] text-fg-muted">期間（開始日・期限）が設定されたタスクがありません。</div>
      </div>
    );
  }

  const { rows, timelineStart, timelineW, months, weeks, weekends } = model;

  // 配下のタスクの数。0 件のストーリーには開閉のトグルを出さない。
  const childCount = new Map<string, number>();
  // グループの中のストーリーの数。0 件のグループも行は出すが、開閉のトグルは出さない。
  const groupStoryCount = new Map<string, number>();
  for (const r of rows) {
    if (r.kind === "task" && r.node?.parent_id) {
      childCount.set(r.node.parent_id, (childCount.get(r.node.parent_id) ?? 0) + 1);
    }
    if (r.kind === "story" && r.groupId) {
      groupStoryCount.set(r.groupId, (groupStoryCount.get(r.groupId) ?? 0) + 1);
    }
  }
  // 畳んだグループのストーリーとタスク、畳んだストーリーのタスクを落とす。
  // 期間の計算は rows（全行）のままなので、畳んでもタイムラインの横幅と月の並びは動かない。
  const visibleRows = rows.filter(
    (r) =>
      !((r.kind === "story" || r.kind === "task") && r.groupId && collapsedGroups.has(r.groupId)) &&
      !(r.kind === "task" && collapsed.has(r.node?.parent_id ?? ""))
  );
  const bodyH = visibleRows.length * ROW_H;
  const totalW = LABEL_W + timelineW;
  const selectedRow = selectedKey ? rows.find((r) => r.key === selectedKey) ?? null : null;
  // 期間のないタスクは、親のストーリーの期間を細く薄いバーで描く。
  const storyPeriod = new Map<string, { start: Date; end: Date }>();
  for (const r of rows) {
    if (r.kind === "story" && r.node && r.start && r.end) storyPeriod.set(r.node.id, { start: r.start, end: r.end });
  }
  // 新しいストーリーの期間の初期値に使う、プロジェクト内のストーリーの最終期限。
  const storyEnds = rows.filter((r) => r.kind === "story" && r.end).map((r) => r.end!.getTime());
  const lastStoryEnd = storyEnds.length ? new Date(Math.max(...storyEnds)) : null;

  const toggleIn = (setter: typeof setCollapsed) => (id: string) =>
    setter((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const toggleCollapsed = toggleIn(setCollapsed);
  const toggleGroup = toggleIn(setCollapsedGroups);

  // ストーリーの配下の未完了のタスク数（クローズの確認に出す）。
  const openTasksOf = (storyId: string) =>
    countOpenTasks(graph.nodes.filter((n) => n.level === "task" && n.parent_id === storyId));

  const submitForm = (values: StoryInput) => {
    if (!form) return;
    if (form.mode === "create") onAddStory?.(values);
    else if (form.mode === "create-task") onAddTask?.(form.story, values);
    else onUpdateTask?.(form.node.id, values);
    setForm(null);
  };

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
      {toolbar}
      {isMobile && (
        <div className="shrink-0 border-b border-border px-4 py-1.5 text-xs text-fg-muted">
          閲覧のみ。期間の変更は PC で行えます
        </div>
      )}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto bg-surface">
        <div className="relative" style={{ width: totalW }}>
        {/* header */}
        <div className="sticky top-0 z-[3] flex" style={{ height: HEADER_H }}>
          <div
            className="sticky left-0 z-[4] flex shrink-0 items-center border-b border-r border-border bg-surface px-3 text-xs font-medium text-fg-muted"
            style={{ width: LABEL_W }}
          >
            {isMobile ? "ストーリー" : "プロジェクト / ストーリー"}
            {!isMobile && <ResizeHandle onMouseDown={startResize} />}
          </div>
          <div className="relative border-b border-border bg-surface text-xs text-fg-muted" style={{ width: timelineW }}>
            {months.map((mo) => (
              <div
                key={mo.x}
                className="absolute top-0 flex h-[18px] items-center border-l border-border/60 pl-1.5 font-medium"
                style={{ left: mo.x, width: mo.w }}
              >
                {mo.label}
              </div>
            ))}
            {weeks.map((w) => (
              <div
                key={w.x}
                className="absolute bottom-0 flex h-4 items-center border-l border-border/40 pl-0.5 text-[10px] leading-none"
                style={{ left: w.x }}
              >
                {w.label}
              </div>
            ))}
          </div>
        </div>

        {/* body */}
        <div className="relative" style={{ height: bodyH }}>
          {/* weekends + gridlines + today marker */}
          <div className="absolute top-0 z-0" style={{ left: LABEL_W, width: timelineW, height: bodyH }}>
            {weekends.map((x) => (
              <div key={`we:${x}`} className="absolute top-0 h-full bg-surface-muted" style={{ left: x, width: PX_PER_DAY }} />
            ))}
            {weeks.map((w) => (
              <div key={`w:${w.x}`} className="absolute top-0 h-full w-px bg-border/40" style={{ left: w.x }} />
            ))}
            {months.map((mo) => (
              <div key={`m:${mo.x}`} className="absolute top-0 h-full w-px bg-border/70" style={{ left: mo.x }} />
            ))}
            {todayX != null && (
              <div className="absolute top-0 h-full w-0.5 bg-brand" style={{ left: todayX }} data-tooltip="今日" />
            )}
          </div>

          {visibleRows.map((r) => {
            // タスクを持つストーリーと、ストーリーを持つグループだけ開閉できる。
            const toggle =
              r.kind === "group" && r.groupId && groupStoryCount.get(r.groupId)
                ? {
                    collapsed: collapsedGroups.has(r.groupId),
                    count: groupStoryCount.get(r.groupId)!,
                    noun: "ストーリーとタスク",
                    onToggle: () => toggleGroup(r.groupId!),
                  }
                : r.kind === "story" && r.node && childCount.get(r.node.id)
                  ? {
                      collapsed: collapsed.has(r.node.id),
                      count: childCount.get(r.node.id)!,
                      noun: "タスク",
                      onToggle: () => toggleCollapsed(r.node!.id),
                    }
                  : null;
            // グループの中はストーリーとタスクを1段ずつ深くする。
            const indent = r.kind === "project" ? 8 : r.kind === "group" ? 22 : (r.groupId ? 14 : 0) + (r.kind === "task" ? 40 : 22);
            // ストーリーはグループ行（そのグループへ）とプロジェクト行（グループから出す）にドロップできる。
            // 今いるグループへのドロップは何もしないので、ドロップ先にもしない。
            const dropGroupId = r.kind === "group" ? r.groupId : r.kind === "project" ? null : undefined;
            const canDropStory = !!dragStory && dropGroupId !== undefined && dropGroupId !== dragStory.groupId;
            // タスクは今の親以外のストーリー行にドロップできる（グループの内外・畳まれているストーリーも可）。
            const canDropTask = !!dragTask && r.kind === "story" && !!r.node && r.node.id !== dragTask.storyId;
            const canDrop = canDropStory || canDropTask;
            const isOver = canDrop && dropKey === r.key;
            const draggableStory = r.kind === "story" && !!r.node && !!onMoveStoryToGroup;
            const draggableTask = r.kind === "task" && !!r.node?.parent_id && !!onMoveTaskToStory;
            const endDrag = () => {
              setDragStory(null);
              setDragTask(null);
              setDropKey(null);
            };
            return (
            <div
              key={r.key}
              onDragOver={
                canDrop
                  ? (e) => {
                      e.preventDefault();
                      if (!isOver) setDropKey(r.key);
                    }
                  : undefined
              }
              onDragLeave={() => setDropKey((cur) => (cur === r.key ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                if (canDropStory && dragStory) onMoveStoryToGroup?.(dragStory.id, dropGroupId ?? null);
                if (canDropTask && dragTask) onMoveTaskToStory?.(dragTask.id, r.node!.id);
                endDrag();
              }}
              className="relative flex"
              style={{ height: ROW_H }}
            >
              <div
                draggable={draggableStory || draggableTask}
                onDragStart={
                  draggableStory
                    ? (e) => {
                        e.dataTransfer.effectAllowed = "move";
                        setDragStory({ id: r.node!.id, groupId: r.groupId });
                      }
                    : draggableTask
                      ? (e) => {
                          e.dataTransfer.effectAllowed = "move";
                          setDragTask({ id: r.node!.id, storyId: r.node!.parent_id! });
                        }
                      : undefined
                }
                onDragEnd={endDrag}
                className={cn(
                  "sticky left-0 z-[2] flex shrink-0 items-center gap-1 border-b border-r border-b-border/60 border-r-border pr-2 text-fg",
                  isOver
                    ? "bg-[color-mix(in_srgb,var(--color-brand)_10%,var(--color-surface))] ring-2 ring-inset ring-brand"
                    : canDrop
                      ? "bg-[color-mix(in_srgb,var(--color-brand)_5%,var(--color-surface))]"
                      : r.kind === "project"
                        ? "bg-surface-muted"
                        : "bg-surface",
                  r.kind === "project"
                    ? "text-[13px] font-medium"
                    : r.kind === "group"
                      ? "text-xs font-medium"
                      : r.kind === "story"
                        ? "text-xs"
                        : "text-[11px]",
                  (draggableStory || draggableTask) && "cursor-grab",
                  ((dragStory && r.node?.id === dragStory.id) || (dragTask && r.node?.id === dragTask.id)) && "opacity-50",
                )}
                style={{ width: LABEL_W, paddingLeft: indent }}
                data-tooltip={r.label}
              >
                <span
                  onClick={(e) => {
                    if (!toggle) return;
                    e.stopPropagation();
                    toggle.onToggle();
                  }}
                  data-tooltip={toggle ? `クリックで${toggle.noun}を${toggle.collapsed ? "表示" : "隠す"}` : undefined}
                  className={cn("w-3 shrink-0 text-fg-muted", toggle ? "cursor-pointer" : "cursor-default")}
                >
                  {toggle ? (toggle.collapsed ? "▸" : "▾") : ""}
                </span>
                <span
                  onClick={() => {
                    if (r.node) setSelectedKey(r.key);
                  }}
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    r.node ? "cursor-pointer hover:underline" : "cursor-default",
                  )}
                >
                  {r.label}
                  {toggle?.collapsed && <span className="ml-1 font-normal text-fg-muted">({toggle.count})</span>}
                </span>
                {r.kind === "project" && onAddStory && (
                  <IconButton
                    label="ストーリーを追加"
                    onClick={(e) => {
                      e.stopPropagation();
                      setForm({ mode: "create", prevEnd: lastStoryEnd });
                    }}
                    icon={<AddIcon size={12} />}
                    className={cn(rowBtn, "size-5! px-0")}
                  />
                )}
                {r.kind === "project" && onAddGroup && (
                  <Button
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      setGroupForm({ id: null, name: "" });
                    }}
                    data-tooltip="グループを追加"
                    icon={<AddIcon size={11} />}
                    className={cn(rowBtn, rowBtnMuted, "gap-0.5")}
                  >
                    New Group
                  </Button>
                )}
                {r.kind === "group" && r.groupId && onRenameGroup && (
                  <IconButton
                    label="グループ名を変更"
                    onClick={(e) => {
                      e.stopPropagation();
                      setGroupForm({ id: r.groupId, name: r.label });
                    }}
                    icon={<EditIcon size={12} />}
                    className={cn(rowBtn, "size-5! px-0")}
                  />
                )}
                {r.kind === "group" && r.groupId && onDeleteGroup && (
                  <IconButton
                    label="グループを削除"
                    danger
                    onClick={(e) => {
                      e.stopPropagation();
                      const id = r.groupId!;
                      setConfirm({
                        message: `グループ「${r.label}」を削除します。中のストーリーはグループなしに戻ります。`,
                        label: "削除する",
                        onConfirm: () => onDeleteGroup(id),
                      });
                    }}
                    icon={<DeleteIcon size={12} />}
                    className={cn(rowBtn, "size-5! px-0")}
                  />
                )}
                {r.kind === "story" && r.node && onAddTask && (
                  <IconButton
                    label="タスクを追加"
                    onClick={(e) => {
                      e.stopPropagation();
                      setForm({ mode: "create-task", story: r.node! });
                    }}
                    icon={<AddIcon size={12} />}
                    className={cn(rowBtn, "size-5! px-0")}
                  />
                )}
                {!isMobile && <ResizeHandle onMouseDown={startResize} />}
              </div>
              <div className="relative border-b border-border/60" style={{ width: timelineW }}>
                {r.kind === "group" && r.start && r.end && <GroupBar row={r} timelineStart={timelineStart} />}
                {r.kind === "task" && !(r.start && r.end) && r.node?.parent_id && storyPeriod.has(r.node.parent_id) && (
                  <InheritedBar
                    row={r}
                    period={storyPeriod.get(r.node.parent_id)!}
                    timelineStart={timelineStart}
                    selected={r.key === selectedKey}
                    onSelect={() => setSelectedKey(r.key)}
                  />
                )}
                {r.kind !== "group" && r.start && r.end && (
                  <Bar
                    row={r}
                    timelineStart={timelineStart}
                    selected={r.key === selectedKey}
                    onSelect={() => setSelectedKey(r.key)}
                    onResize={
                      r.kind === "story" && r.node && onResizeStory
                        ? (startDate, dueDate) => {
                            const f = (iso: string) => {
                              const d = parseDate(iso);
                              return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
                            };
                            const node = r.node!;
                            setConfirm({
                              message: `「${r.label}」の期間を\n${f(startDate)} 〜 ${f(dueDate)}\nに変更します。よろしいですか？`,
                              onConfirm: () => onResizeStory(node.id, startDate, dueDate),
                            });
                          }
                        : undefined
                    }
                    onMove={
                      r.kind === "story" && r.node && onShiftStory
                        ? (days) => {
                            const node = r.node!;
                            const f = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
                            setConfirm({
                              message: `「${r.label}」の期間を
${f(addDays(r.start!, days))} 〜 ${f(addDays(r.end!, days))}
に変更します。配下のタスクも ${Math.abs(days)} 日${days > 0 ? "後ろ" : "前"}へずらします。よろしいですか？`,
                              onConfirm: () => onShiftStory(node.id, days),
                            });
                          }
                        : r.kind === "task" && r.node && onMoveTask
                          ? (days) => {
                              const node = r.node!;
                              const startDate = isoDate(addDays(r.start!, days));
                              const dueDate = isoDate(addDays(r.end!, days));
                              const f = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
                              setConfirm({
                                message: `「${r.label}」の期間を
${f(addDays(r.start!, days))} 〜 ${f(addDays(r.end!, days))}
に変更します。よろしいですか？`,
                                onConfirm: () => onMoveTask(node.id, startDate, dueDate),
                              });
                            }
                          : undefined
                    }
                  />
                )}
              </div>
            </div>
            );
          })}
        </div>
        {/* extra room so the last row's status menu (opens below the bar) stays on-screen */}
        <div className="h-40" />
        </div>
      </div>
      </div>
      {selectedRow && (
        <DetailPanel
          title={selectedRow.label}
          node={selectedRow.node}
          start={selectedRow.start}
          end={selectedRow.end}
          onClose={() => setSelectedKey(null)}
          onEdit={onUpdateTask ? (node) => setForm({ mode: "edit", node }) : undefined}
          onDelete={
            onDeleteTask
              ? (node) => {
                  const kind = LEVEL_LABEL[node.level];
                  const extra = node.level === "story" ? "\n配下のタスクも削除されます。" : "";
                  if (window.confirm(`${kind}「${node.title}」を削除します。${extra}よろしいですか？`)) {
                    onDeleteTask(node.id);
                    setSelectedKey(null);
                  }
                }
              : undefined
          }
          onStart={onStartStory ? (node) => onStartStory(node.id) : undefined}
          onComplete={onCompleteStory ? (node) => onCompleteStory(node.id) : undefined}
          onChangeStatus={
            onChangeStatus
              ? (node, status) =>
                  setConfirm({
                    message:
                      node.level === "story" && status === "closed"
                        ? `「${node.title}」のステータスを『${STATUS_LABEL[status]}』に変更します。\n${closeStoryMessage(openTasksOf(node.id))}\nよろしいですか？`
                        : `「${node.title}」のステータスを『${STATUS_LABEL[status]}』に変更します。よろしいですか？`,
                    onConfirm: () => onChangeStatus(node.id, status),
                  })
              : undefined
          }
          assignees={assignees}
          onChangeAssignee={
            onUpdateTask
              ? (node, assigneeId) => onUpdateTask(node.id, { ...editInitial(node), ...assigneeFields(assigneeId) })
              : undefined
          }
        />
      )}

      {form && (
        <TaskForm
          heading={
            form.mode === "create"
              ? "ストーリーを追加"
              : form.mode === "create-task"
              ? `タスクを追加（${form.story.title}）`
              : `${LEVEL_LABEL[form.node.level]}を変更`
          }
          noun={
            form.mode === "create-task" || (form.mode === "edit" && form.node.level === "task")
              ? "タスク"
              : "ストーリー"
          }
          statuses={
            form.mode === "create-task" || (form.mode === "edit" && form.node.level === "task")
              ? TASK_STATUSES
              : STORY_STATUSES
          }
          submitLabel={form.mode === "edit" ? "保存" : "追加"}
          initial={
            form.mode === "create"
              ? storyInitial(form.prevEnd)
              : form.mode === "create-task"
              ? taskInitial()
              : editInitial(form.node)
          }
          assignees={
            assignees && (form.mode === "create-task" || (form.mode === "edit" && form.node.level === "task"))
              ? assigneesForProject(assignees, project.id)
              : undefined
          }
          attachTo={
            form.mode === "edit" && form.node.level === "task"
              ? { projectId: form.node.project_id, taskId: form.node.id }
              : undefined
          }
          confirmMessage={
            form.mode === "edit" && form.node.level === "story"
              ? (values) => closeStoryConfirm(form.node.title, form.node.status, values.status, openTasksOf(form.node.id))
              : undefined
          }
          onSubmit={submitForm}
          onCancel={() => setForm(null)}
        />
      )}

      {groupForm && (
        <GroupForm
          heading={groupForm.id ? "グループ名を変更" : "グループを追加"}
          submitLabel={groupForm.id ? "保存" : "追加"}
          initialName={groupForm.name}
          onSubmit={(name) => {
            if (groupForm.id) onRenameGroup?.(groupForm.id, name);
            else onAddGroup?.(name);
            setGroupForm(null);
          }}
          onCancel={() => setGroupForm(null)}
        />
      )}

      {confirm && (
        <ConfirmDialog
          message={confirm.message}
          confirmLabel={confirm.label}
          onConfirm={() => {
            confirm.onConfirm();
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

// 行見出しの幅を変えるつまみ。行見出しとタイムラインの境目の右端に置く。
function ResizeHandle({ onMouseDown }: { onMouseDown: (e: ReactMouseEvent) => void }) {
  return (
    <div
      onMouseDown={onMouseDown}
      data-tooltip="ドラッグで幅を変更"
      className="absolute inset-y-0 -right-[3px] z-[5] w-[7px] cursor-col-resize select-none"
    />
  );
}

// バーの右に出す期間（M/D - M/D）。
function DateLabel({ left, children }: { left: number; children: string }) {
  return (
    <span
      className="pointer-events-none absolute top-0 flex items-center whitespace-nowrap text-[11px] text-fg-muted"
      style={{ left, height: ROW_H }}
    >
      {children}
    </span>
  );
}

// 期間のないタスク。親のストーリーの期間に、ストーリーのバーより細く薄い status 色で描く。
// タスク自身の期間ではないので、ドラッグでは動かせない（押すと詳細パネルを開く）。
function InheritedBar({
  row,
  period,
  timelineStart,
  selected,
  onSelect,
}: {
  row: Row;
  period: { start: Date; end: Date };
  timelineStart: Date;
  selected: boolean;
  onSelect: () => void;
}) {
  const left = diffDays(timelineStart, period.start) * PX_PER_DAY;
  const width = Math.max((diffDays(period.start, period.end) + 1) * PX_PER_DAY, 4);
  return (
    <div
      onClick={onSelect}
      data-tooltip={`${row.label}\n期間未設定（ストーリーの期間を表示）`}
      className={cn(
        "absolute h-1.5 cursor-pointer rounded opacity-40",
        row.status ? BAR_BG[row.status] : "bg-status-closed-border",
        selected && "opacity-70 ring-2 ring-brand ring-offset-1",
      )}
      style={{ left, width, top: (ROW_H - 6) / 2 }}
    />
  );
}

// グループの期間（中のストーリーの最小開始日〜最大期限）。ストーリーより細いグレーのバーで、動かせない。
function GroupBar({ row, timelineStart }: { row: Row; timelineStart: Date }) {
  const start = row.start as Date;
  const end = row.end as Date;
  const left = diffDays(timelineStart, start) * PX_PER_DAY;
  const width = Math.max((diffDays(start, end) + 1) * PX_PER_DAY, 4);
  const fmt = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  const short = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
  return (
    <>
      <div
        data-tooltip={`${row.label}\n${fmt(start)} 〜 ${fmt(end)}`}
        className="absolute h-2 rounded bg-border-strong"
        style={{ left, width, top: (ROW_H - 8) / 2 }}
      />
      <DateLabel left={left + width + 6}>{`${short(start)} - ${short(end)}`}</DateLabel>
    </>
  );
}

function Bar({
  row,
  timelineStart,
  selected,
  onSelect,
  onResize,
  onMove,
}: {
  row: Row;
  timelineStart: Date;
  selected: boolean;
  onSelect: () => void;
  onResize?: (startDate: string, dueDate: string) => void;
  // Called with the number of days the whole bar was dragged (never 0).
  onMove?: (days: number) => void;
}) {
  const start = row.start as Date;
  const end = row.end as Date;

  // Live drag offset (in whole days) while an edge or the whole bar is being dragged; null otherwise.
  const [drag, setDrag] = useState<{ edge: "start" | "end" | "move"; days: number } | null>(null);
  // The click that follows a bar drag must not open the detail panel.
  const draggedRef = useRef(false);

  // Preview dates reflect the in-progress drag so the bar tracks the cursor.
  const span = diffDays(start, end); // inclusive span minus 1; keeps at least 1 day when clamped
  let pStart = start;
  let pEnd = end;
  if (drag) {
    if (drag.edge === "start") pStart = addDays(start, Math.min(drag.days, span));
    else if (drag.edge === "end") pEnd = addDays(end, Math.max(drag.days, -span));
    else {
      pStart = addDays(start, drag.days);
      pEnd = addDays(end, drag.days);
    }
  }
  const left = diffDays(timelineStart, pStart) * PX_PER_DAY;
  const width = Math.max((diffDays(pStart, pEnd) + 1) * PX_PER_DAY, 4);

  const fmt = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  const short = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;

  const beginResize = (edge: "start" | "end", e: ReactMouseEvent) => {
    if (!onResize) return;
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const clampDays = (raw: number) => (edge === "start" ? Math.min(raw, span) : Math.max(raw, -span));
    const onMove = (ev: MouseEvent) => {
      setDrag({ edge, days: clampDays(Math.round((ev.clientX - startX) / PX_PER_DAY)) });
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDrag(null);
      const days = clampDays(Math.round((ev.clientX - startX) / PX_PER_DAY));
      if (days === 0) return;
      if (edge === "start") onResize(isoDate(addDays(start, days)), isoDate(end));
      else onResize(isoDate(start), isoDate(addDays(end, days)));
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const beginMove = (e: ReactMouseEvent) => {
    if (!onMove || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const toDays = (clientX: number) => Math.round((clientX - startX) / PX_PER_DAY);
    const onMouseMove = (ev: MouseEvent) => {
      setDrag({ edge: "move", days: toDays(ev.clientX) });
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onUp);
      setDrag(null);
      const days = toDays(ev.clientX);
      if (days === 0) return;
      draggedRef.current = true;
      onMove(days);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onUp);
  };

  const showHandles = !!onResize;
  const HANDLE_W = 7;

  return (
    <>
      <div
        onMouseDown={beginMove}
        onClick={() => {
          if (draggedRef.current) {
            draggedRef.current = false;
            return;
          }
          if (drag) return;
          onSelect();
        }}
        data-tooltip={`${row.label}\n${fmt(pStart)} 〜 ${fmt(pEnd)}`}
        className={cn(
          "absolute rounded",
          row.status ? BAR_BG[row.status] : "bg-status-closed-border",
          drag?.edge === "move" ? "cursor-grabbing" : onMove ? "cursor-grab" : "cursor-pointer",
          (selected || drag) && "ring-2 ring-brand ring-offset-1",
        )}
        style={{ left, width, top: 4, height: ROW_H - 10 }}
      />
      {showHandles && (
        <>
          <div
            onMouseDown={(e) => beginResize("start", e)}
            onClick={(e) => e.stopPropagation()}
            data-tooltip="ドラッグで開始日を変更"
            className="absolute z-10 cursor-ew-resize"
            style={{ left: left - HANDLE_W / 2, width: HANDLE_W, top: 4, height: ROW_H - 10 }}
          />
          <div
            onMouseDown={(e) => beginResize("end", e)}
            onClick={(e) => e.stopPropagation()}
            data-tooltip="ドラッグで期限を変更"
            className="absolute z-10 cursor-ew-resize"
            style={{ left: left + width - HANDLE_W / 2, width: HANDLE_W, top: 4, height: ROW_H - 10 }}
          />
        </>
      )}
      <DateLabel left={left + width + 6}>{`${short(pStart)} - ${short(pEnd)}`}</DateLabel>
    </>
  );
}
