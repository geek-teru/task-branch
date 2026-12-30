-- task-branch: ドキュメントへのコメント（DESIGN.md §3.2 document_comments、§3.5、§4.2）
--   段落・見出し・箇条書きの1項目などを選んで付けるコメントと、その返信（1段だけ）を持つ。
--   - 場所は、対象の箇所の元の Markdown（anchor_quote）と開始行（anchor_line）で持ち、本文には目印を書き込まない
--   - 読む・投稿するのは can_access_project(project_id)（0044）の人と、その人の AI。本文の編集・削除は書いた本人だけ
--   - 解決・再開は読める人なら誰でもできる。列の直接更新ではなく set_document_comment_resolved() だけで行う
--   - ゲストの上限は comments: 200 に含め、task_comments と合わせて数える
--   - documents の行は変えない（documents.updated_at は編集の競合検知に使っているため）
--   新しいテーブルと関数の差し替えだけなので、適用前の画面・MCP とも互換。

-- ---------------------------------------------------------------------------
-- document_comments
-- ---------------------------------------------------------------------------
create table if not exists document_comments (
  id               uuid primary key default gen_random_uuid(),
  document_id      uuid not null references documents(id) on delete cascade,
  parent_id        uuid references document_comments(id) on delete cascade,
  body             text not null
    constraint document_comments_body_check check (body ~ '\S'),
  anchor_quote     text
    constraint document_comments_anchor_quote_check check (char_length(anchor_quote) <= 10000),
  anchor_line      int
    constraint document_comments_anchor_line_check check (anchor_line >= 1),
  author_type      text not null default current_actor_type() check (author_type in ('human', 'ai')),
  author_id        uuid default current_actor_id(),
  author_client_id text default current_actor_client_id(),
  resolved_at      timestamptz,
  resolved_by      uuid,
  resolved_by_type text check (resolved_by_type in ('human', 'ai')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint document_comments_author_client_is_ai
    check (author_client_id is null or author_type = 'ai'),
  -- 最初のコメントは場所を必ず持つ。返信は場所も解決も持たない（最初のコメントのものを使う）
  constraint document_comments_thread check (
    case when parent_id is null
      then num_nulls(anchor_quote, anchor_line) = 0
      else num_nonnulls(anchor_quote, anchor_line, resolved_at, resolved_by, resolved_by_type) = 0
    end
  ),
  constraint document_comments_resolved check (
    (resolved_at is null) = (resolved_by_type is null)
    and (resolved_by is null or resolved_at is not null)
  )
);

comment on table document_comments is 'ドキュメントの箇所へのコメントと返信。解決・再開は set_document_comment_resolved() で行う';
comment on column document_comments.parent_id is '返信先の最初のコメント（同じドキュメント）。null は最初のコメント';
comment on column document_comments.anchor_quote is '対象の箇所の元の Markdown（付けたときの引用）。返信は null';
comment on column document_comments.anchor_line is '付けたときの開始行（1 始まり）。返信は null';
comment on column document_comments.author_client_id is 'AI の投稿のとき、投稿したエージェント（OAuth の client_id）。人の投稿は null';
comment on column document_comments.resolved_at is '解決した日時。null は未解決';
comment on column document_comments.resolved_by is '解決した人（AI のときも持ち主の人の uid）。人か AI かは resolved_by_type';

create index if not exists idx_document_comments_document on document_comments(document_id, created_at);
create index if not exists idx_document_comments_parent on document_comments(parent_id);

-- ---------------------------------------------------------------------------
-- 投稿者・日時・解決の値は、クライアントが渡しても使わない。更新で変えられるのは本文と解決だけ
--   返信先は同じドキュメントの最初のコメントだけ（返信への返信は不可）。RLS の下で読むので、見えない返信先も拒否になる。
-- ---------------------------------------------------------------------------
create or replace function stamp_document_comment() returns trigger as $$
begin
  if tg_op = 'INSERT' then
    new.author_type      := current_actor_type();
    new.author_id        := current_actor_id();
    new.author_client_id := current_actor_client_id();
    new.resolved_at      := null;
    new.resolved_by      := null;
    new.resolved_by_type := null;
    new.created_at       := now();
    new.updated_at       := new.created_at;
    if new.parent_id is not null and not exists (
      select 1 from document_comments c
       where c.id = new.parent_id
         and c.document_id = new.document_id
         and c.parent_id is null
    ) then
      raise exception using errcode = 'P0001', message = 'document_comment_parent_invalid',
        detail = '返信先は同じドキュメントの最初のコメントにしてください';
    end if;
    return new;
  end if;

  new.id               := old.id;
  new.document_id      := old.document_id;
  new.parent_id        := old.parent_id;
  new.anchor_quote     := old.anchor_quote;
  new.anchor_line      := old.anchor_line;
  new.author_type      := old.author_type;
  new.author_id        := old.author_id;
  new.author_client_id := old.author_client_id;
  new.created_at       := old.created_at;
  -- 解決・再開では変えない（「編集済み」の判定に使うため）
  new.updated_at       := case when new.body is distinct from old.body then now() else old.updated_at end;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_document_comments_stamp on document_comments;
create trigger trg_document_comments_stamp before insert or update on document_comments
  for each row execute function stamp_document_comment();

-- ---------------------------------------------------------------------------
-- RLS と権限
-- ---------------------------------------------------------------------------
alter table document_comments enable row level security;

drop policy if exists document_comments_select on document_comments;
create policy document_comments_select on document_comments
  for select to authenticated
  using (exists (
    select 1 from documents d
     where d.id = document_comments.document_id
       and can_access_project(d.project_id)
  ));

drop policy if exists document_comments_insert on document_comments;
create policy document_comments_insert on document_comments
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and author_type = current_actor_type()
    and exists (
      select 1 from documents d
       where d.id = document_comments.document_id
         and can_access_project(d.project_id)
    )
  );

drop policy if exists document_comments_update on document_comments;
create policy document_comments_update on document_comments
  for update to authenticated
  using      (author_id = auth.uid() and author_type = current_actor_type())
  with check (author_id = auth.uid() and author_type = current_actor_type());

drop policy if exists document_comments_delete on document_comments;
create policy document_comments_delete on document_comments
  for delete to authenticated
  using (author_id = auth.uid() and author_type = current_actor_type());

-- 直接更新できる列は本文だけ（resolved_* は下の関数だけが書く）
revoke all on document_comments from anon;
revoke update, truncate on document_comments from authenticated;
grant select, insert, delete on document_comments to authenticated;
grant update (body) on document_comments to authenticated;

-- ---------------------------------------------------------------------------
-- set_document_comment_resolved(comment_id, resolved): 最初のコメントを解決・再開し、更新後の行を返す
--   書いた本人以外も操作できるように security definer にし、権限は can_access_project で確かめる。
--   見えないコメントは、存在しないものと同じエラーにする。すでにその状態なら何も変えない（解決した人と日時を保つ）。
-- ---------------------------------------------------------------------------
create or replace function set_document_comment_resolved(comment_id uuid, resolved boolean)
returns document_comments as $$
declare
  c document_comments;
begin
  if resolved is null then
    raise exception using errcode = 'P0001', message = 'document_comment_resolved_required',
      detail = 'resolved は true か false を指定してください';
  end if;

  select dc.* into c
    from document_comments dc
    join documents d on d.id = dc.document_id
   where dc.id = comment_id
     and can_access_project(d.project_id)
     for update of dc;
  if not found then
    raise exception using errcode = 'P0001', message = 'document_comment_not_found',
      detail = 'コメントが見つかりません';
  end if;
  if c.parent_id is not null then
    raise exception using errcode = 'P0001', message = 'document_comment_not_root',
      detail = '解決できるのは最初のコメントだけです';
  end if;
  if resolved = (c.resolved_at is not null) then
    return c;
  end if;

  update document_comments dc
     set resolved_at      = case when resolved then now() end,
         resolved_by      = case when resolved then current_actor_id() end,
         resolved_by_type = case when resolved then current_actor_type() end
   where dc.id = c.id
  returning dc.* into c;
  return c;
end;
$$ language plpgsql security definer set search_path = public;

revoke execute on function set_document_comment_resolved(uuid, boolean) from public, anon;
grant execute on function set_document_comment_resolved(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- ゲストの件数上限: comments（200）を task_comments と document_comments の合計にする
--   ほかの種類の値と数え方、エラーの形は 0048 と同じ。
-- ---------------------------------------------------------------------------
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
  elsif tg_table_name = 'document_comments' then
    select p.owner_id into owner
      from documents d join projects p on p.id = d.project_id
     where d.id = new.document_id;
    kind := 'comments';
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
    select (select count(*) from task_comments c
              join tasks t on t.id = c.task_id join projects p on p.id = t.project_id
             where p.owner_id = owner)
         + (select count(*) from document_comments c
              join documents d on d.id = c.document_id join projects p on p.id = d.project_id
             where p.owner_id = owner)
      into cnt;
  end if;

  if cnt >= guest_limit(kind) then
    raise exception using errcode = 'P0001',
      message = 'guest_limit_exceeded',
      detail  = kind || ':' || guest_limit(kind);
  end if;
  return new;
end;
$$ language plpgsql security definer set search_path = public, auth;

drop trigger if exists trg_guest_limit_document_comments on document_comments;
create trigger trg_guest_limit_document_comments before insert on document_comments
  for each row execute function enforce_guest_limit();
