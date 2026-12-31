import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { listProjectStories } from "../lib/api";
import type { AssigneeOption, Assignees, KanbanLane, Project, Status, StoryInput, Task } from "../lib/types";
import {
  AI_ASSIGNEE_ID,
  BOARD_STATUSES,
  STATUS_LABEL,
  STORY_STATUSES,
  TASK_STATUSES,
  assigneeFields,
  assigneeKey,
  assigneeOf,
  assigneesForProject,
  isFinished,
} from "../lib/types";
import { closeStoryConfirm, closeStoryMessage, countOpenTasks } from "../lib/closeStory";
import { cn } from "../lib/cn";
import { TaskForm } from "../components/TaskForm";
import { StatusChangeDialog } from "../components/StatusChangeDialog";
import { DetailPanel, type StoryOption } from "../components/DetailPanel";
import { IdBadge } from "../components/IdBadge";
import { AssigneeIcon, AssigneeLabel } from "../components/AssigneeLabel";
import { useResizableWidth } from "../lib/useResizableWidth";
import { useIsMobile } from "../lib/useIsMobile";
import { AddIcon } from "../components/Icons";
import { IconButton } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Select, type SelectOption } from "../components/ui/Select";
import { Switch } from "../components/ui/Switch";
import { PageHeader } from "../components/ui/PageHeader";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { Toolbar } from "../components/ui/Toolbar";


const toDate = (s: string | null) => (s ? new Date(`${s}T00:00:00`) : null);

// The task's current form values (the update API takes them all).
const taskValues = (t: Task): StoryInput => ({
  title: t.title,
  status: t.status,
  start_date: t.start_date,
  due_date: t.due_date,
  description: t.description,
});

// ドラッグ中、ボードの上下この幅に入ったら自動スクロールする（px / 1フレームの最大量）。
const AUTO_SCROLL_EDGE = 72;
const AUTO_SCROLL_MAX_STEP = 18;

// 「クローズしたタスクも表示」の状態。ブラウザごとに覚える（列幅と同じ扱い）。
const SHOW_CLOSED_KEY = "kanban.showClosed";
// 担当者フィルタの選択。同じくブラウザごとに覚える。
const ASSIGNEE_FILTER_KEY = "kanban.assigneeFilter";
// フィルタの値。「すべて」「未割り当て」は担当者の id と重ならない文字列にする。
const FILTER_ALL = "__all__";
const FILTER_UNASSIGNED = "__unassigned__";
// スマホ表示で選んでいるステータス。同じくブラウザごとに覚える。既定は進行中。
const MOBILE_STATUS_KEY = "kanban.mobileStatus";
const DEFAULT_MOBILE_STATUS: Status = "in_progress";
// スマホ表示の切り替えに出すステータス。クローズはトグルが入っているときだけ足す。
const MOBILE_STATUSES: Status[] = ["todo", "in_progress", "in_review", "done"];

// One board per project: a swimlane per in-progress story, columns = task status.
// The project filter (null = all projects) is owned by the caller (the app-wide selection, switched
// from the header or the toolbar's picker).
// A card can only move between columns of its own story (its parent is fixed),
// and a drop is applied only after the user confirms it.
export function KanbanView({
  projects,
  lanes,
  projectFilter,
  projectSelect,
  onChangeStatus,
  onMoveTask,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  assignees,
}: {
  projects: Project[];
  lanes: KanbanLane[];
  projectFilter: string | null;
  // The project picker, first in the toolbar.
  projectSelect?: ReactNode;
  // comment: 確認ダイアログで書いたコメント（任意）。呼び出し側が、ステータスを変えたあとに空でなければ投稿する。
  onChangeStatus: (taskId: string, status: Status, comment?: string) => void | Promise<void>;
  onMoveTask: (taskId: string, storyId: string, status: Status, comment?: string) => void | Promise<void>;
  onAddTask: (story: Task, values: StoryInput) => void;
  onUpdateTask: (id: string, values: StoryInput) => void;
  onDeleteTask: (id: string) => void;
  // Candidates for a task's 担当者 (the form and the detail panel).
  assignees: Assignees;
}) {
  const { width: LABEL_W, startResize } = useResizableWidth("kanban.labelWidth", 280, 160, 640);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(() => {
    try {
      return localStorage.getItem(SHOW_CLOSED_KEY) === "1";
    } catch {
      // Storage can be unavailable (private mode); fall back to hidden.
      return false;
    }
  });
  const toggleShowClosed = (on: boolean) => {
    setShowClosed(on);
    try {
      localStorage.setItem(SHOW_CLOSED_KEY, on ? "1" : "0");
    } catch {
      // Ignore: the toggle still applies for this session.
    }
  };
  const [assigneeFilter, setAssigneeFilter] = useState<string>(() => {
    try {
      return localStorage.getItem(ASSIGNEE_FILTER_KEY) || FILTER_ALL;
    } catch {
      return FILTER_ALL;
    }
  });
  const changeAssigneeFilter = (value: string) => {
    setAssigneeFilter(value);
    try {
      localStorage.setItem(ASSIGNEE_FILTER_KEY, value);
    } catch {
      // Ignore: the filter still applies for this session.
    }
  };
  const isMobile = useIsMobile();
  const [mobileStatus, setMobileStatus] = useState<Status>(() => {
    try {
      const saved = localStorage.getItem(MOBILE_STATUS_KEY) as Status | null;
      return saved && BOARD_STATUSES.includes(saved) ? saved : DEFAULT_MOBILE_STATUS;
    } catch {
      return DEFAULT_MOBILE_STATUS;
    }
  });
  const changeMobileStatus = (value: Status) => {
    setMobileStatus(value);
    try {
      localStorage.setItem(MOBILE_STATUS_KEY, value);
    } catch {
      // Ignore: the choice still applies for this session.
    }
  };
  const mobileStatuses = showClosed ? BOARD_STATUSES : MOBILE_STATUSES;
  // クローズを選んだあとにトグルを切ったら、既定（進行中）を出す。
  const effectiveMobileStatus = mobileStatuses.includes(mobileStatus) ? mobileStatus : DEFAULT_MOBILE_STATUS;
  const [editing, setEditing] = useState<Task | null>(null);
  const [adding, setAdding] = useState<Task | null>(null);
  // targetStory がある＝別ストーリーへの移動。無ければ同じストーリー内のステータス変更。
  const [pendingMove, setPendingMove] = useState<{ task: Task; status: Status; targetStory?: Task } | null>(null);
  // 確認ダイアログからコメントを投稿したら増やし、開いている詳細パネルのコメント一覧を読み直させる。
  const [commentsVersion, setCommentsVersion] = useState(0);
  const [drag, setDrag] = useState<{ task: Task; storyId: string } | null>(null);
  const [over, setOver] = useState<{ storyId: string; status: Status } | null>(null);
  // ストーリーの変更: 詳細パネルのストーリー名を押したときのプルダウンの中身。
  // 選んだタスクのプロジェクト単位で読み、同じプロジェクトの間は読み直さない。
  const [storySource, setStorySource] = useState<{ projectId: string; stories: Task[] } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const autoScroll = useRef<{ raf: number; step: number } | null>(null);

  const visibleProjects = useMemo(
    () => (projectFilter ? projects.filter((p) => p.id === projectFilter) : projects),
    [projects, projectFilter]
  );

  // Lanes grouped by project, keeping the order getKanbanLanes returns.
  const lanesByProject = useMemo(() => {
    const byProject = new Map<string, KanbanLane[]>();
    for (const l of lanes) byProject.set(l.story.project_id, [...(byProject.get(l.story.project_id) ?? []), l]);
    return byProject;
  }, [lanes]);

  // Looked up from the visible lanes so the panel reflects moves / edits; closes if the task (or the
  // story, when a lane heading is selected) is gone or its project is filtered out.
  const selected = useMemo(() => {
    if (!selectedId) return null;
    for (const p of visibleProjects)
      for (const lane of lanesByProject.get(p.id) ?? []) {
        if (lane.story.id === selectedId) return { task: lane.story, lane };
        const task = lane.tasks.find((t) => t.id === selectedId);
        if (task) return { task, lane };
      }
    return null;
  }, [visibleProjects, lanesByProject, selectedId]);
  const selectedIsStory = selected?.task.level === "story";

  // 移動先の候補を読むのはタスクを選んだときだけ（ストーリーのパネルには移動先を出さない）。
  const selectedProjectId = selected && !selectedIsStory ? selected.task.project_id : undefined;
  useEffect(() => {
    if (!selectedProjectId || storySource?.projectId === selectedProjectId) return;
    let cancelled = false;
    listProjectStories(selectedProjectId)
      .then((stories) => {
        if (!cancelled) setStorySource({ projectId: selectedProjectId, stories });
      })
      .catch(() => {
        // 読めなければプルダウンを出さないだけで、詳細の表示は妨げない。
      });
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId, storySource?.projectId]);

  // 移動先のストーリー（バックログと同じ並び）。進行中でないストーリーには状態を添える。
  const storyOptions = useMemo<StoryOption[] | undefined>(() => {
    if (!selectedProjectId || storySource?.projectId !== selectedProjectId) return undefined;
    return storySource.stories.map((story) => ({
      id: story.id,
      label: story.status === "in_progress" ? story.title : `${story.title}（${STATUS_LABEL[story.status]}）`,
    }));
  }, [selectedProjectId, storySource]);

  // 担当者フィルタの選択肢。表示中のタスクに AI（未指定）がいるときだけ、その項目を足す。
  const assigneeFilterOptions = useMemo<SelectOption<string>[]>(() => {
    const hasAiUnspecified = lanes.some(
      (l) =>
        visibleProjects.some((p) => p.id === l.story.project_id) &&
        l.tasks.some((t) => assigneeKey(t) === AI_ASSIGNEE_ID),
    );
    // 表示中のプロジェクトで担当にできる人・エージェント（組織のプロジェクトならメンバー）を重複なく並べる。
    const seen = new Set<string>();
    const people = visibleProjects
      .flatMap((p) => assigneesForProject(assignees, p.id).options)
      .filter((a) => a.id !== AI_ASSIGNEE_ID && !seen.has(a.id) && (seen.add(a.id), true))
      .sort((a, b) => Number(!!a.agent) - Number(!!b.agent)); // 人が先、エージェントが後（安定ソート）
    const unspecified = assigneeOf({ assignee_id: null, assignee_type: "ai", assignee_client_id: null }, assignees);
    return [
      { value: FILTER_ALL, label: "すべて" },
      { value: FILTER_UNASSIGNED, label: <AssigneeLabel assignee={null} /> },
      ...people.map((a) => ({ value: a.id, label: <AssigneeLabel assignee={a} /> })),
      ...(hasAiUnspecified && unspecified ? [{ value: unspecified.id, label: <AssigneeLabel assignee={unspecified} /> }] : []),
    ];
  }, [lanes, visibleProjects, assignees]);

  // 保存した担当者が候補に無ければ「すべて」に戻す。エージェント一覧が未取得の間は戻さない。
  const filterValid = assigneeFilterOptions.some((o) => o.value === assigneeFilter);
  const effectiveFilter = filterValid || !assignees.agentsLoaded ? assigneeFilter : FILTER_ALL;
  useEffect(() => {
    if (effectiveFilter !== assigneeFilter) changeAssigneeFilter(effectiveFilter);
  }, [effectiveFilter, assigneeFilter]);

  const stopAutoScroll = () => {
    if (!autoScroll.current) return;
    cancelAnimationFrame(autoScroll.current.raf);
    autoScroll.current = null;
  };

  // 画面外のストーリーへ運べるよう、ボードの上下端にカードを持っていったらスクロールする。
  // ドロップ先の判定は列の onDragOver / onDrop がそのまま見るので、ここは位置だけを動かす。
  const updateAutoScroll = (clientY: number) => {
    const board = boardRef.current;
    if (!board) return;
    const { top, bottom } = board.getBoundingClientRect();
    const ratio =
      clientY < top + AUTO_SCROLL_EDGE
        ? -(top + AUTO_SCROLL_EDGE - clientY) / AUTO_SCROLL_EDGE
        : clientY > bottom - AUTO_SCROLL_EDGE
        ? (clientY - (bottom - AUTO_SCROLL_EDGE)) / AUTO_SCROLL_EDGE
        : 0;
    if (!ratio) {
      stopAutoScroll();
      return;
    }
    const step = Math.max(-1, Math.min(1, ratio)) * AUTO_SCROLL_MAX_STEP;
    if (autoScroll.current) {
      autoScroll.current.step = step;
      return;
    }
    const tick = () => {
      const running = autoScroll.current;
      const node = boardRef.current;
      if (!running || !node) return;
      node.scrollTop += running.step;
      running.raf = requestAnimationFrame(tick);
    };
    autoScroll.current = { raf: requestAnimationFrame(tick), step };
  };

  const endDrag = () => {
    stopAutoScroll();
    setDrag(null);
    setOver(null);
  };

  // クローズ列は常に出すが、カードはトグルが入っているときだけ出す。担当者フィルタはカードだけに掛ける。
  const matchesAssignee = (t: Task) =>
    effectiveFilter === FILTER_ALL ||
    (effectiveFilter === FILTER_UNASSIGNED ? assigneeKey(t) === null : assigneeKey(t) === effectiveFilter);
  const cardsIn = (tasks: Task[], s: Status) =>
    s === "closed" && !showClosed ? [] : tasks.filter((t) => t.status === s && matchesAssignee(t));

  // 表示中のプロジェクトの、その status のタスク数（PC の列見出しと同じく、カードを隠していても数える）。
  const countIn = (projectLanes: KanbanLane[], s: Status) =>
    projectLanes.reduce((n, lane) => n + lane.tasks.filter((t) => t.status === s).length, 0);
  const visibleLanes = visibleProjects.flatMap((p) => lanesByProject.get(p.id) ?? []);

  // スマホ: レーンを縦に積み、見出しの下に選んだステータスのカードを1列で並べる。
  // 0件のレーンは見出しだけ。列幅のつまみは出さない。
  const renderMobileLane = ({ story, tasks }: KanbanLane) => {
    const done = tasks.filter((t) => isFinished(t.status)).length;
    const cards = cardsIn(tasks, effectiveMobileStatus);
    return (
      <div key={story.id} className="border-b border-border last:border-b-0">
        <div
          onClick={() => setSelectedId(story.id)}
          className={cn(
            "cursor-pointer px-3 py-2.5 transition-colors",
            selectedId === story.id ? "bg-brand/10 shadow-[inset_2px_0_0_var(--color-brand)]" : "hover:bg-surface-muted",
          )}
        >
          <div className="flex items-center gap-1.5 text-[11px] text-fg-muted">
            <div className="flex-1">
              <IdBadge id={story.id} />
            </div>
            <IconButton
              label="タスクを追加"
              onClick={(e) => {
                e.stopPropagation();
                setAdding(story);
              }}
              className="size-10!"
            >
              <AddIcon size={16} />
            </IconButton>
          </div>
          <div className="mt-0.5 text-sm text-fg">{story.title}</div>
          <div className="mt-1 text-[11px] text-fg-muted">
            {tasks.length === 0 ? "タスクなし" : `完了 ${done} / ${tasks.length}`}
          </div>
        </div>
        {cards.length > 0 && (
          <div className="flex flex-col gap-1.5 px-3 pb-3">
            {cards.map((t) => (
              // スマホはドラッグ＆ドロップをせず、タップで詳細（全画面）を開く。ステータスは詳細で変える。
              <TaskCard
                key={t.id}
                task={t}
                assignee={assigneeOf(t, assignees)}
                dragging={false}
                selected={selectedId === t.id}
                onSelect={() => setSelectedId(t.id)}
                mobile
              />
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderLane = ({ story, tasks }: KanbanLane) => {
    // クローズも完了として数える。トグルで隠していても数は変えない。
    const done = tasks.filter((t) => isFinished(t.status)).length;
    return (
      <div key={story.id} className="flex border-b border-border last:border-b-0">
        <div
          onClick={() => setSelectedId(story.id)}
          data-tooltip="ストーリーの詳細を開く"
          className={cn(
            "relative box-border flex-none cursor-pointer px-3 py-2.5 transition-colors",
            selectedId === story.id ? "bg-brand/10 shadow-[inset_2px_0_0_var(--color-brand)]" : "hover:bg-surface-muted",
          )}
          style={{ width: LABEL_W }}
        >
          {/* カードと同じく ID を名前の上に置く。名前はガントのストーリー行と同じ大きさ。 */}
          <div className="flex items-center gap-1.5 text-[11px] text-fg-muted">
            <div className="flex-1">
              <IdBadge id={story.id} />
            </div>
            {/* ＋は見出しのクリック（詳細パネル）を起こさない */}
            <IconButton
              label="タスクを追加"
              onClick={(e) => {
                e.stopPropagation();
                setAdding(story);
              }}
              className="size-6!"
            >
              <AddIcon size={12} />
            </IconButton>
          </div>
          <div className="mt-0.5 text-xs text-fg">{story.title}</div>
          <div className="mt-1 text-[11px] text-fg-muted">
            {tasks.length === 0 ? "タスクなし" : `完了 ${done} / ${tasks.length}`}
          </div>
          {/* same handle as the header, so the column can be dragged from any lane */}
          <ResizeHandle onMouseDown={startResize} />
        </div>

        {BOARD_STATUSES.map((s) => {
          // 同じプロジェクト内なら、同じストーリーの同じ列以外どこへでも落とせる
          // （別ストーリーなら移動になる）。プロジェクトをまたぐ移動は許さない。
          const canDrop =
            !!drag &&
            drag.task.project_id === story.project_id &&
            !(drag.storyId === story.id && drag.task.status === s);
          const isOver = canDrop && over?.storyId === story.id && over.status === s;
          return (
            <div key={s} className="min-w-0 flex-1 p-1.5">
              <div
                onDragOver={
                  canDrop
                    ? (e) => {
                        e.preventDefault();
                        if (!isOver) setOver({ storyId: story.id, status: s });
                      }
                    : undefined
                }
                onDragLeave={() => setOver((cur) => (cur?.storyId === story.id && cur.status === s ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (canDrop && drag) {
                    setPendingMove({
                      task: drag.task,
                      status: s,
                      targetStory: drag.storyId === story.id ? undefined : story,
                    });
                  }
                  endDrag();
                }}
                className={cn(
                  "box-border flex h-full min-h-16 flex-col gap-1.5 rounded-md p-1.5 transition-colors",
                  isOver ? "bg-brand/10 ring-2 ring-inset ring-brand" : canDrop ? "bg-brand/5" : "bg-surface-muted",
                )}
              >
                {cardsIn(tasks, s).map((t) => (
                  <TaskCard
                    key={t.id}
                    task={t}
                    assignee={assigneeOf(t, assignees)}
                    dragging={drag?.task.id === t.id}
                    selected={selectedId === t.id}
                    onSelect={() => setSelectedId(t.id)}
                    onDragStart={() => setDrag({ task: t, storyId: story.id })}
                    onDragEnd={endDrag}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex h-full text-sm text-fg">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title="カンバン"
          meta={`進行中のストーリー ${visibleProjects.reduce((n, p) => n + (lanesByProject.get(p.id)?.length ?? 0), 0)} 件`}
        />
        <Toolbar className="max-md:border-b-0">
          {projectSelect}
          <div className={cn("flex items-center gap-1.5", effectiveFilter !== FILTER_ALL && "[&_button]:border-brand")}>
            <span className="text-xs text-fg-muted">担当者</span>
            <Select
              value={effectiveFilter}
              onChange={changeAssigneeFilter}
              options={assigneeFilterOptions}
              aria-label="担当者"
              className="w-44"
            />
          </div>
          <Switch checked={showClosed} onChange={toggleShowClosed} label="クローズしたタスクも表示" />
        </Toolbar>
        {isMobile && (
          // Kept outside the toolbar: the toolbar is folded on the phone, but this is how the phone board is read.
          <div className="shrink-0 border-b border-border px-4 pb-3">
            <SegmentedControl<Status>
              value={effectiveMobileStatus}
              onChange={changeMobileStatus}
              label="表示するステータス"
              // ラベルと件数を2段にし、幅の狭い端末（320px）でクローズを足しても語の途中で折り返さない。
              options={mobileStatuses.map((s) => {
                const count = countIn(visibleLanes, s);
                return {
                  value: s,
                  label: `${STATUS_LABEL[s]} ${count}`,
                  icon: (
                    <span className="flex flex-col items-center leading-tight whitespace-nowrap">
                      <span>{STATUS_LABEL[s]}</span>
                      <span className="text-[11px] text-fg-muted">{count}</span>
                    </span>
                  ),
                };
              })}
              className="h-11 w-full [&>button]:h-[38px] [&>button]:w-auto [&>button]:flex-1 [&>button]:px-0 [&>button]:text-[11px]"
            />
          </div>
        )}

        <div
          ref={boardRef}
          onDragOver={(e) => updateAutoScroll(e.clientY)}
          onDrop={stopAutoScroll}
          className="box-border min-h-0 flex-1 overflow-auto px-6 py-4 max-md:px-4"
        >
          {visibleProjects.length === 0 ? (
            <div className="text-fg-muted">
              {projectFilter ? "プロジェクトが見つかりません。" : "プロジェクトがありません。"}
            </div>
          ) : (
            visibleProjects.map((p) => {
              const projectLanes = lanesByProject.get(p.id) ?? [];
              return (
                <section key={p.id} className="mb-7">
                  <h3 className="m-0 mb-2 text-sm font-medium">{p.name}</h3>
                  {projectLanes.length === 0 ? (
                    <div className="text-[13px] text-fg-muted">進行中のストーリーがありません。</div>
                  ) : isMobile ? (
                    <div className="rounded-md border border-border bg-surface">{projectLanes.map(renderMobileLane)}</div>
                  ) : (
                    <div className="rounded-md border border-border bg-surface" style={{ minWidth: LABEL_W + BOARD_STATUSES.length * 220 }}>
                      <div className="flex border-b border-border">
                        <div
                          className="relative flex flex-none items-center px-3 py-2 text-xs font-medium text-fg-muted"
                          style={{ width: LABEL_W }}
                        >
                          ストーリー
                          <ResizeHandle onMouseDown={startResize} />
                        </div>
                        {BOARD_STATUSES.map((s) => (
                          <div
                            key={s}
                            className="flex min-w-0 flex-1 items-center gap-1.5 px-3 py-2 text-xs font-medium text-fg-muted"
                          >
                            <span className={cn("inline-block h-2 w-2 rounded-full", STATUS_DOT[s])} />
                            <span className="text-fg">{STATUS_LABEL[s]}</span>
                            {/* カードを隠していてもその status の件数を出す */}
                            <span>{countIn(projectLanes, s)}</span>
                          </div>
                        ))}
                      </div>
                      {projectLanes.map(renderLane)}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      </div>

      {selected && (
        <DetailPanel
          title={selected.task.title}
          node={selected.task}
          start={toDate(selected.task.start_date)}
          end={toDate(selected.task.due_date)}
          place={selectedIsStory ? undefined : { story: selected.lane.story.title }}
          storyLink={selectedIsStory ? `/stories/${selected.task.id}` : undefined}
          storyOptions={selectedIsStory ? undefined : storyOptions}
          currentStoryId={selected.task.parent_id}
          onPickStory={(storyId) => {
            const target = storySource?.stories.find((story) => story.id === storyId);
            if (target) setPendingMove({ task: selected.task, status: selected.task.status, targetStory: target });
          }}
          onClose={() => setSelectedId(null)}
          onEdit={(t) => setEditing(t)}
          // ストーリーの削除はカンバンからは出さない
          onDelete={
            selectedIsStory
              ? undefined
              : (t) => {
                  if (window.confirm(`タスク「${t.title}」を削除します。よろしいですか？`)) {
                    onDeleteTask(t.id);
                    setSelectedId(null);
                  }
                }
          }
          // ストーリーは進行中のレーンにしか出ないので「着手」は出ない。「完了」はカンバンから消えるため確認を通す。
          // タスクの「着手」「完了」も、コメントを書けるよう確認ダイアログを通す。
          onStart={selectedIsStory ? undefined : (t) => setPendingMove({ task: t, status: "in_progress" })}
          onComplete={(t) => setPendingMove({ task: t, status: "done" })}
          onChangeStatus={(t, status) => setPendingMove({ task: t, status })}
          commentsVersion={commentsVersion}
          assignees={selectedIsStory ? undefined : assignees}
          onChangeAssignee={(t, assigneeId) => onUpdateTask(t.id, { ...taskValues(t), ...assigneeFields(assigneeId) })}
        />
      )}

      {editing && (
        <TaskForm
          heading={editing.level === "story" ? "ストーリーを変更" : "タスクを変更"}
          noun={editing.level === "story" ? "ストーリー" : "タスク"}
          statuses={editing.level === "story" ? STORY_STATUSES : TASK_STATUSES}
          submitLabel="保存"
          initial={
            editing.level === "story"
              ? taskValues(editing)
              : {
                  ...taskValues(editing),
                  assignee_id: editing.assignee_id,
                  assignee_type: editing.assignee_type,
                  assignee_client_id: editing.assignee_client_id,
                }
          }
          assignees={editing.level === "story" ? undefined : assigneesForProject(assignees, editing.project_id)}
          attachTo={editing.level === "story" ? undefined : { projectId: editing.project_id, taskId: editing.id }}
          confirmMessage={
            editing.level === "story"
              ? (values) => closeStoryConfirm(editing.title, editing.status, values.status, laneOpenTasks(lanes, editing.id))
              : undefined
          }
          onSubmit={(values) => {
            onUpdateTask(editing.id, values);
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      {adding && (
        <TaskForm
          heading={`タスクを追加（${adding.title}）`}
          noun="タスク"
          statuses={TASK_STATUSES}
          submitLabel="追加"
          initial={{ title: "", status: "todo", start_date: null, due_date: null, description: null }}
          assignees={assigneesForProject(assignees, adding.project_id)}
          onSubmit={(values) => {
            onAddTask(adding, values);
            setAdding(null);
          }}
          onCancel={() => setAdding(null)}
        />
      )}

      {pendingMove && (
        <StatusChangeDialog
          message={moveMessage(pendingMove, openTaskCount(lanes, pendingMove))}
          confirmLabel={pendingMove.targetStory ? "移動する" : undefined}
          withComment={acceptsComment(pendingMove)}
          onConfirm={(comment) => {
            const done = pendingMove.targetStory
              ? onMoveTask(pendingMove.task.id, pendingMove.targetStory.id, pendingMove.status, comment)
              : onChangeStatus(pendingMove.task.id, pendingMove.status, comment);
            // 進行中以外にしたストーリーはカンバンから消えるので、パネルも閉じる
            if (!pendingMove.targetStory && pendingMove.task.level === "story" && pendingMove.status !== "in_progress") {
              setSelectedId(null);
            }
            if (comment.trim()) void Promise.resolve(done).then(() => setCommentsVersion((v) => v + 1));
            setPendingMove(null);
          }}
          onCancel={() => setPendingMove(null)}
        />
      )}
    </div>
  );
}

// コメント欄を出すのは、タスクを進行中・完了に変えるときだけ（ステータスが変わらない移動やストーリーには出さない）。
function acceptsComment({ task, status }: { task: Task; status: Status }): boolean {
  return task.level === "task" && status !== task.status && (status === "in_progress" || status === "done");
}

// ストーリーを完了・クローズにするときだけ、そのレーンの未完了のタスクを数える（それ以外は 0）。
function openTaskCount(lanes: KanbanLane[], { task, status, targetStory }: { task: Task; status: Status; targetStory?: Task }): number {
  if (targetStory || task.level !== "story" || !isFinished(status)) return 0;
  return laneOpenTasks(lanes, task.id);
}

function laneOpenTasks(lanes: KanbanLane[], storyId: string): number {
  return countOpenTasks(lanes.find((l) => l.story.id === storyId)?.tasks ?? []);
}

// 確認モーダルの文面。ステータスが変わらない移動ではその一文を省き、
// 進行中でないストーリーへ移すときはカンバンから消えることを添える。
// openTasks: ストーリーを完了・クローズにするときの、配下の未完了（完了・クローズ以外）のタスク数。
// クローズは配下のタスクもすべてクローズにする（DB のトリガ）。完了は配下を変えず、警告だけ出す。
function moveMessage(
  { task, status, targetStory }: { task: Task; status: Status; targetStory?: Task },
  openTasks = 0,
): string {
  if (!targetStory) {
    const warn =
      task.level === "story" && status !== "in_progress"
        ? `\nカンバンには進行中のストーリーだけが出るため、変更するとカンバンには出なくなります。`
        : "";
    const openWarn =
      task.level === "story" && status === "closed"
        ? `\n${closeStoryMessage(openTasks)}`
        : openTasks > 0
        ? `\n未完了のタスクが ${openTasks} 件残っています（タスクのステータスは変わりません）。`
        : "";
    return `「${task.title}」のステータスを『${STATUS_LABEL[status]}』に変更します。${warn}${openWarn}\nよろしいですか？`;
  }
  const head =
    status === task.status
      ? `「${task.title}」を\nストーリー「${targetStory.title}」へ移動します。`
      : `「${task.title}」を\nストーリー「${targetStory.title}」へ移動し、` +
        `ステータスを『${STATUS_LABEL[status]}』にします。`;
  const warn =
    targetStory.status === "in_progress"
      ? ""
      : `\n移動先は${STATUS_LABEL[targetStory.status]}のストーリーのため、移動するとカンバンには出なくなります。`;
  return `${head}${warn}\nよろしいですか？`;
}

// 上から ID / タイトル / 期限。ストーリー名はレーンの見出しにあるので出さない。
// mobile: ドラッグできないカード（タップで詳細を開くだけ）。ホバーのツールチップは出ないので、
// 担当者はアイコンの横に名前も出す（説明は詳細パネルで読む）。
function TaskCard({
  task,
  assignee,
  dragging,
  selected,
  onSelect,
  onDragStart,
  onDragEnd,
  mobile = false,
}: {
  task: Task;
  // null = 未割り当て（アイコンを出さない）
  assignee: AssigneeOption | null;
  dragging: boolean;
  selected: boolean;
  onSelect: () => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  mobile?: boolean;
}) {
  const closed = task.status === "closed";
  if (mobile) {
    return (
      <Card
        interactive
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect();
          }
        }}
        className={cn(
          "box-border min-h-16 px-3 py-2.5 text-fg",
          selected && "border-brand ring-2 ring-brand/30 hover:border-brand",
          closed && "opacity-60",
        )}
      >
        <div className="flex items-center gap-1.5 text-[11px] leading-relaxed text-fg-muted">
          <IdBadge id={task.id} />
        </div>
        <div className="mt-0.5 line-clamp-2 break-words text-sm">{task.title}</div>
        {(task.due_date || assignee) && (
          <div className="mt-1 flex items-center gap-2 text-[11px] text-fg-muted">
            {task.due_date && <span className="shrink-0">期限 {task.due_date}</span>}
            {assignee && (
              <span className="ml-auto min-w-0">
                <AssigneeLabel assignee={assignee} />
              </span>
            )}
          </div>
        )}
      </Card>
    );
  }
  return (
    <Card
      interactive
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onDragStart?.();
      }}
      onDragEnd={onDragEnd}
      onClick={onSelect}
      data-tooltip={task.description ?? task.title}
      className={cn(
        // 幅は列に合わせ、高さだけ最小を取って縦長に見せる
        "relative box-border min-h-20 px-2.5 py-2 text-fg",
        selected && "border-brand ring-2 ring-brand/30 hover:border-brand",
        dragging ? "opacity-40" : closed && "opacity-60",
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] leading-relaxed text-fg-muted">
        <IdBadge id={task.id} />
      </div>
      {/* レーンのストーリー名と同じ大きさ。2行まで出し、3行目からは「…」で省略する。 */}
      {/* 右下のアイコンに重ならないよう、担当者がいるときはタスク名と期限をアイコンの幅だけ右を空ける。 */}
      <div className={cn("mt-0.5 line-clamp-2 break-words text-xs", assignee && "pr-6")}>{task.title}</div>
      {/* 期限は ID より弱い補助として出す。 */}
      {task.due_date && (
        <div className={cn("mt-0.5 truncate text-[11px] text-fg-muted/80", assignee && "pr-6")}>期限 {task.due_date}</div>
      )}
      {assignee && <AssigneeAvatar assignee={assignee} />}
    </Card>
  );
}

// 担当者のアイコン（ヘッダーのユーザーアイコンと同じ形の小型版）。
// プロフィールの画像があれば画像、無ければ（読めなければ）表示名の頭文字を出す。
function AssigneeAvatar({ assignee }: { assignee: AssigneeOption }) {
  return (
    <span className="absolute right-2 bottom-2" data-tooltip={assignee.name}>
      <AssigneeIcon assignee={assignee} />
    </span>
  );
}

// 列幅を変えるつまみ。見出しと各レーンのストーリー列の右端に置く（サイドナビと同じ形）。
function ResizeHandle({ onMouseDown }: { onMouseDown: (e: MouseEvent) => void }) {
  return (
    <div
      onMouseDown={onMouseDown}
      data-tooltip="ドラッグで幅を変更"
      className="absolute inset-y-0 -right-[3px] z-5 w-[7px] cursor-col-resize select-none"
    />
  );
}

// 列の見出しの丸。STATUS_CLASS の bg は淡い色なので、枠線の色で塗る。
const STATUS_DOT: Record<Status, string> = {
  planning: "bg-status-planning-border",
  todo: "bg-status-todo-border",
  in_progress: "bg-status-in_progress-border",
  in_review: "bg-status-in_review-border",
  done: "bg-status-done-border",
  closed: "bg-status-closed-border",
};
