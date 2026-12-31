// ドキュメント（documents、0048_documents.sql）の MCP ツール。削除は人だけ（RLS でも拒否する）なので、削除のツールは作らない。
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as z from "zod";
import { json, restError, selectAll, toolError } from "./common.js";
import { countOpenComments } from "./documentComments.js";

// 一覧と、祖先・子を求めるための列。本文は長くなりうるので含めない。
type DocumentItemRow = { id: string; parent_id: string | null; title: string; updated_at: string; sort_order: number; created_at: string };
const DOCUMENT_ITEM_COLUMNS = "id, parent_id, title, updated_at, sort_order, created_at";

// documents_title_check と同じ上限。
const TITLE_MAX = 200;
const titleInput = z.string().trim().min(1).max(TITLE_MAX);

const URL_HINT = "url をタスクの説明・コメント・ストーリーのコンテキストなどの本文に貼ると、画面ではドキュメントのタイトルで表示される";
const NO_DELETE_HINT = "AI はドキュメントを削除できない（消すのは画面から人が行う）";

const notFound = (document_id: string) => toolError(`ドキュメントが見つかりません: ${document_id}`);

// 親のトリガ check_document_parent（0048）の拒否は、理由の日本語が details に入っている。
function documentError(error: { message: string; code?: string; details?: string | null }): CallToolResult {
  if (error.message.startsWith("document_parent_") && error.details) return toolError(`${error.details} (${error.message})`);
  return restError(error);
}

// プロジェクトの全ドキュメントを画面と同じ並び（sort_order → 作成順）で取る。
async function projectDocuments(db: SupabaseClient, project_id: string) {
  const { rows, error } = await selectAll<DocumentItemRow>(db, "documents", DOCUMENT_ITEM_COLUMNS, "sort_order", { project_id });
  rows.sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));
  return { rows, error };
}

// 同じ親の末尾の sort_order（画面の nextDocumentOrder と同じ）。parentId が null なら最上位。
async function nextOrder(db: SupabaseClient, projectId: string, parentId: string | null) {
  const siblings = db.from("documents").select("sort_order").eq("project_id", projectId);
  const { data, error } = await (parentId ? siblings.eq("parent_id", parentId) : siblings.is("parent_id", null))
    .order("sort_order", { ascending: false })
    .limit(1);
  if (error) return { error };
  return { sort_order: ((data[0]?.sort_order as number | undefined) ?? 0) + 1, error: null };
}

export function registerDocumentTools(server: McpServer, db: SupabaseClient, origin: string): void {
  const withUrl = <T extends { id: string }>(document: T) => ({ ...document, url: `${origin}/documents/${document.id}` });

  server.registerTool(
    "list_documents",
    {
      title: "ドキュメントの一覧",
      description:
        "プロジェクトのドキュメント（運用手順や設計資料。Markdown）の一覧を返す。返り値は { project: { id, name }, documents }。" +
        "documents の各要素は id / parent_id（親のドキュメント。null は最上位）/ title / updated_at / url で、同じ親の中では画面と同じ並び。" +
        `本文は含まない（get_document で取る）。${URL_HINT}`,
      inputSchema: {
        project_id: z.uuid().describe("プロジェクトの id（list_projects で取る）"),
        query: z.string().trim().min(1).optional().describe("タイトルの一部（部分一致、大文字小文字を区別しない）。省略したらすべて"),
      },
    },
    async ({ project_id, query }) => {
      // ドキュメントが 0 件のプロジェクトと見えないプロジェクトを区別するため、先にプロジェクトを引く。
      const { data: project, error: projectError } = await db.from("projects").select("id, name").eq("id", project_id).maybeSingle();
      if (projectError) return restError(projectError);
      if (!project) return toolError(`プロジェクトが見つかりません: ${project_id}`);

      const { rows, error } = await projectDocuments(db, project_id);
      if (error) return restError(error);
      const q = query?.toLowerCase();
      return json({
        project,
        documents: rows
          .filter((d) => !q || d.title.toLowerCase().includes(q))
          .map(({ id, parent_id, title, updated_at }) => withUrl({ id, parent_id, title, updated_at })),
      });
    },
  );

  server.registerTool(
    "get_document",
    {
      title: "ドキュメントの取得",
      description:
        "ドキュメント1件を本文（body、Markdown）込みで返す。返り値は id / parent_id / title / updated_at / url / body / " +
        "updated_by_type（最後に更新したのが human か ai か）/ project { id, name } / ancestors（最上位から親までの { id, title }）/ children（すぐ下の { id, title }）/ " +
        "open_comment_count（未解決のコメントの件数。中身は list_document_comments で取る）。" +
        "url が https://…/documents/<id> のドキュメントは、その <id> を渡して読む。" +
        "update_document で書き換えるときは、先にこれで今の本文と updated_at を取る",
      inputSchema: { document_id: z.uuid().describe("ドキュメントの id（list_documents で取る。url の末尾の uuid）") },
    },
    async ({ document_id }) => {
      const { data, error } = await db
        .from("documents")
        .select("id, project_id, parent_id, title, updated_at, body, updated_by_type, project:project_id(id, name)")
        .eq("id", document_id)
        .maybeSingle();
      if (error) return restError(error);
      if (!data) return notFound(document_id);

      const { rows, error: listError } = await projectDocuments(db, data.project_id as string);
      if (listError) return restError(listError);
      const { count, error: countError } = await countOpenComments(db, document_id);
      if (countError) return restError(countError);
      const byId = new Map(rows.map((d) => [d.id, d]));
      const ancestors: { id: string; title: string }[] = [];
      const seen = new Set<string>([data.id as string]);
      for (let id = data.parent_id as string | null; id && !seen.has(id); ) {
        seen.add(id);
        const parent = byId.get(id);
        if (!parent) break;
        ancestors.unshift({ id: parent.id, title: parent.title });
        id = parent.parent_id;
      }

      const { id, parent_id, title, updated_at, body, updated_by_type, project } = data;
      return json({
        ...withUrl({ id: id as string, parent_id, title, updated_at }),
        body,
        updated_by_type,
        project,
        ancestors,
        children: rows.filter((d) => d.parent_id === document_id).map((d) => ({ id: d.id, title: d.title })),
        open_comment_count: count ?? 0,
      });
    },
  );

  server.registerTool(
    "create_document",
    {
      title: "ドキュメントの作成",
      description:
        "プロジェクトにドキュメントを作り、{ id, url } を返す。parent_id を渡したらその下、省略したら最上位の末尾に並ぶ。" +
        "同じタイトルがあっても作るので、作る前に list_documents で重複を確かめる。" +
        `${URL_HINT}。${NO_DELETE_HINT}`,
      inputSchema: {
        project_id: z.uuid().describe("プロジェクトの id（list_projects で取る）"),
        title: titleInput.describe(`タイトル（${TITLE_MAX} 文字まで）`),
        body: z.string().optional().describe("本文（Markdown）。省略したら空"),
        parent_id: z.uuid().optional().describe("親のドキュメントの id（同じプロジェクト）。省略したら最上位"),
      },
    },
    async ({ project_id, title, body, parent_id }) => {
      const { data: project, error: projectError } = await db.from("projects").select("id").eq("id", project_id).maybeSingle();
      if (projectError) return restError(projectError);
      if (!project) return toolError(`プロジェクトが見つかりません: ${project_id}`);

      const next = await nextOrder(db, project_id, parent_id ?? null);
      if (next.error) return restError(next.error);
      // 作成者・更新者は送らず、トリガ stamp_document が JWT から入れる（AI になる）。
      const { data, error } = await db
        .from("documents")
        .insert({ project_id, parent_id: parent_id ?? null, title, body: body ?? "", sort_order: next.sort_order })
        .select("id")
        .single();
      if (error) return documentError(error);
      return json(withUrl({ id: data.id as string }));
    },
  );

  server.registerTool(
    "update_document",
    {
      title: "ドキュメントの更新・移動",
      description:
        "ドキュメントのタイトル・本文・親を更新し、更新後の id / parent_id / title / updated_at / url を返す。渡した項目だけ書き換える。" +
        "body は置き換えなので、先に get_document で今の本文を読み、直した全文を渡す。" +
        "そのとき expected_updated_at に get_document の updated_at を渡すと、読んだあとに人やほかの AI が更新していた場合は書き換えずにエラーを返す。" +
        "タイトルと本文は更新のたびに履歴が残る。parent_id を変えると、配下ごと新しい親の末尾へ移る（null で最上位。別のプロジェクトへは移せない）。" +
        `${URL_HINT}。${NO_DELETE_HINT}`,
      inputSchema: {
        document_id: z.uuid().describe("ドキュメントの id"),
        title: titleInput.optional().describe(`タイトル（${TITLE_MAX} 文字まで）`),
        body: z.string().optional().describe("本文（Markdown。置き換え）"),
        parent_id: z.uuid().nullable().optional().describe("新しい親のドキュメントの id。null で最上位へ移す。省略したら動かさない"),
        expected_updated_at: z.iso
          .datetime({ offset: true })
          .optional()
          .describe("get_document で読んだときの updated_at（そのままの文字列）。今の値と違えば更新しない"),
      },
    },
    async ({ document_id, title, body, parent_id, expected_updated_at }) => {
      if (title === undefined && body === undefined && parent_id === undefined) {
        return toolError("更新する項目がありません。title / body / parent_id のどれかを渡してください");
      }

      const { data: current, error: currentError } = await db.from("documents").select("project_id, parent_id").eq("id", document_id).maybeSingle();
      if (currentError) return restError(currentError);
      if (!current) return notFound(document_id);

      const patch: Record<string, unknown> = {};
      if (title !== undefined) patch.title = title;
      if (body !== undefined) patch.body = body;
      if (parent_id !== undefined) {
        patch.parent_id = parent_id;
        // 親が変わるときだけ末尾に並べる。今と同じ親なら並びは変えない。
        if (parent_id !== current.parent_id) {
          const next = await nextOrder(db, current.project_id as string, parent_id);
          if (next.error) return restError(next.error);
          patch.sort_order = next.sort_order;
        }
      }

      // 確かめてから書くまでの間の更新も拾えるよう、updated_at は UPDATE の条件に入れる。
      let query = db.from("documents").update(patch).eq("id", document_id);
      if (expected_updated_at !== undefined) query = query.eq("updated_at", expected_updated_at);
      const { data, error } = await query.select("id, parent_id, title, updated_at");
      if (error) return documentError(error);
      if (data.length === 0) {
        return expected_updated_at === undefined
          ? notFound(document_id)
          : toolError(`読んだあとに更新または削除されたため、書き換えませんでした。get_document で今の内容を読み直してください: ${document_id}`);
      }
      return json(withUrl(data[0]));
    },
  );
}
