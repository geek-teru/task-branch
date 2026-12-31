// Data-access layer. The only place that talks to Supabase (REST + RPC).
// Views consume ProjectGraph and never call Supabase directly.

import { forgetDocumentTitles } from "./documents";
import { supabase } from "./supabase";
import type { ActivityBucket, ActivityCount, AssigneeType, BacklogStory, ContextRevision, Document, DocumentComment, DocumentListItem, KanbanLane, Organization, OrganizationInput, OrgInvitation, OrgInvitationPreview, OrgMember, OrgRole, Project, ProjectGraph, ProjectInput, Status, StoryInput, Task, TaskComment, TaskEvent, EventType, UsageTotals } from "./types";

// Guest limits (0031_guest_limits.sql) reject inserts with message 'guest_limit_exceeded'
// and detail '<projects|stories|tasks|comments|documents>:<limit>'. Turn that into a Japanese message.
// Keep the wording in sync with guestLimitMessage in web/api/_lib/tools.ts (MCP).
const GUEST_LIMIT_LABELS: Record<string, string> = {
  projects: "プロジェクト",
  stories: "ストーリー",
  tasks: "タスク",
  comments: "コメント",
  documents: "ドキュメント",
};

export function guestLimitMessage(error: { message?: string; details?: string | null }): string | null {
  if (error.message !== "guest_limit_exceeded") return null;
  const [kind, limit] = (error.details ?? "").split(":");
  const label = GUEST_LIMIT_LABELS[kind] ?? "データ";
  const head = limit ? `ゲストでは${label}は ${limit} 件までです` : `ゲストでは${label}の件数に上限があります`;
  return `${head}。Google で本登録すると制限がなくなります`;
}

// For inserts: replace a guest-limit error with the readable message; other errors pass through.
function insertError(error: { message?: string; details?: string | null }): unknown {
  const message = guestLimitMessage(error);
  return message ? new Error(message) : error;
}

export async function listProjects(): Promise<Project[]> {
  const { data, error } = await supabase
    .from("projects")
    .select("*")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// Organizations the user is a member of, in creation order, with their role.
// Read through organization_members (filtered to the user) rather than organizations: the latter's
// select policy also returns organizations the user created and later left.
export async function listMyOrganizations(userId: string): Promise<Organization[]> {
  const { data, error } = await supabase
    .from("organization_members")
    .select("role, organizations(*)")
    .eq("user_id", userId);
  if (error) {
    // Before 0041_organizations.sql there is no table: behave as "no organizations".
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw error;
  }
  type Row = { role: Organization["role"]; organizations: Omit<Organization, "role"> | null };
  return ((data ?? []) as unknown as Row[])
    .filter((r) => r.organizations)
    .map((r) => ({ ...r.organizations!, role: r.role }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

// Same rule as the organizations.slug check (0041): lowercase letters, digits and hyphens,
// 2〜39 characters, starting with a letter or digit.
export const ORG_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}$/;

// Create an organization; the DB adds the creator as its owner (trg_organizations_add_owner).
export async function createOrganization(input: OrganizationInput): Promise<Organization> {
  const { data, error } = await supabase.from("organizations").insert(input).select().single();
  if (error) {
    if (error.code === "23505") throw new Error("この slug はすでに使われています。別の slug にしてください");
    if (error.code === "23514") throw new Error("slug は英小文字・数字・ハイフンで 2〜39 文字（先頭は英数字）にしてください");
    if (error.code === "42501") throw new Error("組織を作成する権限がありません（ゲストは組織を作れません）");
    throw error;
  }
  return { ...(data as Omit<Organization, "role">), role: "owner" };
}

// Error from organizations update / delete and organization_members changes, made readable.
// 'org_last_owner' comes from trg_organization_members_last_owner (0041).
function orgError(error: { code?: string; message?: string }): Error {
  if (error.message === "org_last_owner") {
    return new Error("最後の owner は降格・脱退できません。先にほかのメンバーを owner にしてください");
  }
  if (error.code === "23505") return new Error("この slug はすでに使われています。別の slug にしてください");
  if (error.code === "23514") return new Error("slug は英小文字・数字・ハイフンで 2〜39 文字（先頭は英数字）にしてください");
  // projects.org_id is on delete restrict (0043): a project left under the organization.
  if (error.code === "23503") return new Error("プロジェクトが残っているため削除できません。先にプロジェクトを削除してください");
  if (error.code === "42501") return new Error("この操作の権限がありません");
  return new Error(error.message ?? String(error));
}

// An update / delete that RLS filtered out returns no error and no rows.
function requireRows(data: unknown[] | null): void {
  if (!data || data.length === 0) throw new Error("この操作の権限がありません（owner だけが行えます）");
}

// Rename an organization or change its slug (owner only, organizations_update). Keeps the caller's role.
export async function updateOrganization(org: Organization, input: OrganizationInput): Promise<Organization> {
  const { data, error } = await supabase.from("organizations").update(input).eq("id", org.id).select();
  if (error) throw orgError(error);
  requireRows(data);
  return { ...(data![0] as Omit<Organization, "role">), role: org.role };
}

// Delete an organization (owner only). Fails while projects remain (FK on delete restrict).
export async function deleteOrganization(orgId: string): Promise<void> {
  const { data, error } = await supabase.from("organizations").delete().eq("id", orgId).select("id");
  if (error) throw orgError(error);
  requireRows(data);
}

// Members of an organization with their profile (display name / icon), oldest first.
// profiles has no FK to organization_members (both point at auth.users), so it is a second query;
// members who never saved a profile get null fields.
export async function listOrgMembers(orgId: string): Promise<OrgMember[]> {
  const { data, error } = await supabase
    .from("organization_members")
    .select("user_id, role, created_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  const rows = (data ?? []) as { user_id: string; role: OrgRole; created_at: string }[];
  if (rows.length === 0) return [];
  const { data: profiles, error: pError } = await supabase
    .from("profiles")
    .select("user_id, display_name, avatar_path")
    .in("user_id", rows.map((r) => r.user_id));
  if (pError) throw pError;
  const byUser = new Map(
    ((profiles ?? []) as { user_id: string; display_name: string | null; avatar_path: string | null }[]).map((p) => [p.user_id, p])
  );
  return rows.map((r) => ({
    user_id: r.user_id,
    role: r.role,
    joined_at: r.created_at,
    display_name: byUser.get(r.user_id)?.display_name ?? null,
    avatar_path: byUser.get(r.user_id)?.avatar_path ?? null,
  }));
}

// Change a member's role (owner only). The last owner cannot be demoted (org_last_owner).
export async function updateOrgMemberRole(orgId: string, userId: string, role: OrgRole): Promise<void> {
  const { data, error } = await supabase
    .from("organization_members")
    .update({ role })
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .select("user_id");
  if (error) throw orgError(error);
  requireRows(data);
}

// Remove a member (owner), or leave (the member themselves). The last owner cannot leave.
// Their tasks in the organization's projects go back to unassigned (0045, trg_organization_members_unassign).
export async function removeOrgMember(orgId: string, userId: string): Promise<void> {
  const { data, error } = await supabase
    .from("organization_members")
    .delete()
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .select("user_id");
  if (error) throw orgError(error);
  requireRows(data);
}

// Error from the invitation RPCs / revoke, made readable. Messages come from 0046_org_invitations.sql.
function orgInvitationError(error: { code?: string; message?: string }): Error {
  switch (error.message) {
    case "org_invitation_forbidden":
      return new Error("招待リンクを扱えるのは組織の owner だけです");
    case "org_invitation_invalid_role":
      return new Error("ロールは owner か member を選んでください");
    case "org_invitation_invalid_days":
      return new Error("期限は 1〜30 日で選んでください");
    case "org_invitation_already_revoked":
    case "org_invitation_revoked":
      return new Error("この招待リンクはすでに失効しています");
    case "org_invitation_guest":
      return new Error("ゲストは組織に参加できません。Google で本登録してから参加してください");
    case "org_invitation_invalid":
      return new Error("この招待リンクは無効です");
    case "org_invitation_expired":
      return new Error("この招待リンクは期限切れです");
  }
  if (error.code === "42501") return new Error("この操作の権限がありません");
  return new Error(error.message ?? String(error));
}

// Issue an invitation link (owner only). The token is returned only here; the DB keeps its hash.
export async function createOrgInvitation(
  orgId: string,
  role: OrgRole,
  validDays: number,
): Promise<OrgInvitation & { token: string }> {
  const { data, error } = await supabase.rpc("create_org_invitation", { org: orgId, role, valid_days: validDays });
  if (error) throw orgInvitationError(error);
  const r = data as { id: string; token: string; role: OrgRole; expires_at: string };
  return { id: r.id, role: r.role, expires_at: r.expires_at, token: r.token, created_by: null, accepted_count: 0, created_at: new Date().toISOString() };
}

// Invitations that can still be used (not revoked, not expired), newest first. Owners only (RLS);
// a member gets an empty list.
export async function listOrgInvitations(orgId: string): Promise<OrgInvitation[]> {
  const { data, error } = await supabase
    .from("organization_invitations")
    .select("id, role, created_by, expires_at, accepted_count, created_at")
    .eq("org_id", orgId)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });
  if (error) throw orgInvitationError(error);
  return (data ?? []) as OrgInvitation[];
}

// Revoke an invitation (owner only). The DB sets revoked_at to now() and refuses to undo it.
export async function revokeOrgInvitation(invitationId: string): Promise<void> {
  const { data, error } = await supabase
    .from("organization_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", invitationId)
    .is("revoked_at", null)
    .select("id");
  if (error) throw orgInvitationError(error);
  if (!data || data.length === 0) throw new Error("失効できませんでした（すでに失効しているか、権限がありません）");
}

// What the invitee may see of an invitation (organization name, role, status). Signed-in users only
// (guests included); the RPC is security definer because non-members cannot read organizations.
export async function getOrgInvitation(token: string): Promise<OrgInvitationPreview> {
  const { data, error } = await supabase.rpc("get_org_invitation", { token });
  if (error) throw orgInvitationError(error);
  return data as OrgInvitationPreview;
}

// Join the organization through the link and return its slug. Already a member: nothing changes.
export async function acceptOrgInvitation(token: string): Promise<string> {
  const { data, error } = await supabase.rpc("accept_org_invitation", { token });
  if (error) throw orgInvitationError(error);
  return data as string;
}

// The URL to hand to invitees: /invite/<token> on this origin.
export function orgInvitationUrl(token: string): string {
  return `${window.location.origin}/invite/${token}`;
}

// Create the guest's sample project (idempotent) and return its id. Anonymous users only.
export async function createGuestSampleProject(): Promise<string> {
  const { data, error } = await supabase.rpc("create_guest_sample_project");
  if (error) throw error;
  return data as string;
}

export async function createProject(input: ProjectInput): Promise<Project> {
  const { data, error } = await supabase.from("projects").insert(input).select().single();
  if (error) throw insertError(error);
  return data;
}

export async function updateProject(id: string, patch: ProjectInput): Promise<Project> {
  const { data, error } = await supabase
    .from("projects")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Archive (false) or restore (true) a project.
export async function setProjectActive(id: string, isActive: boolean): Promise<Project> {
  const { data, error } = await supabase
    .from("projects")
    .update({ is_active: isActive })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteProject(id: string): Promise<void> {
  const { error } = await supabase.from("projects").delete().eq("id", id);
  if (error) throw error;
}

// Every tasks column except the story document (context), which can be long.
// List queries use this; fetch context explicitly where it is needed.
const TASK_LIST_COLUMNS =
  "id, project_id, parent_id, level, title, description, status, sort_order, start_date, due_date, " +
  "assignee_type, assignee_id, assignee_client_id, metadata, created_at, updated_at, completed_at, closed_at";

// Single normalized snapshot the views render (get_task_graph RPC).
export async function getProjectGraph(projectId: string): Promise<ProjectGraph> {
  const { data, error } = await supabase.rpc("get_task_graph", { project: projectId });
  if (error) throw error;
  const raw = (data ?? {}) as Partial<ProjectGraph>;
  // story_groups のマイグレーション適用前の DB は group_id / groups を返さないので、グループなしとして扱う。
  const nodes = (raw.nodes ?? []).map((n) => ({
    ...n,
    group_id: n.group_id ?? null,
    assignee_client_id: n.assignee_client_id ?? null,
  }));
  return { nodes, edges: raw.edges ?? [], groups: raw.groups ?? [] };
}

// One project as a nested JSON document (export_project RPC).
export async function exportProject(projectId: string): Promise<unknown> {
  const { data, error } = await supabase.rpc("export_project", { project: projectId });
  if (error) throw error;
  if (data == null) throw new Error("プロジェクトが見つかりません");
  return data;
}

// Backlog page: stories of a project (every status), without the context document.
// Each story carries the count of its child tasks and of those done or closed.
export async function listBacklogStories(projectId: string): Promise<BacklogStory[]> {
  const [stories, children] = await Promise.all([
    supabase
      .from("tasks")
      .select("id, title, description, status, sort_order, start_date, due_date")
      .eq("project_id", projectId)
      .eq("level", "story")
      .order("sort_order", { ascending: true }),
    supabase.from("tasks").select("parent_id, status").eq("project_id", projectId).neq("level", "story"),
  ]);
  if (stories.error) throw stories.error;
  if (children.error) throw children.error;
  const counts = new Map<string, { task_count: number; done_count: number }>();
  for (const t of (children.data ?? []) as { parent_id: string | null; status: Status }[]) {
    if (!t.parent_id) continue;
    const c = counts.get(t.parent_id) ?? { task_count: 0, done_count: 0 };
    c.task_count++;
    if (t.status === "done" || t.status === "closed") c.done_count++;
    counts.set(t.parent_id, c);
  }
  return (stories.data ?? []).map((s) => ({ ...s, ...(counts.get(s.id) ?? { task_count: 0, done_count: 0 }) })) as BacklogStory[];
}

// Timeline page: one page of the project's events, newest first. `before` is the oldest occurred_at
// already shown (cursor); pass nothing for the first page.
export const TIMELINE_PAGE_SIZE = 50;
// `story` limits to that story and its tasks; `types` limits to those event types (null = all);
// `actor` limits to human or AI operations (null = all).
export async function listProjectEvents(
  projectId: string,
  before?: string | null,
  filter: { story?: string | null; types?: EventType[] | null; actor?: AssigneeType | null } = {},
): Promise<TaskEvent[]> {
  const { data, error } = await supabase.rpc("list_project_events", {
    project: projectId,
    before: before ?? null,
    story: filter.story ?? null,
    types: filter.types ?? null,
    max_rows: TIMELINE_PAGE_SIZE,
    include_documents: true,
    // Only when set: the DB before 0030 has no `actor` argument and would reject the call.
    ...(filter.actor ? { actor: filter.actor } : {}),
  });
  if (error) throw error;
  return (data ?? []) as TaskEvent[];
}

// Backlog page: add a backlog item, i.e. a story in 計画中 (planning).
export async function createBacklogStory(projectId: string, title: string, description: string | null): Promise<void> {
  await addRootStory(projectId, { title, description, status: "planning", start_date: null, due_date: null });
}

// Create a story, appended after the project's other stories. activated_at is not written (the
// status tells whether it has started); the column is kept only for the old timeline events.
export async function addRootStory(projectId: string, input: StoryInput): Promise<Task> {
  const { data: last, error: lastError } = await supabase
    .from("tasks")
    .select("sort_order")
    .eq("project_id", projectId)
    .eq("level", "story")
    .order("sort_order", { ascending: false })
    .limit(1);
  if (lastError) throw lastError;
  const { data, error } = await supabase
    .from("tasks")
    .insert({
      ...input,
      project_id: projectId,
      level: "story",
      sort_order: (last?.[0]?.sort_order ?? 0) + 1,
    })
    .select()
    .single();
  if (error) throw insertError(error);
  return data;
}

// Documents page: every document of a project without its body. The view builds the tree; siblings
// come in the order they are shown (sort_order, then created_at).
export async function listDocuments(projectId: string): Promise<DocumentListItem[]> {
  const { data, error } = await supabase
    .from("documents")
    .select("id, parent_id, title, sort_order, updated_at")
    .eq("project_id", projectId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

const DOCUMENT_COLUMNS =
  "id, project_id, parent_id, title, body, sort_order, updated_by_type, created_at, updated_at";

// One document with its body. null when it does not exist, is not readable, or the id is not a uuid.
export async function getDocument(id: string): Promise<Document | null> {
  const { data, error } = await supabase
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("id", id)
    .maybeSingle()
    .overrideTypes<Document | null, { merge: false }>();
  if (error?.code === "22P02") return null; // invalid input syntax for type uuid
  if (error) throw error;
  return data;
}

// Save the title and body, only if the row is still the version read at expectedUpdatedAt. Returns the
// saved row, or null when nothing matched (changed or deleted since, or no longer accessible).
export async function updateDocument(
  id: string,
  values: { title: string; body: string },
  expectedUpdatedAt: string,
): Promise<Document | null> {
  const { data, error } = await supabase
    .from("documents")
    .update(values)
    .eq("id", id)
    .eq("updated_at", expectedUpdatedAt)
    .select(DOCUMENT_COLUMNS)
    .maybeSingle()
    .overrideTypes<Document | null, { merge: false }>();
  if (error) throw error;
  if (data) forgetDocumentTitles();
  return data;
}

// The sort_order that puts a document after the existing children of parentId (null = top level).
async function nextDocumentOrder(projectId: string, parentId: string | null): Promise<number> {
  const siblings = supabase.from("documents").select("sort_order").eq("project_id", projectId);
  const { data: last, error } = await (parentId ? siblings.eq("parent_id", parentId) : siblings.is("parent_id", null))
    .order("sort_order", { ascending: false })
    .limit(1);
  if (error) throw error;
  return (last?.[0]?.sort_order ?? 0) + 1;
}

// Create an empty document, appended after its siblings (parentId null = top level). Returns its id.
export async function createDocument(projectId: string, parentId: string | null, title: string): Promise<string> {
  const sort_order = await nextDocumentOrder(projectId, parentId);
  const { data, error } = await supabase
    .from("documents")
    .insert({ project_id: projectId, parent_id: parentId, title, sort_order })
    .select("id")
    .single();
  if (error) throw insertError(error);
  return data.id;
}

// A write to a document that matched no row: deleted since, or no longer accessible.
const documentGone = () => new Error("ドキュメントが見つかりません。削除されたか、権限がありません。");

// Move a document (with what is below it) under another parent of the same project, after its children.
export async function moveDocument(projectId: string, id: string, parentId: string | null): Promise<void> {
  const sort_order = await nextDocumentOrder(projectId, parentId);
  const { data, error } = await supabase
    .from("documents")
    .update({ parent_id: parentId, sort_order })
    .eq("id", id)
    .select("id");
  // check_document_parent (0048_documents.sql) puts the readable reason in detail.
  if (error?.message.startsWith("document_parent_") && error.details) throw new Error(error.details);
  if (error) throw error;
  if (data.length === 0) throw documentGone();
}

// Write the sort_order of the documents whose place among their siblings changed.
export async function setDocumentOrders(changes: { id: string; sort_order: number }[]): Promise<void> {
  const results = await Promise.all(
    changes.map(({ id, sort_order }) => supabase.from("documents").update({ sort_order }).eq("id", id).select("id")),
  );
  for (const { data, error } of results) {
    if (error) throw error;
    if (data.length === 0) throw documentGone();
  }
}

// Delete a document. What is below it goes too (on delete cascade).
export async function deleteDocument(id: string): Promise<void> {
  const { data, error } = await supabase.from("documents").delete().eq("id", id).select("id");
  if (error) throw error;
  if (data.length === 0) throw documentGone();
  forgetDocumentTitles();
}

// Gantt: add a story group to a project, appended after its other groups.
export async function createStoryGroup(projectId: string, name: string): Promise<void> {
  const { data: last, error: lastError } = await supabase
    .from("story_groups")
    .select("sort_order")
    .eq("project_id", projectId)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (lastError) throw lastError;
  const { error } = await supabase
    .from("story_groups")
    .insert({ project_id: projectId, name, sort_order: (last?.[0]?.sort_order ?? 0) + 1 });
  if (error) throw error;
}

export async function renameStoryGroup(id: string, name: string): Promise<void> {
  const { error } = await supabase.from("story_groups").update({ name }).eq("id", id);
  if (error) throw error;
}

// The stories in it go back to no group (tasks.group_id is on delete set null); they are not deleted.
export async function deleteStoryGroup(id: string): Promise<void> {
  const { error } = await supabase.from("story_groups").delete().eq("id", id);
  if (error) throw error;
}

// Gantt: put a story into a group, or take it out of its group (null).
export async function setStoryGroup(storyId: string, groupId: string | null): Promise<void> {
  const { error } = await supabase.from("tasks").update({ group_id: groupId }).eq("id", storyId);
  if (error) throw error;
}

// Story detail page: the story including its context document.
export async function getStory(storyId: string): Promise<Task | null> {
  const { data, error } = await supabase
    .from("tasks")
    .select(`${TASK_LIST_COLUMNS}, context`)
    .eq("id", storyId)
    .eq("level", "story")
    .maybeSingle()
    .overrideTypes<Task | null, { merge: false }>();
  if (error) throw error;
  return data;
}

// One story or task by id, for the detail panel opened from the timeline.
export async function getTaskNode(id: string): Promise<Task | null> {
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_LIST_COLUMNS)
    .eq("id", id)
    .maybeSingle()
    .overrideTypes<Task | null, { merge: false }>();
  if (error) throw error;
  return data;
}

// Rename a story / edit its one-line description and period. The context document has its own function.
// Only the story's own dates change; its tasks are not shifted (same as the MCP update_story).
export async function updateStoryInfo(
  storyId: string,
  info: { title: string; description: string | null; start_date: string | null; due_date: string | null },
): Promise<void> {
  const { error } = await supabase.from("tasks").update(info).eq("id", storyId);
  if (error) throw error;
}

// Saving the context adds a version to story_context_revisions (DB trigger).
export async function updateStoryContext(storyId: string, context: string | null): Promise<void> {
  const { error } = await supabase.from("tasks").update({ context }).eq("id", storyId);
  if (error) throw error;
}

export async function getLatestContextRevision(storyId: string): Promise<ContextRevision | null> {
  const { data, error } = await supabase
    .from("story_context_revisions")
    .select("version, edited_by_type, created_at")
    .eq("story_id", storyId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as ContextRevision | null;
}

// Comments on a task, oldest first.
export async function listTaskComments(taskId: string): Promise<TaskComment[]> {
  const { data, error } = await supabase
    .from("task_comments")
    .select("*")
    .eq("task_id", taskId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as TaskComment[];
}

// author_type / author_id are left to the DB defaults (current_actor_type / current_actor_id).
export async function addTaskComment(taskId: string, body: string): Promise<TaskComment> {
  const { data, error } = await supabase.from("task_comments").insert({ task_id: taskId, body }).select().single();
  if (error) throw insertError(error);
  return data as TaskComment;
}

// Only the body is sent; updated_at is set by the trigger. A row blocked by RLS makes .single() fail.
export async function updateTaskComment(id: string, body: string): Promise<TaskComment> {
  const { data, error } = await supabase.from("task_comments").update({ body }).eq("id", id).select().single();
  if (error) throw error;
  return data as TaskComment;
}

// A delete blocked by RLS is not an error, just 0 rows — treat that as a failure.
export async function deleteTaskComment(id: string): Promise<void> {
  const { data, error } = await supabase.from("task_comments").delete().eq("id", id).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("コメントを削除できませんでした（権限がないか、既に削除されています）");
}

// Comments on a document and their replies, oldest first.
export async function listDocumentComments(documentId: string): Promise<DocumentComment[]> {
  const { data, error } = await supabase
    .from("document_comments")
    .select("*")
    .eq("document_id", documentId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as DocumentComment[];
}

// A comment on a part of the document: quote is its source Markdown, line where it starts (from 1).
export async function addDocumentComment(documentId: string, body: string, quote: string, line: number): Promise<DocumentComment> {
  const { data, error } = await supabase
    .from("document_comments")
    .insert({ document_id: documentId, body, anchor_quote: quote, anchor_line: line })
    .select()
    .single();
  if (error) throw insertError(error);
  return data as DocumentComment;
}

// A write to a comment that is gone: deleted since, or no longer accessible.
const documentCommentGone = () => new Error("コメントが見つかりません。削除されたか、権限がありません。");

// parentId: the comment on the part. A reply cannot be replied to.
export async function addDocumentCommentReply(documentId: string, parentId: string, body: string): Promise<DocumentComment> {
  const { data, error } = await supabase
    .from("document_comments")
    .insert({ document_id: documentId, parent_id: parentId, body })
    .select()
    .single();
  // stamp_document_comment (0051_document_comments.sql) no longer finds the comment.
  if (error?.message === "document_comment_parent_invalid") throw documentCommentGone();
  if (error) throw insertError(error);
  return data as DocumentComment;
}

// Only the author's own rows match (RLS); others are not an error, just 0 rows.
export async function updateDocumentComment(id: string, body: string): Promise<DocumentComment> {
  const { data, error } = await supabase.from("document_comments").update({ body }).eq("id", id).select();
  if (error) throw error;
  if (data.length === 0) throw documentCommentGone();
  return data[0] as DocumentComment;
}

// Its replies are deleted with it, whoever wrote them.
export async function deleteDocumentComment(id: string): Promise<void> {
  const { data, error } = await supabase.from("document_comments").delete().eq("id", id).select("id");
  if (error) throw error;
  if (data.length === 0) throw documentCommentGone();
}

// Resolve (true) or reopen (false) a comment on a part. Anyone who can read the document can.
export async function setDocumentCommentResolved(id: string, resolved: boolean): Promise<DocumentComment> {
  const { data, error } = await supabase.rpc("set_document_comment_resolved", { comment_id: id, resolved });
  if (error?.message === "document_comment_not_found") throw documentCommentGone();
  if (error) throw error;
  return data as DocumentComment;
}

export async function listStoryTasks(storyId: string): Promise<Task[]> {
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_LIST_COLUMNS)
    .eq("parent_id", storyId)
    .eq("level", "task")
    .order("sort_order", { ascending: true })
    .overrideTypes<Task[], { merge: false }>();
  if (error) throw error;
  return data ?? [];
}

// Every story of a project, for pickers that move a task to another story. Ordered like the backlog.
export async function listProjectStories(projectId: string): Promise<Task[]> {
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_LIST_COLUMNS)
    .eq("project_id", projectId)
    .eq("level", "story")
    .order("sort_order", { ascending: true })
    .overrideTypes<Task[], { merge: false }>();
  if (error) throw error;
  return data ?? [];
}

// Kanban: every in-progress story across projects, with its child tasks. Ordered like the backlog.
export async function getKanbanLanes(): Promise<KanbanLane[]> {
  const { data: stories, error } = await supabase
    .from("tasks")
    .select(TASK_LIST_COLUMNS)
    .eq("level", "story")
    .eq("status", "in_progress")
    .order("sort_order", { ascending: true })
    .overrideTypes<Task[], { merge: false }>();
  if (error) throw error;
  if (!stories?.length) return [];

  const { data: tasks, error: tasksError } = await supabase
    .from("tasks")
    .select(TASK_LIST_COLUMNS)
    .eq("level", "task")
    .in("parent_id", stories.map((s) => s.id))
    .order("sort_order", { ascending: true })
    .overrideTypes<Task[], { merge: false }>();
  if (tasksError) throw tasksError;

  return stories.map((story: Task) => ({
    story,
    tasks: (tasks ?? []).filter((t: Task) => t.parent_id === story.id),
  }));
}

export async function updateTaskStatus(id: string, status: Status): Promise<void> {
  const { error } = await supabase.from("tasks").update({ status }).eq("id", id);
  if (error) throw error;
}

// Update only the schedule of a task (used when a gantt bar edge is dragged).
export async function updateTaskDates(id: string, start_date: string, due_date: string): Promise<void> {
  const { error } = await supabase.from("tasks").update({ start_date, due_date }).eq("id", id);
  if (error) throw error;
}

// Shift a story and its tasks by the same number of days in one call (shift_story_dates RPC).
export async function shiftStoryDates(storyId: string, days: number): Promise<void> {
  const { error } = await supabase.rpc("shift_story_dates", { story: storyId, days });
  if (error) throw error;
}

// The sort_order that puts a task after the existing tasks of the story.
async function nextTaskOrder(storyId: string): Promise<number> {
  const { data: last, error } = await supabase
    .from("tasks")
    .select("sort_order")
    .eq("parent_id", storyId)
    .eq("level", "task")
    .order("sort_order", { ascending: false })
    .limit(1);
  if (error) throw error;
  return (last?.[0]?.sort_order ?? 0) + 1;
}

// Move a task to another story. The column it was dropped on decides the status.
// Tasks with dependencies are rejected by the DB trigger (dependencies are per story).
export async function moveTask(taskId: string, targetStoryId: string, status: Status): Promise<void> {
  const sort_order = await nextTaskOrder(targetStoryId);
  const { error } = await supabase.from("tasks").update({ parent_id: targetStoryId, sort_order, status }).eq("id", taskId);
  if (error) throw error;
}

// Move a task to the end of another story, keeping its status and dates (gantt drag & drop).
// The DB trigger (check_task_hierarchy) checks that the target is a story of the same project.
export async function moveTaskToStory(taskId: string, storyId: string): Promise<void> {
  const sort_order = await nextTaskOrder(storyId);
  const { error } = await supabase.from("tasks").update({ parent_id: storyId, sort_order }).eq("id", taskId);
  if (error) throw error;
}

export async function createTask(input: Partial<Task> & { project_id: string; level: Task["level"]; title: string }): Promise<Task> {
  const { data, error } = await supabase.from("tasks").insert(input).select().single();
  if (error) throw insertError(error);
  return data;
}

export async function updateTask(id: string, input: StoryInput): Promise<Task> {
  const { data, error } = await supabase.from("tasks").update(input).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

// Deletes a task; child tasks cascade (on delete cascade).
export async function deleteTask(id: string): Promise<void> {
  const { error } = await supabase.from("tasks").delete().eq("id", id);
  if (error) throw error;
}

// Create a new task under the given story, appended after its existing tasks.
export function addTask(story: Pick<Task, "id" | "project_id">, input: StoryInput): Promise<Task> {
  return addChild(story, "task", input);
}

async function addChild(
  parent: Pick<Task, "id" | "project_id">,
  level: "story" | "task",
  input: StoryInput
): Promise<Task> {
  const { data, error } = await supabase
    .from("tasks")
    .select("sort_order")
    .eq("parent_id", parent.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (error) throw error;
  const nextOrder = (data?.[0]?.sort_order ?? -1) + 1;
  return createTask({
    project_id: parent.project_id,
    parent_id: parent.id,
    level,
    ...input,
    sort_order: nextOrder,
  });
}

// Counts of stories created / tasks created / tasks done per day or week (RPC project_activity_counts).
// A null projectId adds up every project the user can see (RLS), like the Kanban's "all projects".
export async function getActivityCounts(
  projectId: string | null,
  bucket: ActivityBucket,
  fromDate: string,
  toDate: string
): Promise<ActivityCount[]> {
  const { data, error } = await supabase.rpc("project_activity_counts", {
    project: projectId,
    bucket,
    from_date: fromDate,
    to_date: toDate,
  });
  if (error) throw error;
  // bigint columns may come back as strings; normalise to numbers.
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    bucket_start: String(r.bucket_start),
    stories_created: Number(r.stories_created),
    tasks_created: Number(r.tasks_created),
    tasks_done: Number(r.tasks_done),
    documents_created: Number(r.documents_created),
  }));
}

// AI usage totals (RPC usage_totals): the project's, or with storyId the story's and its tasks'.
// Only the owner's usage_events are counted (RLS).
export async function getUsageTotals(projectId: string, storyId: string | null = null): Promise<UsageTotals> {
  const { data, error } = await supabase.rpc("usage_totals", { project: projectId, story: storyId });
  if (error) throw error;
  const r = (((data ?? []) as Record<string, unknown>[])[0] ?? {}) as Record<string, unknown>;
  // bigint / numeric columns may come back as strings; normalise to numbers.
  return {
    responses: Number(r.responses ?? 0),
    input_tokens: Number(r.input_tokens ?? 0),
    output_tokens: Number(r.output_tokens ?? 0),
    cache_read_input_tokens: Number(r.cache_read_input_tokens ?? 0),
    cache_creation_input_tokens: Number(r.cache_creation_input_tokens ?? 0),
    cost_usd: r.cost_usd == null ? null : Number(r.cost_usd),
    uncosted_responses: Number(r.uncosted_responses ?? 0),
    first_at: (r.first_at as string | null) ?? null,
    last_at: (r.last_at as string | null) ?? null,
  };
}
