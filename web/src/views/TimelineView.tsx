import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getTaskNode, listBacklogStories, listProjectEvents, TIMELINE_PAGE_SIZE, updateTaskStatus } from "../lib/api";
import type { Assignees, BacklogStory, Status, Task, TaskEvent } from "../lib/types";
import { DetailPanel } from "../components/DetailPanel";
import { TimelinePost } from "../components/TimelinePost";
import { PageHeader } from "../components/ui/PageHeader";
import { Select } from "../components/ui/Select";
import { Toolbar } from "../components/ui/Toolbar";

const ALL_STORIES = "all";

// Events of one project as a single-column feed, newest first. Read 50 at a time: when the end of
// the feed scrolls into view, the oldest occurred_at shown is passed as the next cursor.
// The project is picked in the global header or the toolbar's picker (/timeline?project=).
export function TimelineView({
  projectId,
  projectName,
  projectSelect,
  assignees,
}: {
  projectId: string;
  projectName: string;
  projectSelect?: ReactNode;
  assignees: Assignees;
}) {
  const [events, setEvents] = useState<TaskEvent[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stories, setStories] = useState<BacklogStory[]>([]);

  // The only filter is the story, kept in the URL as ?story=<id>. The RPC still takes actor / types
  // (for MCP), but the screen does not offer them, so old ?actor= / ?types= links are ignored.
  const [searchParams, setSearchParams] = useSearchParams();
  const story = searchParams.get("story");

  // The open story / task lives in ?task= so a reload keeps the panel. Saving a change re-reads the
  // feed from the top (reloadKey) and the panel's own node.
  const selectedId = searchParams.get("task");
  const [node, setNode] = useState<Task | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const select = (id: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set("task", id);
    else next.delete("task");
    setSearchParams(next);
  };
  // A document's post opens the document; a story's / task's opens the panel.
  const navigate = useNavigate();
  const openTarget = (e: TaskEvent) => {
    if (e.document_id) navigate(`/documents/${e.document_id}`);
    else if (e.task_id) select(e.task_id);
  };

  const updateFilter = (patch: { story?: string | null }) => {
    const next = new URLSearchParams(searchParams);
    if ("story" in patch) {
      if (patch.story) next.set("story", patch.story);
      else next.delete("story");
    }
    setSearchParams(next);
  };

  useEffect(() => {
    let cancelled = false;
    listBacklogStories(projectId)
      .then((rows) => !cancelled && setStories(rows))
      .catch(() => !cancelled && setStories([]));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    setEvents(null);
    setError(null);
    listProjectEvents(projectId, null, { story })
      .then((rows) => {
        if (cancelled) return;
        setEvents(rows);
        setHasMore(rows.length >= TIMELINE_PAGE_SIZE);
      })
      .catch((e) => !cancelled && setError(String(e.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, [projectId, story, reloadKey]);

  useEffect(() => {
    if (!selectedId) {
      setNode(null);
      return;
    }
    let cancelled = false;
    getTaskNode(selectedId)
      .then((row) => !cancelled && setNode(row))
      .catch((e) => !cancelled && setError(String(e.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, [selectedId, reloadKey]);

  const changeStatus = async (t: Task, status: Status) => {
    try {
      await updateTaskStatus(t.id, status);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };
  const placeStory = node?.level === "task" ? events?.find((e) => e.task_id === node.id)?.story_title ?? null : null;

  const loadMore = useCallback(async () => {
    if (!events?.length) return;
    setLoadingMore(true);
    try {
      const rows = await listProjectEvents(projectId, events[events.length - 1].occurred_at, { story });
      setEvents((prev) => [...(prev ?? []), ...rows]);
      setHasMore(rows.length >= TIMELINE_PAGE_SIZE);
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setHasMore(false); // stop the observer from retrying in a loop
    } finally {
      setLoadingMore(false);
    }
  }, [events, projectId, story]);

  // Infinite scroll: read the next page when the sentinel after the last post comes into view
  // (a little early, so the feed keeps going while scrolling).
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loadingMore) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: "200px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMore]);

  return (
    <div className="flex h-full">
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <PageHeader title="タイムライン" meta={events && `${events.length} 件${hasMore ? "（続きあり）" : ""}`} />
      <Toolbar>
        {projectSelect}
        <Select
          className="w-56 max-md:w-full"
          aria-label="ストーリーで絞り込む"
          value={story ?? ALL_STORIES}
          onChange={(v) => updateFilter({ story: v === ALL_STORIES ? null : v })}
          options={[
            { value: ALL_STORIES, label: "すべてのストーリー" },
            ...stories.map((s) => ({ value: s.id, label: s.title })),
          ]}
        />
      </Toolbar>

      {/* On phones the feed runs edge to edge (no side padding, no rounded frame), like a phone SNS feed. */}
      <div className="min-h-0 flex-1 overflow-auto md:px-6 md:py-4">
        <div className="max-w-[960px]">
          {error && <div className="mb-3 text-[13px] text-danger-fg max-md:mb-0 max-md:px-4 max-md:py-3">{error}</div>}
          {!events ? (
            !error && <div className="text-[13px] text-fg-muted max-md:px-4 max-md:py-3">読み込み中…</div>
          ) : events.length === 0 ? (
            <div className="text-[13px] text-fg-muted max-md:px-4 max-md:py-3">まだ操作の履歴がありません。</div>
          ) : (
            <>
              <ul className="m-0 list-none overflow-hidden rounded-md border border-b-0 border-border bg-surface p-0 max-md:rounded-none max-md:border-x-0 max-md:border-t-0">
                {events.map((e) => (
                  <TimelinePost key={e.id} event={e} projectName={projectName} assignees={assignees} selected={e.task_id !== null && e.task_id === selectedId} onSelect={openTarget} />
                ))}
              </ul>
              <div ref={sentinel} aria-hidden="true" className="h-px" />
              {loadingMore && <div className="py-3 text-center text-[13px] text-fg-muted">読み込み中…</div>}
            </>
          )}
        </div>
      </div>
    </div>
    {selectedId && node && (
      <DetailPanel
        title={node.title}
        node={node}
        start={node.start_date ? new Date(`${node.start_date}T00:00:00`) : null}
        end={node.due_date ? new Date(`${node.due_date}T00:00:00`) : null}
        place={node.level === "task" ? { story: placeStory } : undefined}
        storyLink={node.level === "story" ? `/stories/${node.id}` : undefined}
        onClose={() => select(null)}
        closeOnBack={false}
        onStart={node.level === "task" ? (t) => changeStatus(t, "in_progress") : undefined}
        onComplete={(t) => changeStatus(t, "done")}
        onChangeStatus={changeStatus}
        commentsVersion={reloadKey}
        assignees={node.level === "task" ? assignees : undefined}
      />
    )}
    </div>
  );
}
