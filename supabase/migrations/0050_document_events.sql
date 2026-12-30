-- task-branch: ドキュメントの作成・更新を操作履歴に記録する（DESIGN.md §3.2 task_events / §4.2）
--   - task_events に document_id を足し、task_id を null 可にする。どちらか一方だけを必ず入れる（0049 と同じやり方）
--   - document_revisions への insert を起点に、版 1 を created、版 2 以降を updated として1行記録する。
--     並べ替え・親の移動では版が増えないので記録されない
--   - 過去分は document_revisions から補完する
--   - ドキュメントを消すと履歴も消える（on delete cascade）
--   - RLS は project_id で判定しているので変えない
--   list_project_events は include_documents = true のときだけドキュメントのイベントを返し、
--   project_activity_counts は列を末尾に足すだけなので、適用前の画面ともそのまま動く。

-- ---------------------------------------------------------------------------
-- task_events: 対象はタスク・ストーリー（task_id）かドキュメント（document_id）
-- ---------------------------------------------------------------------------
alter table task_events
  add column if not exists document_id uuid references documents(id) on delete cascade;
alter table task_events alter column task_id drop not null;

alter table task_events
  drop constraint if exists task_events_target,
  add constraint task_events_target
    check (num_nonnulls(task_id, document_id) = 1);

alter table task_events
  drop constraint if exists task_events_level_check,
  add constraint task_events_level_check
    check (level in ('story', 'task', 'document'));

alter table task_events
  drop constraint if exists task_events_document_level,
  add constraint task_events_document_level
    check ((level = 'document') = (document_id is not null));

alter table task_events
  drop constraint if exists task_events_event_type_check,
  add constraint task_events_event_type_check
    check (event_type in
      ('created', 'status_changed', 'activated', 'deactivated', 'commented', 'context_updated', 'moved',
       'updated'));

create index if not exists idx_task_events_document on task_events(document_id, occurred_at desc);

comment on column task_events.task_id is '対象のストーリー・タスク。document_id とどちらか一方だけを入れる';
comment on column task_events.document_id is '対象のドキュメント。task_id とどちらか一方だけを入れる';

-- ---------------------------------------------------------------------------
-- document_revisions after insert → created（版 1）/ updated（版 2 以降）
--   操作者と日時は版の値。actor_client_id は列の既定値（JWT の client_id）で入る。
-- ---------------------------------------------------------------------------
create or replace function record_document_event() returns trigger as $$
begin
  insert into task_events (project_id, document_id, level, event_type, actor_type, actor_id, occurred_at)
  select d.project_id, d.id, 'document',
         case when new.version = 1 then 'created' else 'updated' end,
         new.edited_by_type, new.edited_by_id, new.created_at
    from documents d
   where d.id = new.document_id;
  return new;
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function record_document_event() from public, anon, authenticated;

drop trigger if exists trg_document_revisions_event on document_revisions;
create trigger trg_document_revisions_event after insert on document_revisions
  for each row execute function record_document_event();

-- ---------------------------------------------------------------------------
-- 過去分の補完。同じドキュメント・同じ日時の記録があれば入れない（何度流しても二重にならない）。
--   どのエージェントの操作かは版に残っていないので、actor_client_id は明示的に null にする。
-- ---------------------------------------------------------------------------
insert into task_events (project_id, document_id, level, event_type, actor_type, actor_id, actor_client_id, occurred_at)
select d.project_id, d.id, 'document',
       case when r.version = 1 then 'created' else 'updated' end,
       r.edited_by_type, r.edited_by_id, null, r.created_at
  from document_revisions r
  join documents d on d.id = r.document_id
 where not exists (
   select 1 from task_events e
    where e.document_id = r.document_id and e.occurred_at = r.created_at
 );

-- ---------------------------------------------------------------------------
-- list_project_events
--   引数を足すので、旧シグネチャを消してから作る（残すとオーバーロードになり、PostgREST が呼び分けられない）。
--   execute は既定の権限のまま（今までも個別の grant / revoke はしていない）。security invoker。
--   include_documents が true のときだけドキュメントのイベントを返す。story で絞ったときは返さない。
--   document_id / document_title（今のタイトル）を足す。タスク・ストーリーのイベントでは null。
-- ---------------------------------------------------------------------------
drop function if exists list_project_events(uuid, timestamptz, uuid, text[], int, text);

create or replace function list_project_events(
  project  uuid,
  before   timestamptz default null,
  story    uuid default null,
  types    text[] default null,
  max_rows int default 50,
  actor    text default null,
  include_documents boolean default false
) returns jsonb as $$
begin
  if actor is not null and actor not in ('human', 'ai') then
    raise exception 'actor は human か ai を指定してください: %', actor;
  end if;

  return (
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.occurred_at desc, r.id desc), '[]'::jsonb)
      from (
        select e.id,
               e.occurred_at,
               e.event_type,
               e.level,
               e.task_id,
               t.title                          as task_title,
               s.id                             as story_id,
               s.title                          as story_title,
               e.document_id,
               d.title                          as document_title,
               e.from_status,
               e.to_status,
               e.from_story_id,
               fs.title                         as from_story_title,
               e.to_story_id,
               ts.title                         as to_story_title,
               e.actor_type,
               e.actor_id,
               e.actor_client_id,
               left(c.body, 80)                 as comment_excerpt,
               c.body                           as comment_body
          from task_events e
          left join tasks t on t.id = e.task_id
          left join tasks s on s.id = case when t.level = 'story' then t.id else t.parent_id end
          left join documents d on d.id = e.document_id
          left join tasks fs on fs.id = e.from_story_id
          left join tasks ts on ts.id = e.to_story_id
          left join task_comments c on c.id = e.comment_id
         where e.project_id = project
           and (e.document_id is null or coalesce(include_documents, false))
           and (before is null or e.occurred_at < before)
           and (story is null or t.id = story or t.parent_id = story
                or e.from_story_id = story or e.to_story_id = story)
           and (types is null or e.event_type = any(types))
           and (actor is null or e.actor_type = actor)
         order by e.occurred_at desc, e.id desc
         limit greatest(coalesce(max_rows, 50), 0)
      ) r
  );
end;
$$ language plpgsql stable;

-- ---------------------------------------------------------------------------
-- project_activity_counts
--   返り値の末尾に documents_created を足す。返り値の型が変わるので、消してから作る（権限は既定のまま）。
--   既存の3列の数え方は 0033 と同じ。
-- ---------------------------------------------------------------------------
drop function if exists project_activity_counts(uuid, text, date, date);

create or replace function project_activity_counts(
  project   uuid,
  bucket    text,
  from_date date,
  to_date   date
) returns table (
  bucket_start      date,
  stories_created   bigint,
  tasks_created     bigint,
  tasks_done        bigint,
  documents_created bigint
) as $$
begin
  if bucket not in ('day', 'week') then
    raise exception 'bucket は day か week を指定してください: %', bucket;
  end if;

  return query
  with series as (
    select d::date as b
      from generate_series(date_trunc(bucket, from_date::timestamp),
                           date_trunc(bucket, to_date::timestamp),
                           ('1 ' || bucket)::interval) d
  ),
  ev as (
    select date_trunc(bucket, e.occurred_at at time zone 'Asia/Tokyo')::date as b,
           e.event_type, e.level, e.to_status
      from task_events e
     where (project is null or e.project_id = project)
       and (e.occurred_at at time zone 'Asia/Tokyo')::date between from_date and to_date
  )
  select s.b,
         count(*) filter (where ev.event_type = 'created' and ev.level = 'story'),
         count(*) filter (where ev.event_type = 'created' and ev.level = 'task'),
         count(*) filter (where ev.event_type = 'status_changed' and ev.to_status = 'done' and ev.level = 'task'),
         count(*) filter (where ev.event_type = 'created' and ev.level = 'document')
    from series s
    left join ev on ev.b = s.b
   group by s.b
   order by s.b;
end;
$$ language plpgsql stable;
