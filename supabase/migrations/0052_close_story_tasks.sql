-- task-branch: ストーリーのクローズに連動した配下のタスクのクローズ（DESIGN.md §3.2 tasks、§3.4）
--   ストーリーを closed にすると、配下のタスクを（未着手・進行中・レビュー中・完了のどれでも）すべて closed にする。
--   - 入口（詳細パネル・変更フォーム・バックログ・MCP の update_story）ごとに書くと漏れるため、トリガで行う
--   - ストーリーを closed から戻しても、タスクは戻さない
--   - completed_at / closed_at は touch_updated_at()（0008）、操作履歴は record_task_status_changed() が今までどおり入れる
--   関数とトリガを足すだけなので、適用前の画面・MCP とも互換。
--   最後の補完で変えたタスクは、元のステータスに戻せない。

-- ---------------------------------------------------------------------------
-- tasks after update of status（story が closed になったときだけ）→ 配下のタスクを closed にする
--   security invoker（既定）。ストーリーとタスクは同じプロジェクトなので tasks_owner の RLS のままで更新できる。
--   タスクの更新でもこのトリガは呼ばれるが、when の level = 'story' で止まる。
-- ---------------------------------------------------------------------------
create or replace function close_story_tasks() returns trigger as $$
begin
  update tasks
     set status = 'closed'
   where parent_id = new.id
     and level = 'task'
     and status <> 'closed';
  return new;
end;
$$ language plpgsql set search_path = public;

revoke execute on function close_story_tasks() from public, anon, authenticated;

drop trigger if exists trg_tasks_close_children on tasks;
create trigger trg_tasks_close_children after update of status on tasks
  for each row
  when (new.level = 'story' and new.status = 'closed' and old.status <> 'closed')
  execute function close_story_tasks();

-- ---------------------------------------------------------------------------
-- 過去分の補完: クローズ済みのストーリーの配下に残っているタスクを closed にする（全プロジェクト）。
--   closed_at は適用した日時、操作履歴の操作者の id は null になる。2回流しても結果は変わらない。
-- ---------------------------------------------------------------------------
update tasks t
   set status = 'closed'
  from tasks s
 where s.id = t.parent_id
   and s.level = 'story'
   and s.status = 'closed'
   and t.level = 'task'
   and t.status <> 'closed';
