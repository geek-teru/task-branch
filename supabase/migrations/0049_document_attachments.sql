-- task-branch: 添付画像をドキュメントにも付けられるようにする（DESIGN.md §3.2 task_attachments / §3.5）
--   - task_attachments に document_id を足し、task_id を null 可にする。どちらか一方だけを必ず入れる
--   - テーブル名・パス・種類・サイズ・RLS・storage.objects のポリシーは変えない（project_id と行の存在で判定しているため）
--   - ドキュメントを消すと行も消える（on delete cascade）。Storage に残るファイルの掃除はしない（行が無いので読めない）
--   今の画面・MCP は task_id だけを入れるので、適用の前後どちらでもそのまま動く。

alter table task_attachments
  add column if not exists document_id uuid references documents(id) on delete cascade;
alter table task_attachments alter column task_id drop not null;

alter table task_attachments drop constraint if exists task_attachments_target;
alter table task_attachments add constraint task_attachments_target
  check (num_nonnulls(task_id, document_id) = 1);

create index if not exists idx_task_attachments_document on task_attachments(document_id);

comment on table task_attachments is 'タスク・ストーリー・ドキュメントの添付（画像。attachments バケット）。書けるのは所有者（人・AI。ゲスト不可）、消せるのは所有者の人だけ';
comment on column task_attachments.task_id is 'ひも付けるタスク・ストーリー。document_id とどちらか一方だけを入れる';
comment on column task_attachments.document_id is 'ひも付けるドキュメント。task_id とどちらか一方だけを入れる';

-- ひも付け先の行の project_id と一致することを確かめる（0036 に document_id を足す）。
--   tasks / documents は RLS の下で読むので、見えない行も拒否になる。両方 / どちらも無しは check が止める。
create or replace function check_task_attachment() returns trigger as $$
begin
  if new.task_id is not null
     and not exists (select 1 from tasks t where t.id = new.task_id and t.project_id = new.project_id) then
    raise exception 'attachment project_id must match its task';
  end if;
  if new.document_id is not null
     and not exists (select 1 from documents d where d.id = new.document_id and d.project_id = new.project_id) then
    raise exception 'attachment project_id must match its document';
  end if;
  return new;
end;
$$ language plpgsql;
