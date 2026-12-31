// Shared domain types. Every view is a projection over these — see DESIGN.md §5.4.

import type { AgentProvider } from "./agentProviders";

export type Level = "story" | "task";
export type Status = "planning" | "todo" | "in_progress" | "in_review" | "done" | "closed";
export type AssigneeType = "human" | "ai";

export interface Project {
  id: string;
  name: string;
  description: string | null;
  url: string | null; // related site (deployment etc.)
  repository_url: string | null; // GitHub etc.
  is_active: boolean; // false = archived: hidden from the gantt / kanban / backlog pickers
  // Exactly one of the two is set: owner_id for a personal project, org_id for an organization's
  // (0043_projects_org.sql). Older DBs return neither column; treat that as personal.
  owner_id?: string | null;
  org_id?: string | null;
  created_at: string;
  updated_at: string;
}

export type OrgRole = "owner" | "member";

// An organization the signed-in user belongs to (organizations + their organization_members row).
export interface Organization {
  id: string;
  slug: string; // used in URLs (?org=<slug>, /orgs/<slug>/settings)
  name: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  role: OrgRole; // the signed-in user's role
}

// A row of the organization's member list (organization_members + the member's profiles row).
export interface OrgMember {
  user_id: string;
  role: OrgRole;
  joined_at: string; // organization_members.created_at
  display_name: string | null; // null = no profile saved (others' Google names are not readable)
  avatar_path: string | null; // path in the avatars bucket
}

// A row of the organization's invitation links (organization_invitations, owners only). The token is
// never stored; it is shown once when the link is issued.
export interface OrgInvitation {
  id: string;
  role: OrgRole;
  created_by: string | null; // the owner who issued it (null if that user was deleted)
  expires_at: string;
  accepted_count: number; // people who joined through this link
  created_at: string;
}

// What an invitee sees of an invitation link (get_org_invitation). invalid carries only the status.
export type OrgInvitationStatus = "valid" | "expired" | "revoked" | "invalid";
export interface OrgInvitationPreview {
  status: OrgInvitationStatus;
  org_name?: string;
  org_slug?: string;
  role?: OrgRole;
  expires_at?: string;
  is_member?: boolean; // the signed-in user is already a member
}

// Fields of the create-organization form.
export interface OrganizationInput {
  name: string;
  slug: string;
}

export interface Task {
  id: string;
  project_id: string;
  parent_id: string | null;
  level: Level;
  title: string;
  description: string | null;
  status: Status;
  sort_order: number;
  start_date: string | null; // extensibility: gantt / calendar
  due_date: string | null;
  assignee_type: AssigneeType | null; // task only
  assignee_id: string | null; // task only: the human assignee
  assignee_client_id: string | null; // task only: the AI assignee (OAuth client_id). null = AI（未指定）
  context?: string | null; // story only: Markdown document. Not fetched by list queries
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  completed_at: string | null; // set while done / closed
  closed_at: string | null; // set while closed (approved and taken off the board)
}

// The signed-in user's own profile (profiles). null fields fall back to the Google account's.
export interface Profile {
  user_id: string;
  display_name: string | null; // null = Google full_name, then email
  avatar_path: string | null; // path in the avatars bucket. null = Google avatar_url
  created_at: string;
  updated_at: string;
}

// Editable fields of a profile (saveProfile).
export type ProfileInput = Pick<Profile, "display_name" | "avatar_path">;

// Editable fields of a project, shared by the create/edit form and the API.
export interface ProjectInput {
  name: string;
  description: string | null;
  url: string | null;
  repository_url: string | null;
  // Create only: the owning organization (null / absent = 個人). The DB then clears owner_id
  // (trg_00_projects_org_owner) and forbids changing it later (trg_projects_owner_immutable).
  org_id?: string | null;
}

// Editable fields for a story, shared by the create/edit form and the API.
export interface StoryInput {
  title: string;
  status: Status;
  start_date: string | null;
  due_date: string | null;
  description: string | null;
  // task only, and only when the assignee was changed (absent = left as is).
  assignee_id?: string | null;
  assignee_type?: AssigneeType | null;
  assignee_client_id?: string | null;
}

// A task's assignee as shown on screen: a person (the signed-in user or a member of an
// organization) or an AI agent.
export interface AssigneeOption {
  id: string; // a user id, or an AI key (agentAssigneeId / AI_ASSIGNEE_ID)
  name: string;
  avatarUrl: string | null;
  agent?: { provider: AgentProvider | null }; // AI only: shown with the provider's icon, as on /settings/agents
}

// Who can be picked as an assignee. agentsLoaded is false while the connected agents are unknown
// (not read yet, or the read failed), when an agent missing from options may still be connected.
// options holds everyone who can be shown (the signed-in user, the members of their organizations
// and their agents), so a task or comment of another member shows that member's name and icon.
// Which people can be picked depends on the project: see assigneesForProject.
export interface Assignees {
  options: AssigneeOption[];
  agentsLoaded: boolean;
  selfId?: string; // the signed-in user (always a candidate in a personal project)
  // Organization projects only: the user ids of the organization's members, the signed-in user
  // included. Absent for a personal project (or while the members are not loaded yet).
  memberIdsByProject?: Record<string, string[]>;
}

// The assignees narrowed to what can be picked in a project: 自分 and the connected agents in a
// personal project; the organization's members (自分 first) and the agents in an organization's.
// Lookups for display (assigneeOf) on the result still find the picked people.
export function assigneesForProject(assignees: Assignees, projectId: string): Assignees {
  const memberIds = assignees.memberIdsByProject?.[projectId];
  const selfId = assignees.selfId;
  const isPerson = (a: AssigneeOption) => !a.agent;
  const self = assignees.options.filter((a) => isPerson(a) && a.id === selfId);
  const others = memberIds
    ? assignees.options.filter((a) => isPerson(a) && a.id !== selfId && memberIds.includes(a.id))
    : [];
  const agents = assignees.options.filter((a) => !isPerson(a));
  return { ...assignees, options: [...self, ...others, ...agents] };
}

type AssigneeFields = Pick<StoryInput, "assignee_id" | "assignee_type" | "assignee_client_id">;

// An agent has no user row (assignee_id only points at users), so it is told apart by this key.
const AGENT_KEY_PREFIX = "agent:";
export const agentAssigneeId = (clientId: string) => `${AGENT_KEY_PREFIX}${clientId}`;

// An AI assignee with no client_id: tasks assigned before agents could be picked.
export const AI_ASSIGNEE_ID = "ai";

const AI_UNSPECIFIED: AssigneeOption = { id: AI_ASSIGNEE_ID, name: "AI（未指定）", avatarUrl: null, agent: { provider: null } };

// The AssigneeOption id of a task's assignee, or null for 未割り当て.
export function assigneeKey(t: AssigneeFields): string | null {
  if (t.assignee_id) return t.assignee_id;
  if (t.assignee_type !== "ai") return null;
  return t.assignee_client_id ? agentAssigneeId(t.assignee_client_id) : AI_ASSIGNEE_ID;
}

// The assignee to show for a task. An agent that is no longer among the candidates stays the
// assignee and is shown as 解除済みのエージェント, or just エージェント while that cannot be told.
export function assigneeOf(t: AssigneeFields, assignees: Assignees): AssigneeOption | null {
  const key = assigneeKey(t);
  if (!key) return null;
  const found = assignees.options.find((a) => a.id === key);
  if (found) return found;
  if (key === AI_ASSIGNEE_ID) return AI_UNSPECIFIED;
  if (!key.startsWith(AGENT_KEY_PREFIX)) return null;
  const name = assignees.agentsLoaded ? "解除済みのエージェント" : "エージェント";
  return { id: key, name, avatarUrl: null, agent: { provider: null } };
}

// The author of a comment, picked from the assignees the same way as a task's assignee: a human
// is the user with author_id, an AI is the agent with author_client_id (AI（未指定） when it was posted
// before agents were recorded). AI comments carry the human's uid too, so author_type decides.
// null = a human who is not among the assignees (not the signed-in user).
export function commentAuthorOf(
  c: Pick<TaskComment, "author_type" | "author_id" | "author_client_id">,
  assignees: Assignees,
): AssigneeOption | null {
  if (c.author_type === "ai") {
    return assigneeOf({ assignee_id: null, assignee_type: "ai", assignee_client_id: c.author_client_id }, assignees);
  }
  if (!c.author_id) return null;
  return assignees.options.find((a) => a.id === c.author_id) ?? null;
}

// Assigning a user makes the task a human's, picking an agent makes it the AI's, and clearing it
// leaves no assignee at all.
export function assigneeFields(assigneeId: string | null): AssigneeFields {
  if (assigneeId === AI_ASSIGNEE_ID) return { assignee_id: null, assignee_type: "ai", assignee_client_id: null };
  if (assigneeId?.startsWith(AGENT_KEY_PREFIX)) {
    return { assignee_id: null, assignee_type: "ai", assignee_client_id: assigneeId.slice(AGENT_KEY_PREFIX.length) };
  }
  return { assignee_id: assigneeId, assignee_type: assigneeId ? "human" : null, assignee_client_id: null };
}

// A task enriched with derived fields from get_task_graph().
export interface GraphNode extends Task {
  progress: number | null;
  group_id: string | null; // story only: the story_groups row it belongs to. null = no group
}

// A group of stories (story_groups). Shown on the gantt only; its period comes from its stories.
export interface StoryGroup {
  id: string;
  name: string;
  sort_order: number;
}

// A row of the backlog page (stories of a project, without the context document).
export type BacklogStory = Pick<
  Task,
  "id" | "title" | "description" | "status" | "sort_order" | "start_date" | "due_date"
> & {
  // Child tasks of the story, and how many of them are done or closed (progress on the phone cards).
  task_count: number;
  done_count: number;
};

// Latest saved version of a story's context document (story_context_revisions).
export interface ContextRevision {
  version: number;
  edited_by_type: AssigneeType;
  created_at: string;
}

// A comment on a task (level = task only). author_* default to the caller on insert.
export interface TaskComment {
  id: string;
  task_id: string;
  author_type: AssigneeType;
  author_id: string | null;
  // AI の投稿のとき、投稿したエージェント（OAuth の client_id）。人の投稿と記録前の AI の投稿は null
  author_client_id: string | null;
  body: string;
  created_at: string;
  updated_at: string;
}

// A comment on a part of a document, or a reply to one (document_comments, 0051_document_comments.sql).
export interface DocumentComment {
  id: string;
  document_id: string;
  parent_id: string | null; // the comment replied to. null = a comment on a part
  body: string;
  anchor_quote: string | null; // source Markdown of the part when commented. null for replies
  anchor_line: number | null; // the line it started on, from 1. null for replies
  author_type: AssigneeType;
  author_id: string | null;
  author_client_id: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  resolved_by_type: AssigneeType | null;
  created_at: string;
  updated_at: string;
}

// documents_title_check (0048_documents.sql)
export const DOCUMENT_TITLE_MAX = 200;

// A project's Markdown document (documents, 0048_documents.sql). Pages nest under pages by parent_id.
export interface Document {
  id: string;
  project_id: string;
  parent_id: string | null; // null = top level
  title: string; // up to DOCUMENT_TITLE_MAX characters
  body: string;
  sort_order: number;
  updated_by_type: AssigneeType;
  created_at: string;
  updated_at: string;
}

// A row of the document tree: everything the list needs, without the body.
export type DocumentListItem = Pick<Document, "id" | "parent_id" | "title" | "sort_order" | "updated_at">;

// Image types the attachments bucket accepts (allowed_mime_types in 0036_task_attachments.sql). No SVG.
export type AttachmentMimeType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

// An image attached to a task, story or document (task_attachments). The file is at storage_path in the
// private attachments bucket; bodies reference it as ![name](attachment:<id>).
export interface Attachment {
  id: string;
  project_id: string;
  // Exactly one of the two is set.
  task_id: string | null; // the task or story row
  document_id: string | null;
  storage_path: string; // <project_id>/<id>.<png|jpg|webp|gif>
  mime_type: AttachmentMimeType;
  size_bytes: number;
  original_name: string | null; // display only; never used in the path
  created_by: string;
  created_at: string;
}

// predecessor (前提) → successor (後続), between tasks of the same story.
export interface TaskDependency {
  id: string;
  predecessor_id: string;
  successor_id: string;
}

// Normalized, view-agnostic snapshot of a project (the single source views read).
export interface ProjectGraph {
  nodes: GraphNode[];
  edges: TaskDependency[];
  groups: StoryGroup[];
}

// One kanban swimlane: an in-progress story with its child tasks.
export interface KanbanLane {
  story: Task;
  tasks: Task[];
}

export const STATUS_LABEL: Record<Status, string> = {
  planning: "計画中",
  todo: "未着手",
  in_progress: "進行中",
  in_review: "レビュー中",
  done: "完了",
  closed: "クローズ",
};

// Every status, in workflow order (sorting).
export const STATUS_ORDER: Status[] = ["planning", "todo", "in_progress", "in_review", "done", "closed"];

// Choices in status pickers and forms. in_review is for tasks only (the DB check constraint
// rejects it on stories): an in-review story would drop its kanban lane. planning is for stories
// only (a backlog item not yet scheduled), the counterpart of in_review.
export const TASK_STATUSES: Status[] = STATUS_ORDER.filter((s) => s !== "planning");
export const STORY_STATUSES: Status[] = STATUS_ORDER.filter((s) => s !== "in_review");

// Kanban columns. The closed column is always shown (as a drop target); its cards are hidden
// unless the toolbar toggle is on.
export const BOARD_STATUSES: Status[] = ["todo", "in_progress", "in_review", "done", "closed"];

// done and closed both count as finished (same rule as get_progress).
export const isFinished = (status: Status) => status === "done" || status === "closed";

export const LEVEL_LABEL: Record<Level, string> = {
  story: "ストーリー",
  task: "タスク",
};

// task_events (操作履歴)。list_project_events RPC の1行。
export type EventType = "created" | "status_changed" | "activated" | "deactivated" | "commented" | "context_updated" | "moved" | "updated";

export interface TaskEvent {
  id: string;
  occurred_at: string;
  event_type: EventType;
  level: Level | "document";
  // 対象はタスク・ストーリー（task_id）かドキュメント（document_id）のどちらか一方。もう一方は null
  task_id: string | null;
  task_title: string | null;
  document_id: string | null;
  document_title: string | null; // 今のタイトル
  story_id: string | null;
  story_title: string | null;
  from_status: Status | null;
  to_status: Status | null;
  // moved のときの移動元・移動先のストーリー（それ以外は null）。ストーリーが消えていたら null
  from_story_id: string | null;
  from_story_title: string | null;
  to_story_id: string | null;
  to_story_title: string | null;
  actor_type: AssigneeType | null; // null = 不明（過去分の補完）
  actor_id: string | null;
  actor_client_id: string | null; // AI の操作のときのエージェント（OAuth の client_id）。null = 人 / 記録前
  comment_excerpt: string | null;
  comment_body: string | null; // コメントの全文。コメントが消えていたら null
}

// One bucket (day / week) of project_activity_counts.
export interface ActivityCount {
  bucket_start: string; // YYYY-MM-DD, the first day of the bucket (Asia/Tokyo)
  stories_created: number;
  tasks_created: number;
  tasks_done: number;
  documents_created: number;
}

export type ActivityBucket = "day" | "week";

// AI usage totals of a project or a story (RPC usage_totals). Tokens are summed over API responses.
export interface UsageTotals {
  responses: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  cost_usd: number | null; // sum over responses whose cost is known; null when none is
  uncosted_responses: number; // responses recorded without a cost
  first_at: string | null;
  last_at: string | null;
}
