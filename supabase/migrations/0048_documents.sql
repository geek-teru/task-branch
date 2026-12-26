-- task-branch: ドキュメント（DESIGN.md §3.2 documents / document_revisions、§3.5）
--   運用手順や設計資料を Markdown で持つ。プロジェクトの中で、ページの下にページを置く親子の階層にする。
--   - 触れるのは can_access_project(project_id)（0044）の人と、その人の AI。削除は人だけ（AI は不可）
--   - 親を消すと子孫と履歴も消える（on delete cascade）
--   - title / body の保存ごとに document_revisions に1版残す（最新版も含む）。書くのはトリガだけ
--   - ゲストの上限に documents: 50 を足す
--   新しいテーブルと関数の差し替えだけなので、適用前の画面・MCP とも互換。

-- ---------------------------------------------------------------------------
-- documents
-- ---------------------------------------------------------------------------
create table if not exists documents (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references projects(id) on delete cascade,
  parent_id       uuid references documents(id) on delete cascade,
  title           text not null
    constraint documents_title_check check (title ~ '\S' and char_length(title) <= 200),
  body            text not null default '',
  sort_order      int  not null default 0,
  created_by      uuid default current_actor_id(),
  created_by_type text not null default current_actor_type() check (created_by_type in ('human', 'ai')),
  updated_by      uuid default current_actor_id(),
  updated_by_type text not null default current_actor_type() check (updated_by_type in ('human', 'ai')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table documents is 'プロジェクトのドキュメント（Markdown）。parent_id で親子の階層を作る';
comment on column documents.parent_id is '親のドキュメント（同じプロジェクト）。null は最上位';
comment on column documents.created_by is '作った人（AI のときも持ち主の人の uid）。人か AI かは created_by_type';
comment on column documents.updated_by is '最後に更新した人（AI のときも持ち主の人の uid）。人か AI かは updated_by_type';

create index if not exists idx_documents_project_parent on documents(project_id, parent_id, sort_order);
create index if not exists idx_documents_parent on documents(parent_id);

-- ---------------------------------------------------------------------------
-- 作成者・更新者・日時。クライアントが渡した値は使わず、JWT から入れる。project_id の付け替えも止める
-- ---------------------------------------------------------------------------
create or replace function stamp_document() returns trigger as $$
begin
  if tg_op = 'INSERT' then
    new.created_by      := current_actor_id();
    new.created_by_type := current_actor_type();
  else
    if new.project_id is distinct from old.project_id then
      raise exception using errcode = 'P0001', message = 'document_project_immutable',
        detail = 'ドキュメントは別のプロジェクトへ移せません';
    end if;
    new.created_by      := old.created_by;
    new.created_by_type := old.created_by_type;
    new.created_at      := old.created_at;
    new.updated_at      := now();
  end if;
  new.updated_by      := current_actor_id();
  new.updated_by_type := current_actor_type();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_documents_stamp on documents;
create trigger trg_documents_stamp before insert or update on documents
  for each row execute function stamp_document();

-- ---------------------------------------------------------------------------
-- 親は同じプロジェクトのドキュメントだけ。自分自身と自分の子孫は親にできない（循環の防止）
--   documents は RLS の下で読むので、見えない親も「見つからない」になる。
--   移動どうしが並行すると互いの変更が見えず循環ができるため、移動はプロジェクトごとに直列にする。
-- ---------------------------------------------------------------------------
create or replace function check_document_parent() returns trigger as $$
begin
  if new.parent_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.parent_id is not distinct from old.parent_id then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    perform pg_advisory_xact_lock(hashtextextended('documents:' || new.project_id::text, 0));
  end if;

  if new.parent_id = new.id then
    raise exception using errcode = 'P0001', message = 'document_parent_cycle',
      detail = '自分自身や配下のドキュメントを親にはできません';
  end if;
  if not exists (
    select 1 from documents d where d.id = new.parent_id and d.project_id = new.project_id
  ) then
    raise exception using errcode = 'P0001', message = 'document_parent_invalid',
      detail = '親は同じプロジェクトのドキュメントにしてください';
  end if;

  -- 新しい親から上へたどって自分に着いたら循環になる（子孫がいない insert では起きない）
  if tg_op = 'UPDATE' and exists (
    with recursive ancestors as (
      select d.id, d.parent_id from documents d where d.id = new.parent_id
      union
      select d.id, d.parent_id from documents d join ancestors a on d.id = a.parent_id
    )
    select 1 from ancestors where id = new.id
  ) then
    raise exception using errcode = 'P0001', message = 'document_parent_cycle',
      detail = '自分自身や配下のドキュメントを親にはできません';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_documents_parent on documents;
create trigger trg_documents_parent before insert or update on documents
  for each row execute function check_document_parent();

-- ---------------------------------------------------------------------------
-- document_revisions: 更新履歴。書くのはトリガだけなので insert / update / delete のポリシーは作らない
-- ---------------------------------------------------------------------------
create table if not exists document_revisions (
  id             uuid primary key default gen_random_uuid(),
  document_id    uuid not null references documents(id) on delete cascade,
  version        int  not null,
  title          text not null,
  body           text not null,
  edited_by_type text not null check (edited_by_type in ('human', 'ai')),
  edited_by_id   uuid,
  created_at     timestamptz not null default now(),
  unique (document_id, version)
);

comment on table document_revisions is 'documents の title / body の更新履歴（最新版も含む）。トリガだけが書く';

create or replace function save_document_revision() returns trigger as $$
begin
  if tg_op = 'UPDATE'
     and new.title is not distinct from old.title
     and new.body  is not distinct from old.body then
    return new;
  end if;
  insert into document_revisions (document_id, version, title, body, edited_by_type, edited_by_id)
  values (
    new.id,
    coalesce((select max(version) from document_revisions where document_id = new.id), 0) + 1,
    new.title,
    new.body,
    new.updated_by_type,
    new.updated_by
  );
  return new;
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function save_document_revision() from public, anon, authenticated;

drop trigger if exists trg_documents_revision on documents;
create trigger trg_documents_revision after insert or update on documents
  for each row execute function save_document_revision();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table documents enable row level security;
alter table document_revisions enable row level security;

drop policy if exists documents_select on documents;
create policy documents_select on documents
  for select to authenticated
  using (can_access_project(project_id));

drop policy if exists documents_insert on documents;
create policy documents_insert on documents
  for insert to authenticated
  with check (can_access_project(project_id));

drop policy if exists documents_update on documents;
create policy documents_update on documents
  for update to authenticated
  using      (can_access_project(project_id))
  with check (can_access_project(project_id));

drop policy if exists documents_delete on documents;
create policy documents_delete on documents
  for delete to authenticated
  using (current_actor_type() = 'human' and can_access_project(project_id));

drop policy if exists document_revisions_select on document_revisions;
create policy document_revisions_select on document_revisions
  for select to authenticated
  using (exists (
    select 1 from documents d
     where d.id = document_revisions.document_id
       and can_access_project(d.project_id)
  ));

-- ---------------------------------------------------------------------------
-- ゲストの件数上限（0031）に documents: 50 を足す。ほかの種類の値と数え方は 0031 と同じ
--   拒否の detail は '<projects|stories|tasks|comments|documents>:<上限>'
-- ---------------------------------------------------------------------------
create or replace function guest_limit(kind text) returns int as $$
  select case kind
    when 'projects'  then 2
    when 'stories'   then 20
    when 'tasks'     then 100
    when 'comments'  then 200
    when 'documents' then 50
  end;
$$ language sql immutable;

create or replace function enforce_guest_limit() returns trigger as $$
declare
  owner uuid;
  kind  text;
  cnt   int;
begin
  if tg_table_name = 'projects' then
    owner := new.owner_id;
    kind  := 'projects';
  elsif tg_table_name = 'tasks' then
    select p.owner_id into owner from projects p where p.id = new.project_id;
    kind := case when new.level = 'story' then 'stories' else 'tasks' end;
  elsif tg_table_name = 'documents' then
    select p.owner_id into owner from projects p where p.id = new.project_id;
    kind := 'documents';
  else -- task_comments
    select p.owner_id into owner
      from tasks t join projects p on p.id = t.project_id
     where t.id = new.task_id;
    kind := 'comments';
  end if;

  if owner is null or not is_guest_owner(owner) then
    return new;
  end if;

  if kind = 'projects' then
    select count(*) into cnt from projects where owner_id = owner;
  elsif kind = 'stories' then
    select count(*) into cnt from tasks t join projects p on p.id = t.project_id
     where p.owner_id = owner and t.level = 'story';
  elsif kind = 'tasks' then
    select count(*) into cnt from tasks t join projects p on p.id = t.project_id
     where p.owner_id = owner and t.level <> 'story';
  elsif kind = 'documents' then
    select count(*) into cnt from documents d join projects p on p.id = d.project_id
     where p.owner_id = owner;
  else
    select count(*) into cnt from task_comments c
      join tasks t on t.id = c.task_id join projects p on p.id = t.project_id
     where p.owner_id = owner;
  end if;

  if cnt >= guest_limit(kind) then
    raise exception using errcode = 'P0001',
      message = 'guest_limit_exceeded',
      detail  = kind || ':' || guest_limit(kind);
  end if;
  return new;
end;
$$ language plpgsql security definer set search_path = public, auth;

drop trigger if exists trg_guest_limit_documents on documents;
create trigger trg_guest_limit_documents before insert on documents
  for each row execute function enforce_guest_limit();
